// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

const db = vi.hoisted(() => ({
  tables: {} as Record<string, QueryResult>,
  adminRpc: vi.fn(),
  role: "CREW" as "CREW" | "MANAGER",
}));

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  requireActiveSession: async () => ({
    status: "active",
    authUserId: "auth-crew-1",
    storeName: "벌컥",
    profile: {
      id: "p-crew",
      storeId: "store-1",
      authUserId: "auth-crew-1",
      name: "김크루",
      role: db.role,
      isActive: true,
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    from: (table: string) => {
      const result = db.tables[table] ?? { data: null, error: null };
      const query = {
        select: () => query,
        eq: () => query,
        gte: () => query,
        lte: () => query,
        or: () => query,
        order: () => query,
        maybeSingle: async () => result,
        then: (
          resolve: (value: QueryResult) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => Promise.resolve(result).then(resolve, reject),
      };
      return query;
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({ rpc: db.adminRpc }),
}));

import PayrollPage from "./page";

const FAILED = { data: null, error: { message: "connection reset" } };

const HOURLY_TERM = {
  effective_from: "2026-10-01",
  pay_type: "HOURLY",
  hourly_wage: 10000,
  monthly_salary: null,
  rounding_unit: 10,
  default_break_minutes: 0,
};

const MONTHLY_TERM = {
  effective_from: "2026-10-01",
  pay_type: "MONTHLY",
  hourly_wage: null,
  monthly_salary: 2800000,
  rounding_unit: 10,
  default_break_minutes: 0,
};

// 마감된 영업일 4시간 근무: 시급 10,000원이면 40,000원.
const CLOSED_DAY_ATTENDANCE = {
  id: "att-1",
  business_date: "2026-11-10",
  clock_in_at: "2026-11-10T08:00:00+00:00",
  clock_out_at: "2026-11-10T12:00:00+00:00",
  break_minutes: 0,
  status: "NORMAL",
  operation_id: "op-1",
  no_open_resolution: null,
};

const CLOSED_DAY_OPERATION = {
  id: "op-1",
  business_date: "2026-11-10",
  status: "CLOSED",
  opened_at: "2026-11-10T07:30:00+00:00",
  closed_at: "2026-11-10T15:00:00+00:00",
};

const ESTIMATE_RETRY_MESSAGE =
  "급여 계산에 필요한 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
const DETAIL_RETRY_MESSAGE =
  "출퇴근 상세 내역을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
const NOT_PAY_TARGET_MESSAGE =
  "선택한 달은 근무 기간(입사일~퇴사일) 밖이라 급여 지급 대상이 아니에요. 입사일·퇴사일이 다르다면 사장님께 문의해 주세요.";

function failOperationStateLookup() {
  db.adminRpc.mockResolvedValue(FAILED);
  db.tables.daily_operations = FAILED;
}

/** 서버 전용 조회만 실패하고 RLS 세션 조회는 답한다. 세션이 돌려주는 행은 역할마다 다르다. */
function fallBackToSessionOperations(visibleOperations: unknown[]) {
  db.adminRpc.mockResolvedValue(FAILED);
  db.tables.daily_operations = { data: visibleOperations, error: null };
}

const CONFIRMED_HOURLY_SNAPSHOT = {
  year_month: "2026-11",
  pay_type_snapshot: "HOURLY",
  total_work_minutes: 240,
  rounding_unit_snapshot: 10,
  monthly_salary_snapshot: 0,
  base_pay: 40000,
  allowances_json: {
    hourly_breakdown: [
      {
        business_date: "2026-11-10",
        worked_seconds: 14400,
        break_minutes: 0,
        hourly_wage: 10000,
      },
    ],
  },
  adjustment_amount: 5000,
  adjustment_note: "만근 보너스",
  total_pay: 45000,
  adjusted_count: 0,
  confirmed_at: "2026-12-01T01:00:00+00:00",
};

async function renderPayrollMonth(month: string) {
  render(await PayrollPage({ searchParams: Promise.resolve({ month }) }));
}

function shownAmounts(): string[] {
  return screen
    .queryAllByText(/^-?[\d,]+원$/)
    .map((element) => element.textContent ?? "");
}

beforeEach(() => {
  db.role = "CREW";
  db.tables = {
    payroll_snapshots: { data: null, error: null },
    employee_pay_profiles: {
      data: { employment_started_on: "2026-10-01", employment_ended_on: null },
      error: null,
    },
    employee_pay_terms: { data: [HOURLY_TERM], error: null },
    attendance_logs: { data: [CLOSED_DAY_ATTENDANCE], error: null },
    daily_operations: { data: [CLOSED_DAY_OPERATION], error: null },
  };
  db.adminRpc.mockReset();
  db.adminRpc.mockResolvedValue({ data: [CLOSED_DAY_OPERATION], error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("내 급여: 급여 계산에 필요한 기록을 읽지 못한 달", () => {
  it.each([
    ["the closed-day lookup and its session fallback", failOperationStateLookup],
    ["the attendance read", () => (db.tables.attendance_logs = FAILED)],
    ["the pay terms read", () => (db.tables.employee_pay_terms = FAILED)],
    ["the confirmed payroll read", () => (db.tables.payroll_snapshots = FAILED)],
    ["the pay profile read", () => (db.tables.employee_pay_profiles = FAILED)],
  ])(
    "shows a retry notice instead of an amount when %s fails",
    async (_read, failRead) => {
      failRead();

      await renderPayrollMonth("2026-11");

      expect(shownAmounts()).toEqual([]);
      expect(screen.queryByText(ESTIMATE_RETRY_MESSAGE)).not.toBeNull();
      expect(screen.queryByRole("button", { name: /다시 불러오기/ })).not.toBeNull();
    },
  );

  it("keeps a confirmed month's snapshot and asks to retry for the 출퇴근 list", async () => {
    db.tables.employee_pay_terms = { data: [MONTHLY_TERM], error: null };
    db.tables.payroll_snapshots = {
      data: {
        year_month: "2026-11",
        pay_type_snapshot: "MONTHLY",
        total_work_minutes: 240,
        rounding_unit_snapshot: null,
        monthly_salary_snapshot: 2800000,
        base_pay: 2800000,
        allowances_json: {},
        adjustment_amount: 0,
        adjustment_note: null,
        total_pay: 2800000,
        adjusted_count: 0,
        confirmed_at: "2026-12-01T01:00:00+00:00",
      },
      error: null,
    };
    failOperationStateLookup();

    await renderPayrollMonth("2026-11");

    expect(screen.queryByText(/마감 완료된 출퇴근 기록이 아직 없습니다/)).toBeNull();
    expect(screen.queryByText(DETAIL_RETRY_MESSAGE)).not.toBeNull();
    expect(screen.queryByText("최종 확정 정산 금액 (내부 정산 기준)")).not.toBeNull();
    expect(shownAmounts()).toContain("2,800,000원");
  });
});

describe("내 급여: 서버 전용 영업일 조회만 실패한 달 (Issue #64)", () => {
  it.each([
    ["마감한 영업일이 하나도 보이지 않는", [] as unknown[]],
    // 오픈 권한을 받은 크루는 RLS로 직전 마감 영업일 한 건만 본다. 일부만 더한 금액도 틀린 금액이다.
    ["마감한 영업일이 일부만 보이는", [CLOSED_DAY_OPERATION]],
  ])(
    "크루는 세션 조회에서 %s 경우에도 금액 대신 재시도 안내를 본다",
    async (_label, visibleOperations) => {
      db.tables.attendance_logs = {
        data: [
          CLOSED_DAY_ATTENDANCE,
          {
            ...CLOSED_DAY_ATTENDANCE,
            id: "att-2",
            business_date: "2026-11-11",
            clock_in_at: "2026-11-11T08:00:00+00:00",
            clock_out_at: "2026-11-11T12:00:00+00:00",
            operation_id: "op-2",
          },
        ],
        error: null,
      };
      fallBackToSessionOperations(visibleOperations);

      await renderPayrollMonth("2026-11");

      expect(shownAmounts()).toEqual([]);
      expect(screen.queryByText(ESTIMATE_RETRY_MESSAGE)).not.toBeNull();
      expect(screen.queryByRole("button", { name: /다시 불러오기/ })).not.toBeNull();
    },
  );

  it("크루의 확정된 달은 스냅샷 금액과 산출 근거를 그대로 보여 준다", async () => {
    db.tables.payroll_snapshots = { data: CONFIRMED_HOURLY_SNAPSHOT, error: null };
    fallBackToSessionOperations([]);

    await renderPayrollMonth("2026-11");

    expect(screen.queryByText(ESTIMATE_RETRY_MESSAGE)).toBeNull();
    expect(screen.queryByText(DETAIL_RETRY_MESSAGE)).toBeNull();
    expect(shownAmounts()).toContain("45,000원");
    expect(screen.queryByText("적용 시급 10,000원")).not.toBeNull();
  });

  it("매니저는 세션 조회로도 마감한 영업일을 모두 읽으므로 예상 급여를 그대로 본다", async () => {
    db.role = "MANAGER";
    fallBackToSessionOperations([CLOSED_DAY_OPERATION]);

    await renderPayrollMonth("2026-11");

    expect(screen.queryByText(ESTIMATE_RETRY_MESSAGE)).toBeNull();
    expect(shownAmounts()).toContain("40,000원");
  });
});

describe("내 급여: 역할별 화면 (Issue #63)", () => {
  it("매니저(월급제) 확정 전: 근무 기록과 관계없이 월급 전액과 월급제 안내를 본다", async () => {
    db.role = "MANAGER";
    db.tables.employee_pay_terms = { data: [MONTHLY_TERM], error: null };

    await renderPayrollMonth("2026-11");

    expect(screen.queryByText("김크루 (매니저) · 본인 정산 내역 전용")).not.toBeNull();
    expect(screen.queryByText("고정 월급제 · MONTHLY")).not.toBeNull();
    expect(screen.queryByText("확정 전 집계")).not.toBeNull();
    expect(screen.queryByText("이번 달 월급 (확정 전)")).not.toBeNull();
    expect(
      screen.queryByText("근무 일수와 관계없이 월급 전액 기준이에요."),
    ).not.toBeNull();
    expect(shownAmounts()).toEqual(["2,800,000원", "2,800,000원"]);
    expect(screen.queryByText("확정 시 반영")).not.toBeNull();
    expect(screen.queryByText("4시간")).not.toBeNull();
    // 월급제는 근무일별 시급과 절사 안내를 보여 주지 않는다.
    expect(screen.queryByText(/시급 [\d,]+원/)).toBeNull();
    expect(screen.queryByText(/단위 1회 절사/)).toBeNull();
  });

  it("매니저(월급제) 출근 0건: 월 기본급 기준이라고 알린다", async () => {
    db.role = "MANAGER";
    db.tables.employee_pay_terms = { data: [MONTHLY_TERM], error: null };
    db.tables.attendance_logs = { data: [], error: null };

    await renderPayrollMonth("2026-11");

    expect(shownAmounts()).toEqual(["2,800,000원", "2,800,000원"]);
    expect(
      screen.queryByText(
        "해당 월에 마감 완료된 출퇴근 기록이 아직 없습니다. 월급제 기본급 기준으로 표시됩니다.",
      ),
    ).not.toBeNull();
  });

  it("매니저(월급제) 확정 후: 지금 조건으로 다시 계산한 금액이 아니라 본인 확정 스냅샷을 본다", async () => {
    db.role = "MANAGER";
    // 확정 뒤 월급이 올랐고(예상액 3,000,000원), 실시간 근태는 4시간·보정 0건이다.
    db.tables.employee_pay_terms = {
      data: [{ ...MONTHLY_TERM, monthly_salary: 3000000 }],
      error: null,
    };
    db.tables.payroll_snapshots = {
      data: {
        year_month: "2026-11",
        pay_type_snapshot: "MONTHLY",
        total_work_minutes: 480,
        rounding_unit_snapshot: null,
        monthly_salary_snapshot: 2800000,
        base_pay: 2800000,
        allowances_json: {},
        adjustment_amount: -100000,
        adjustment_note: "가불 차감",
        total_pay: 2700000,
        adjusted_count: 2,
        confirmed_at: "2026-12-01T01:00:00+00:00",
      },
      error: null,
    };

    await renderPayrollMonth("2026-11");

    expect(screen.queryByText("김크루 (매니저) · 본인 정산 내역 전용")).not.toBeNull();
    expect(screen.queryByText("고정 월급제 · MONTHLY")).not.toBeNull();
    expect(screen.queryByText("확정 완료 · 불변 스냅샷")).not.toBeNull();
    expect(screen.queryByText("확정 전 집계")).toBeNull();
    expect(screen.queryByText("최종 확정 정산 금액 (내부 정산 기준)")).not.toBeNull();
    expect(screen.queryByText(/^확정 일시:/)).not.toBeNull();

    // 최종 금액, 월 기본급, 월말 조정 순서. 예상액 3,000,000원은 어디에도 없다.
    expect(shownAmounts()).toEqual(["2,700,000원", "2,800,000원", "-100,000원"]);
    expect(screen.queryByText("확정 시 반영")).toBeNull();
    expect(screen.queryByText("가불 차감")).not.toBeNull();
    // 근무시간·보정 건수도 스냅샷 값이다(실시간 근태는 4시간·0건).
    expect(screen.queryByText("8시간")).not.toBeNull();
    expect(screen.queryByText("2건")).not.toBeNull();
    expect(screen.queryByText("0건")).toBeNull();
    expect(screen.queryByText("확정 정산 산출 근거")).not.toBeNull();
    expect(screen.queryByText(/단위 1회 절사/)).toBeNull();
  });

  it("크루(시급제) 확정 전: 마감된 근무까지의 합계와 근무일별 시급을 본다", async () => {
    await renderPayrollMonth("2026-11");

    expect(screen.queryByText("김크루 (크루) · 본인 정산 내역 전용")).not.toBeNull();
    expect(screen.queryByText("시급제 · HOURLY")).not.toBeNull();
    expect(screen.queryByText("확정 전 집계")).not.toBeNull();
    expect(screen.queryByText("마감된 근무까지의 급여 (확정 전)")).not.toBeNull();
    expect(
      screen.queryByText(
        "마감하지 않은 오늘 근무와 남은 근무 일정은 아직 포함되지 않아요.",
      ),
    ).not.toBeNull();
    expect(shownAmounts()).toEqual(["40,000원", "40,000원"]);
    expect(screen.queryByText("시급 10,000원")).not.toBeNull();
    expect(screen.queryByText("월 합계 10원 단위 1회 절사")).not.toBeNull();
  });

  it("크루(시급제) 마감 전 근무는 금액에 넣지 않는다", async () => {
    db.adminRpc.mockResolvedValue({
      data: [{ ...CLOSED_DAY_OPERATION, status: "OPENED", closed_at: null }],
      error: null,
    });

    await renderPayrollMonth("2026-11");

    expect(shownAmounts()).toEqual(["0원", "0원"]);
    expect(
      screen.queryByText("해당 월에 마감 완료된 출퇴근 기록이 없습니다."),
    ).not.toBeNull();
  });

  it("크루(시급제) 확정 후: 조정 금액·사유와 확정 스냅샷의 산출 근거를 본다", async () => {
    db.tables.payroll_snapshots = { data: CONFIRMED_HOURLY_SNAPSHOT, error: null };

    await renderPayrollMonth("2026-11");

    expect(screen.queryByText("확정 완료 · 불변 스냅샷")).not.toBeNull();
    expect(screen.queryByText("최종 확정 정산 금액 (내부 정산 기준)")).not.toBeNull();
    expect(shownAmounts()).toEqual(["45,000원", "40,000원"]);
    expect(screen.queryByText("+5,000원")).not.toBeNull();
    expect(screen.queryByText("만근 보너스")).not.toBeNull();
    expect(screen.queryByText("확정 정산 산출 근거")).not.toBeNull();
    expect(screen.queryByText("적용 시급 10,000원")).not.toBeNull();
  });
});

describe("내 급여: 지급 대상이 아닌 달", () => {
  it("shows a notice instead of the monthly salary for a month before the start date", async () => {
    db.tables.employee_pay_profiles = {
      data: { employment_started_on: "2026-12-01", employment_ended_on: null },
      error: null,
    };
    db.tables.employee_pay_terms = {
      data: [{ ...MONTHLY_TERM, effective_from: "2026-12-01" }],
      error: null,
    };
    db.tables.attendance_logs = { data: [], error: null };

    await renderPayrollMonth("2026-11");

    expect(shownAmounts()).toEqual([]);
    expect(screen.queryByText(NOT_PAY_TARGET_MESSAGE)).not.toBeNull();
  });
});
