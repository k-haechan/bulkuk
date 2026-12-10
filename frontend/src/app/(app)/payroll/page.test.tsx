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
      role: "CREW",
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

async function renderPayrollMonth(month: string) {
  render(await PayrollPage({ searchParams: Promise.resolve({ month }) }));
}

function shownAmounts(): string[] {
  return screen
    .queryAllByText(/^-?[\d,]+원$/)
    .map((element) => element.textContent ?? "");
}

beforeEach(() => {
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
