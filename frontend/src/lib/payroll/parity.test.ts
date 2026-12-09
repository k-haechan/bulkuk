import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  calculateEstimatedPayrollForEmployee,
  type PayTermInput,
  type QualifyingAttendanceInput,
} from "./calc";
import type { PayType } from "@/types/auth";

/**
 * 예상 급여(calc.ts) ↔ 확정 급여(confirm_payroll) 패리티 골든 테스트 (Issue #33 · M-5).
 *
 * 골든 세트의 단일 원본은 `backend/supabase/tests/m1_payroll_parity.sql`의
 * `v_cases` JSON(`$parity$` 달러 인용 블록)이다. DB 테스트(`db-verify`)가 같은 JSON으로 `confirm_payroll`
 * 스냅샷을 `expected`와 대조하고, 이 테스트는 `calc.ts` 결과를 같은 `expected`와 대조한다.
 * 프런트 CI에는 DB가 없으므로 두 구현을 서로가 아니라 공유 골든 값에 맞춘다.
 */
const GOLDEN_SQL_PATH = resolve(
  import.meta.dirname,
  "../../../../backend/supabase/tests/m1_payroll_parity.sql",
);
const PARITY_YEAR_MONTH = "2026-09";
const PARITY_EMPLOYMENT_STARTED_ON = "2026-08-01";

interface ParityCase {
  id: string;
  terms: {
    effective_from: string;
    pay_type: PayType;
    hourly_wage: number | null;
    monthly_salary: number | null;
    rounding_unit: number;
  }[];
  attendances: {
    business_date: string;
    clock_in_at: string;
    clock_out_at: string;
    break_minutes: number;
  }[];
  adjustment_amount: number;
  expected: {
    base_pay: number;
    total_work_minutes: number;
    total_pay: number;
    worked_seconds?: number[];
  };
}

function loadParityCases(): ParityCase[] {
  const sql = readFileSync(GOLDEN_SQL_PATH, "utf8");
  const match = /v_cases jsonb := \$parity\$([\s\S]*?)\$parity\$::jsonb/.exec(
    sql,
  );
  if (!match?.[1]) {
    throw new Error(`$parity$ 골든 JSON을 찾지 못했습니다: ${GOLDEN_SQL_PATH}`);
  }
  return JSON.parse(match[1]) as ParityCase[];
}

function estimate(parityCase: ParityCase) {
  const terms: PayTermInput[] = parityCase.terms.map((t) => ({
    effectiveFrom: t.effective_from,
    payType: t.pay_type,
    hourlyWage: t.hourly_wage,
    monthlySalary: t.monthly_salary,
    roundingUnit: t.rounding_unit,
    defaultBreakMinutes: 0,
  }));
  const attendances: QualifyingAttendanceInput[] = parityCase.attendances.map(
    (a) => ({
      id: `${parityCase.id}-${a.business_date}`,
      businessDate: a.business_date,
      clockInAt: a.clock_in_at,
      clockOutAt: a.clock_out_at,
      breakMinutes: a.break_minutes,
      status: "NORMAL",
    }),
  );
  return calculateEstimatedPayrollForEmployee({
    yearMonth: PARITY_YEAR_MONTH,
    employmentStartedOn: PARITY_EMPLOYMENT_STARTED_ON,
    terms,
    attendances,
    adjustmentAmount: parityCase.adjustment_amount,
  });
}

/** 수정 전 구현: 출퇴근 시각을 밀리초(`Date`)로 읽고 부동소수로 합산한다. */
function legacyMillisecondBasePay(parityCase: ParityCase): number | null {
  const term = parityCase.terms[0];
  if (!term || term.pay_type !== "HOURLY" || parityCase.terms.length !== 1) {
    return null;
  }
  let numerator = 0;
  for (const a of parityCase.attendances) {
    const workedSeconds =
      (new Date(a.clock_out_at).getTime() - new Date(a.clock_in_at).getTime()) /
      1000;
    numerator +=
      Math.max(0, workedSeconds - a.break_minutes * 60) *
      (term.hourly_wage ?? 0);
  }
  return (
    Math.floor(numerator / (3600 * term.rounding_unit)) * term.rounding_unit
  );
}

const cases = loadParityCases();

describe("예상 ↔ 확정 급여 패리티 (confirm_payroll 공유 골든 세트)", () => {
  it("골든 세트를 읽는다", () => {
    expect(cases.length).toBeGreaterThanOrEqual(7);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it.each(cases.map((c) => [c.id, c] as const))(
    "%s: calc.ts 결과가 확정 스냅샷 골든 값과 같다",
    (_id, parityCase) => {
      const result = estimate(parityCase);

      expect(result.missingPayTerm).toBe(false);
      expect(result.basePay).toBe(parityCase.expected.base_pay);
      expect(result.totalWorkMinutes).toBe(
        parityCase.expected.total_work_minutes,
      );
      expect(result.totalPay).toBe(parityCase.expected.total_pay);
      if (parityCase.expected.worked_seconds) {
        expect(result.breakdown.map((b) => b.workedSeconds)).toEqual(
          parityCase.expected.worked_seconds,
        );
      }
    },
  );

  it("절사 경계 사례는 밀리초로 읽으면 확정 금액과 달라진다 (회귀 방지 대상 확인)", () => {
    const byId = new Map(cases.map((c) => [c.id, c]));
    const boundary = ["P1", "P2", "P4"].map((id) => {
      const parityCase = byId.get(id);
      if (!parityCase) throw new Error(`골든 사례 ${id}가 없습니다`);
      return {
        id,
        legacy: legacyMillisecondBasePay(parityCase),
        confirmed: parityCase.expected.base_pay,
      };
    });

    // 10원 절사는 10원, 1원 절사는 1원 어긋난다. 방향은 양쪽 모두 나온다.
    expect(boundary).toEqual([
      { id: "P1", legacy: 96000, confirmed: 95990 },
      { id: "P2", legacy: 80240, confirmed: 80241 },
      { id: "P4", legacy: 134420, confirmed: 134430 },
    ]);
  });
});
