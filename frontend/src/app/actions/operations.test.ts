import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockGetSession = vi.fn();
const mockAdminFrom = vi.fn();
const mockAdminRpc = vi.fn();
const mockServerFrom = vi.fn();
const mockRevalidatePath = vi.fn();
const mockNotifyDiscord = vi.fn();
const mockAfter = vi.fn((cb: () => unknown) => {
  void cb();
});

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("next/server", () => ({
  after: (cb: () => unknown) => mockAfter(cb),
}));

vi.mock("@/lib/auth/session", () => ({
  getAuthSessionState: () => mockGetSession(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: mockAdminFrom,
    rpc: mockAdminRpc,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    from: mockServerFrom,
  }),
}));

vi.mock("@/lib/discord/notify", async () => {
  const actual = await vi.importActual<typeof import("@/lib/discord/notify")>(
    "@/lib/discord/notify",
  );
  return {
    ...actual,
    notifyDiscord: (...args: unknown[]) => mockNotifyDiscord(...args),
  };
});

import {
  adjustAttendanceAction,
  closeStoreAction,
  openStoreAction,
} from "./operations";

describe("Phase 4 operations Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("verifies GPS radius for un-clocked-in OWNER before calling open_store RPC", async () => {
    mockGetSession.mockResolvedValueOnce({
      status: "active",
      authUserId: "auth-owner",
      storeName: "송리단길 벌컥",
      profile: {
        id: "prof-owner",
        storeId: "store-1",
        authUserId: "auth-owner",
        name: "사장님",
        role: "OWNER",
        isActive: true,
      },
    });

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === "attendance_logs") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  not: () => ({
                    limit: async () => ({ data: [], error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "stores") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  latitude: 37.5085,
                  longitude: 127.1095,
                  allowed_radius_m: 40,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    // ~78m away -> must reject without calling open_store RPC
    const res = await openStoreAction({
      prevHandoverConfirmed: true,
      checklist: [],
      gps: { latitude: 37.5092, longitude: 127.1095 },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("OUT_OF_RADIUS");
    }
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("blocks CREW from calling adjustAttendanceAction", async () => {
    mockGetSession.mockResolvedValueOnce({
      status: "active",
      authUserId: "auth-crew",
      storeName: "송리단길 벌컥",
      profile: {
        id: "prof-crew",
        storeId: "store-1",
        authUserId: "auth-crew",
        name: "김크루",
        role: "CREW",
        isActive: true,
      },
    });

    const res = await adjustAttendanceAction({
      targetProfileId: "prof-crew",
      targetName: "김크루",
      businessDate: "2026-12-07",
      clockInAt: "2026-12-07T08:00:00Z",
      clockOutAt: "2026-12-07T14:00:00Z",
      reason: "직접 수정 시도",
    });

    expect(res.ok).toBe(false);
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("executes MANAGER solo closeStoreAction with GPS check and sends both STORE_CLOSED & CLOCK_OUT alerts", async () => {
    mockGetSession.mockResolvedValueOnce({
      status: "active",
      authUserId: "auth-mgr",
      storeName: "송리단길 벌컥",
      profile: {
        id: "prof-mgr",
        storeId: "store-1",
        authUserId: "auth-mgr",
        name: "이매니저",
        role: "MANAGER",
        isActive: true,
      },
    });

    mockServerFrom.mockReturnValueOnce({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              latitude: 37.5085,
              longitude: 127.1095,
              allowed_radius_m: 40,
            },
            error: null,
          }),
        }),
      }),
    });

    mockAdminRpc.mockResolvedValueOnce({
      data: {
        operation_id: "op-1",
        business_date: "2026-12-07",
        closed_at: "2026-12-07T16:15:00Z",
        self_clocked_out: true,
        pending_supplies_count: 2,
        urgent_supplies_count: 1,
      },
      error: null,
    });
    mockNotifyDiscord.mockResolvedValue(undefined);

    const res = await closeStoreAction({
      operationId: "op-1",
      attendanceConfirmed: true,
      breakMinutesMap: { "att-1": 0 },
      checklist: [{ manual_id: "m-1", checked: true }],
      closingHandoverMemo: "CO2 잔량 40%",
      noHandoverIssue: false,
      clockOutSelf: true,
      selfGps: { latitude: 37.50855, longitude: 127.1095 },
    });

    expect(res).toEqual({
      ok: true,
      businessDate: "2026-12-07",
      closedAt: "2026-12-07T16:15:00Z",
      selfClockedOut: true,
    });
    expect(mockAdminRpc).toHaveBeenCalledWith(
      "close_store",
      expect.objectContaining({
        p_clock_out_self: true,
        p_operation_id: "op-1",
      }),
    );
    expect(mockAfter).toHaveBeenCalledTimes(1);
    expect(mockNotifyDiscord).toHaveBeenCalledWith(
      "OPERATIONS",
      expect.any(Object),
    );
    expect(mockNotifyDiscord).toHaveBeenCalledWith(
      "ATTENDANCE_SHIFT",
      expect.any(Object),
    );
  });
});
