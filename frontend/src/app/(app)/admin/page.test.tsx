// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

const db = vi.hoisted(() => ({
  tables: {} as Record<string, QueryResult>,
}));

const SHIFT_DEFAULTS_QUERY = vi.hoisted(() => "stores#shift_defaults");

const navigation = vi.hoisted(() => ({
  refresh: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: navigation.refresh,
  }),
  redirect: vi.fn(),
  unstable_rethrow: () => {},
}));

vi.mock("@/lib/auth/session", () => ({
  requireRole: async () => ({
    status: "active",
    authUserId: "auth-owner-1",
    storeName: "벌컥",
    profile: {
      id: "p-owner",
      storeId: "store-1",
      authUserId: "auth-owner-1",
      name: "사장",
      role: "OWNER",
      isActive: true,
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    from: (table: string) => {
      let result = db.tables[table] ?? { data: [], error: null };
      const query = {
        // 기본 근무 시간은 stores 를 따로 한 번 더 읽는다. 그 조회만 다른 결과를 줄 수 있게 한다.
        select: (columns?: string) => {
          if (table === "stores" && columns?.includes("weekday_shift_start_min")) {
            result = db.tables[SHIFT_DEFAULTS_QUERY] ?? result;
          }
          return query;
        },
        eq: () => query,
        gte: () => query,
        lte: () => query,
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

vi.mock("@/app/actions/staff", () => ({
  createStaffProfileAction: vi.fn(),
  deactivateStaffAction: vi.fn(),
  reissueInviteCodeAction: vi.fn(),
  updateStaffNameAction: vi.fn(),
  updateDefaultShiftHoursAction: vi.fn(),
  updateStaffPayProfileAction: vi.fn(),
  updateStoreSettingsAction: vi.fn(),
}));

vi.mock("@/app/actions/payroll", () => ({
  confirmPayrollAction: vi.fn(),
}));

import {
  adjustmentDraftKey,
  clearAllAdjustmentDrafts,
  writeAdjustmentDraftRaw,
} from "@/lib/admin/payroll-adjustment-draft";
import AdminPage from "./page";

const SAVED_STORE = {
  latitude: 37.501234,
  longitude: 127.104321,
  allowed_radius_m: 45,
};

const SAVED_SHIFT_DEFAULTS = {
  weekday_shift_start_min: 1080,
  weekday_shift_end_min: 1380,
  weekend_shift_start_min: 960,
  weekend_shift_end_min: 1560,
};

async function renderStoreSettingsTab() {
  render(await AdminPage({ searchParams: Promise.resolve({ tab: "settings" }) }));
}

beforeEach(() => {
  db.tables = {
    stores: { data: SAVED_STORE, error: null },
    [SHIFT_DEFAULTS_QUERY]: { data: SAVED_SHIFT_DEFAULTS, error: null },
    payroll_runs: { data: null, error: null },
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearAllAdjustmentDrafts();
});

describe("매장 관리 > 매장 GPS 설정: 매장 정보를 읽지 못한 경우 (Issue #63 결정 14)", () => {
  it.each([
    ["조회 오류", { data: null, error: { message: "connection reset" } }],
    ["매장 행이 보이지 않음", { data: null, error: null }],
  ])(
    "%s이면 좌표 입력과 저장 버튼 대신 재시도 안내를 보여 주고, 다시 읽으면 저장된 좌표로 돌아온다",
    async (_label, storeResult) => {
      db.tables.stores = storeResult;
      await renderStoreSettingsTab();

      // 지어낸 좌표를 채운 입력란이 없고, 저장할 수도 없다.
      expect(screen.queryByLabelText("위도 (Latitude)")).toBeNull();
      expect(screen.queryByLabelText("경도 (Longitude)")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "허용 반경 및 매장 좌표 저장" }),
      ).toBeNull();
      expect(screen.getByRole("alert").textContent).toContain(
        "매장 좌표와 허용 반경을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
      );

      fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
      expect(navigation.refresh).toHaveBeenCalledTimes(1);

      // 다시 불러와 매장을 읽으면 저장된 값으로 지금처럼 고칠 수 있다.
      cleanup();
      db.tables.stores = { data: SAVED_STORE, error: null };
      await renderStoreSettingsTab();

      expect(screen.queryByRole("alert")).toBeNull();
      expect(
        (screen.getByLabelText("위도 (Latitude)") as HTMLInputElement).value,
      ).toBe("37.501234");
      expect(
        (screen.getByLabelText("경도 (Longitude)") as HTMLInputElement).value,
      ).toBe("127.104321");
      expect(screen.getByText("45m")).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "허용 반경 및 매장 좌표 저장" }),
      ).toBeTruthy();
    },
  );
});

describe("매장 관리 > 기본 근무 시간 (Issue #80)", () => {
  it("저장된 평일·주말 기본 근무 시간을 GPS 설정 아래에 보여 준다", async () => {
    await renderStoreSettingsTab();

    // GPS 외 설정도 담는 탭이라 이름이 `매장 설정`이다.
    expect(
      screen.getByRole("tab", { name: "매장 설정" }).getAttribute("aria-selected"),
    ).toBe("true");

    expect(
      within(screen.getByRole("group", { name: "평일 (월~금)" })).getByText(
        "18:00 ~ 23:00",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "주말 (토·일)" })).getByText(
        "16:00 ~ 익일 02:00",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "기본 근무 시간 저장" }),
    ).toBeTruthy();
  });

  it.each([
    ["조회 오류", { data: null, error: { message: "column does not exist" } }],
    ["행이 보이지 않음", { data: null, error: null }],
  ])(
    "기본 근무 시간만 못 읽는 %s이면 그 칸만 막고 GPS 설정은 그대로 쓴다",
    async (_label, defaultsResult) => {
      db.tables[SHIFT_DEFAULTS_QUERY] = defaultsResult;
      await renderStoreSettingsTab();

      // 지어낸 기본 시간을 보여 주지 않고, 저장할 수도 없다.
      expect(screen.getByRole("alert").textContent).toContain(
        "기본 근무 시간을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
      );
      expect(screen.queryByRole("group", { name: "평일 (월~금)" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: "기본 근무 시간 저장" }),
      ).toBeNull();

      // GPS 설정은 저장된 값으로 고칠 수 있다.
      expect(
        (screen.getByLabelText("위도 (Latitude)") as HTMLInputElement).value,
      ).toBe("37.501234");
      expect(
        screen.getByRole("button", { name: "허용 반경 및 매장 좌표 저장" }),
      ).toBeTruthy();
    },
  );
});

// --- 월말 급여 확정 탭 --------------------------------------------------------

const FAILED_READ = { data: null, error: { message: "connection reset" } };

const PAYROLL_UNAVAILABLE_MESSAGE =
  "급여 정산에 필요한 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";

function profileRow(id: string, name: string, role: "CREW" | "MANAGER") {
  return {
    id,
    name,
    role,
    is_active: true,
    auth_user_id: `auth-${id}`,
    created_at: "2026-10-01T00:00:00+00:00",
  };
}

function monthlyTerm(profileId: string, effectiveFrom: string) {
  return {
    profile_id: profileId,
    effective_from: effectiveFrom,
    pay_type: "MONTHLY",
    hourly_wage: null,
    monthly_salary: 2800000,
    rounding_unit: 10,
    default_break_minutes: 0,
  };
}

/** 2026-11: 시급제 크루(마감한 영업일 4시간 = 40,000원)와 11/16에 입사한 월급제 매니저. */
function seedPayrollMonth() {
  db.tables.profiles = {
    data: [
      profileRow("p-crew", "김크루", "CREW"),
      profileRow("p-mgr", "박매니저", "MANAGER"),
    ],
    error: null,
  };
  db.tables.employee_pay_profiles = {
    data: [
      {
        profile_id: "p-crew",
        employment_started_on: "2026-10-01",
        employment_ended_on: null,
      },
      {
        profile_id: "p-mgr",
        employment_started_on: "2026-11-16",
        employment_ended_on: null,
      },
    ],
    error: null,
  };
  db.tables.employee_pay_terms = {
    data: [
      {
        profile_id: "p-crew",
        effective_from: "2026-10-01",
        pay_type: "HOURLY",
        hourly_wage: 10000,
        monthly_salary: null,
        rounding_unit: 10,
        default_break_minutes: 0,
      },
      monthlyTerm("p-mgr", "2026-11-16"),
    ],
    error: null,
  };
  db.tables.attendance_logs = {
    data: [
      {
        id: "att-1",
        profile_id: "p-crew",
        business_date: "2026-11-10",
        clock_in_at: "2026-11-10T08:00:00+00:00",
        clock_out_at: "2026-11-10T12:00:00+00:00",
        break_minutes: 0,
        status: "NORMAL",
        operation_id: "op-1",
        no_open_resolution: null,
      },
    ],
    error: null,
  };
  db.tables.daily_operations = { data: [{ id: "op-1" }], error: null };
  db.tables.payroll_snapshots = { data: [], error: null };
}

async function renderPayrollTab(month = "2026-11") {
  render(
    await AdminPage({ searchParams: Promise.resolve({ tab: "pay", month }) }),
  );
}

function staffRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest("li");
  if (!row) throw new Error(`${name} 행을 찾지 못했습니다.`);
  return row;
}

function setClock(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

describe("매장 관리 > 월말 급여 확정: 정산 기록을 읽지 못한 경우 (Issue #64)", () => {
  beforeEach(seedPayrollMonth);

  it("기록을 모두 읽으면 직원별 금액과 합계를 보여 준다", async () => {
    await renderPayrollTab();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(staffRow("김크루")).getByText("40,000원")).toBeTruthy();
    expect(within(staffRow("박매니저")).getByText("2,800,000원")).toBeTruthy();
    expect(screen.getByText("2,840,000원")).toBeTruthy();
    expect(screen.getByText("지급 대상 직원 (2명)")).toBeTruthy();
  });

  it.each([
    ["마감한 영업일", "daily_operations"],
    ["출퇴근 기록", "attendance_logs"],
    ["급여 확정 기록", "payroll_runs"],
    ["확정 급여", "payroll_snapshots"],
    ["급여 조건", "employee_pay_terms"],
    ["입퇴사일", "employee_pay_profiles"],
    ["직원 목록", "profiles"],
  ])(
    "%s 조회가 실패하면 0원·0명 대신 재시도 안내를 보여 주고 확정할 수 없다",
    async (_label, table) => {
      setClock("2026-12-13T03:00:00Z");
      db.tables[table] = FAILED_READ;
      await renderPayrollTab();

      const alerts = screen.getAllByRole("alert").map((el) => el.textContent);
      expect(alerts.some((text) => text?.includes(PAYROLL_UNAVAILABLE_MESSAGE))).toBe(
        true,
      );
      expect(screen.queryAllByText(/\d원/)).toEqual([]);
      expect(screen.queryByText(/지급 대상 직원/)).toBeNull();
      expect(screen.queryByText(/확정 전 합계|총 확정 정산액/)).toBeNull();
      expect(
        screen.queryByRole("button", { name: /선택한 월 급여 확정/ }),
      ).toBeNull();
      // 다른 정산월로는 옮겨 갈 수 있다.
      expect(
        (screen.getByLabelText("정산월 선택") as HTMLSelectElement).value,
      ).toBe("2026-11");

      fireEvent.click(
        within(
          screen.getByText(PAYROLL_UNAVAILABLE_MESSAGE).closest("[role=alert]") as HTMLElement,
        ).getByRole("button", { name: "다시 불러오기" }),
      );
      expect(navigation.refresh).toHaveBeenCalledTimes(1);
    },
  );

  it("조회 실패 화면은 입력해 둔 조정 초안을 지우지 않는다", async () => {
    const draftKey = adjustmentDraftKey("p-owner", "2026-11");
    const draft = JSON.stringify({
      "p-crew": { adjustment_amount: 5000, adjustment_note: "만근 보너스" },
    });
    writeAdjustmentDraftRaw(draftKey, draft);

    db.tables.daily_operations = FAILED_READ;
    await renderPayrollTab();
    expect(window.sessionStorage.getItem(draftKey)).toBe(draft);

    cleanup();
    db.tables.daily_operations = { data: [{ id: "op-1" }], error: null };
    await renderPayrollTab();

    expect(screen.getByText("조정 1명 · 합계 +5,000원")).toBeTruthy();
    expect(within(staffRow("김크루")).getByText("45,000원")).toBeTruthy();
  });
});

describe("매장 관리 > 월말 급여 확정: 입사월 월급제 안내 (Issue #47)", () => {
  beforeEach(seedPayrollMonth);

  const HIRE_MONTH_NOTICE = /입사월 월급제 1명\(\s*박매니저\)/;

  function hireMonthBanner(): HTMLElement | undefined {
    return screen
      .queryAllByRole("status")
      .find((el) => HIRE_MONTH_NOTICE.test(el.textContent ?? ""));
  }

  it("월 중에 입사한 월급제 직원을 배지와 안내로 짚는다", async () => {
    await renderPayrollTab();

    expect(within(staffRow("박매니저")).getByText("입사월 · 월급 전액")).toBeTruthy();
    expect(hireMonthBanner()?.textContent).toContain(
      "은 일할 계산 없이 월급 전액이 잡혀 있습니다. 일할 지급이면 해당 직원의 [조정 (+/-)]에 차감 금액을 입력한 뒤 확정해 주세요.",
    );
    // 시급제 직원은 해당하지 않는다.
    expect(within(staffRow("김크루")).queryByText(/입사월/)).toBeNull();
  });

  it("조정 금액을 넣으면 배지가 바뀌고 안내가 사라진다", async () => {
    await renderPayrollTab();

    fireEvent.click(
      within(staffRow("박매니저")).getByRole("button", { name: /조정/ }),
    );
    fireEvent.change(screen.getByLabelText(/조정 금액/), {
      target: { value: "-1400000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /조정 금액 적용/ }));

    expect(within(staffRow("박매니저")).getByText("입사월 · 조정 반영")).toBeTruthy();
    expect(within(staffRow("박매니저")).getByText("1,400,000원")).toBeTruthy();
    expect(hireMonthBanner()).toBeUndefined();
  });

  it("조정 없이 확정하려 하면 확인창에 같은 대상을 적는다", async () => {
    setClock("2026-12-13T03:00:00Z");
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    await renderPayrollTab();

    fireEvent.click(screen.getByRole("button", { name: /선택한 월 급여 확정/ }));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]?.[0]).toContain(
      "⚠ 입사월 월급제 1명(박매니저)은 일할 조정 없이 월급 전액으로 확정됩니다.",
    );
  });

  it.each([
    ["1일에 입사한", "2026-11-01", "2026-11"],
    ["지난달에 입사한", "2026-11-16", "2026-12"],
  ])("%s 월급제 직원은 한 달을 채우므로 안내하지 않는다", async (_label, startedOn, month) => {
    db.tables.employee_pay_profiles = {
      data: [
        {
          profile_id: "p-mgr",
          employment_started_on: startedOn,
          employment_ended_on: null,
        },
      ],
      error: null,
    };
    db.tables.employee_pay_terms = {
      data: [monthlyTerm("p-mgr", startedOn)],
      error: null,
    };
    await renderPayrollTab(month);

    expect(within(staffRow("박매니저")).getByText("2,800,000원")).toBeTruthy();
    expect(screen.queryByText(/입사월/)).toBeNull();
  });

  it("이미 확정한 달에는 안내하지 않는다", async () => {
    db.tables.payroll_runs = {
      data: { year_month: "2026-11", confirmed_at: "2026-12-01T01:00:00+00:00" },
      error: null,
    };
    db.tables.payroll_snapshots = {
      data: [
        {
          profile_id: "p-mgr",
          pay_type_snapshot: "MONTHLY",
          total_work_minutes: 0,
          base_pay: 2800000,
          adjustment_amount: -1400000,
          adjustment_note: "입사월 일할",
          total_pay: 1400000,
          adjusted_count: 0,
        },
      ],
      error: null,
    };
    await renderPayrollTab();

    expect(within(staffRow("박매니저")).getByText("1,400,000원")).toBeTruthy();
    expect(screen.queryByText(/입사월 ·/)).toBeNull();
    expect(hireMonthBanner()).toBeUndefined();
  });
});
