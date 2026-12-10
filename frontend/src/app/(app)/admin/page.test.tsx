// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

const db = vi.hoisted(() => ({
  tables: {} as Record<string, QueryResult>,
}));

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
      const result = db.tables[table] ?? { data: [], error: null };
      const query = {
        select: () => query,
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
  updateStaffPayProfileAction: vi.fn(),
  updateStoreSettingsAction: vi.fn(),
}));

vi.mock("@/app/actions/payroll", () => ({
  confirmPayrollAction: vi.fn(),
}));

import AdminPage from "./page";

const SAVED_STORE = {
  latitude: 37.501234,
  longitude: 127.104321,
  allowed_radius_m: 45,
};

async function renderStoreSettingsTab() {
  render(await AdminPage({ searchParams: Promise.resolve({ tab: "settings" }) }));
}

beforeEach(() => {
  db.tables = {
    stores: { data: SAVED_STORE, error: null },
    payroll_runs: { data: null, error: null },
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
