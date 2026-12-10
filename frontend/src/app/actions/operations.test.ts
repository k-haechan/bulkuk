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

  it("tells a crew without open permission that 오픈 권한 is required (Issue #80)", async () => {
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
    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "OPEN_SHIFT_ASSIGNMENT_REQUIRED" },
    });

    const res = await openStoreAction({
      prevHandoverConfirmed: true,
      checklist: [],
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("OPEN_SHIFT_ASSIGNMENT_REQUIRED");
      expect(res.message).toContain("오픈 권한");
      expect(res.message).not.toContain("오픈 담당");
    }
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

// GitHub Issue #33 · M-2 / M-12
describe("adjustAttendanceAction: server-confirmed names and input validation codes", () => {
  const managerSession = {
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
  };

  function lastEmbedFields(): Record<string, string> {
    const call = mockNotifyDiscord.mock.calls.at(-1);
    const payload = call?.[1] as {
      embeds: { fields: { name: string; value: string }[] }[];
    };
    return Object.fromEntries(
      (payload.embeds[0]?.fields ?? []).map((f) => [f.name, f.value]),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockNotifyDiscord.mockResolvedValue(undefined);
  });

  it("puts the RPC-returned target name in the alert and ignores a client-supplied name", async () => {
    mockGetSession.mockResolvedValueOnce(managerSession);
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        business_date: "2026-12-07",
        status: "ADJUSTED",
        target_name: "김크루",
        clock_in_at: "2026-12-07T08:00:00Z",
        clock_out_at: "2026-12-07T16:00:00Z",
      },
      error: null,
    });

    // 브라우저가 옛 인자(targetName)를 끼워 보내도 알림 문구에 쓰이지 않아야 한다.
    const forged = {
      targetProfileId: "prof-crew",
      targetName: "위조된 이름",
      businessDate: "2026-12-07",
      clockInAt: "2026-12-07T08:00:00Z",
      clockOutAt: "2026-12-07T16:00:00Z",
      reason: "퇴근 체크 누락",
    } as Parameters<typeof adjustAttendanceAction>[0];

    const res = await adjustAttendanceAction(forged);

    expect(res).toEqual({ ok: true });
    await vi.waitFor(() => expect(mockNotifyDiscord).toHaveBeenCalledTimes(1));
    const fields = lastEmbedFields();
    expect(fields["대상 직원"]).toBe("김크루");
    expect(JSON.stringify(mockNotifyDiscord.mock.calls)).not.toContain(
      "위조된 이름",
    );
    expect(mockAdminFrom).not.toHaveBeenCalled();
  });

  // GitHub Issue #56
  it("puts the RPC-returned business date in the alert, not the date the browser sent", async () => {
    mockGetSession.mockResolvedValueOnce(managerSession);
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        business_date: "2026-12-06",
        status: "ADJUSTED",
        target_name: "김크루",
        clock_in_at: "2026-12-06T08:00:00Z",
        clock_out_at: "2026-12-06T16:00:00Z",
      },
      error: null,
    });

    const res = await adjustAttendanceAction({
      targetProfileId: "prof-crew",
      businessDate: "2026-12-07",
      clockInAt: "2026-12-06T08:00:00Z",
      clockOutAt: "2026-12-06T16:00:00Z",
      reason: "퇴근 체크 누락",
    });

    expect(res).toEqual({ ok: true });
    await vi.waitFor(() => expect(mockNotifyDiscord).toHaveBeenCalledTimes(1));
    expect(lastEmbedFields()["영업일"]).toBe("2026-12-06");
  });

  it("reads the name from the same store when the database does not return it yet", async () => {
    mockGetSession.mockResolvedValueOnce(managerSession);
    mockAdminRpc.mockResolvedValueOnce({
      data: { business_date: "2026-12-07", status: "ADJUSTED" },
      error: null,
    });
    const eqCalls: [string, string][] = [];
    mockAdminFrom.mockImplementation((table: string) => {
      expect(table).toBe("profiles");
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => {
          eqCalls.push([column, value]);
          return chain;
        },
        maybeSingle: async () => ({ data: { name: "박크루" }, error: null }),
      };
      return chain;
    });

    const res = await adjustAttendanceAction({
      targetProfileId: "prof-crew-2",
      businessDate: "2026-12-07",
      clockInAt: "2026-12-07T08:00:00Z",
      clockOutAt: "2026-12-07T16:00:00Z",
      reason: "퇴근 체크 누락",
    });

    expect(res).toEqual({ ok: true });
    await vi.waitFor(() => expect(mockNotifyDiscord).toHaveBeenCalledTimes(1));
    expect(lastEmbedFields()["대상 직원"]).toBe("박크루");
    expect(eqCalls).toEqual([
      ["store_id", "store-1"],
      ["id", "prof-crew-2"],
    ]);
  });

  it("sends the adjustment alert for a break-only edit with the confirmed break minutes", async () => {
    mockGetSession.mockResolvedValueOnce(managerSession);
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        business_date: "2026-12-07",
        status: "NORMAL",
        break_minutes: 0,
        target_name: "김크루",
        clock_in_at: "2026-12-07T08:00:00Z",
        clock_out_at: "2026-12-07T16:00:00Z",
      },
      error: null,
    });

    const res = await adjustAttendanceAction({
      targetProfileId: "prof-crew",
      businessDate: "2026-12-07",
      breakMinutes: 0,
      reason: "휴게 없이 근무 확인",
      breakOnly: true,
    });

    expect(res).toEqual({ ok: true });
    expect(mockAdminRpc).toHaveBeenCalledWith(
      "adjust_attendance",
      expect.objectContaining({
        p_break_only: true,
        p_break_minutes: 0,
        p_reason: "휴게 없이 근무 확인",
      }),
    );
    await vi.waitFor(() => expect(mockNotifyDiscord).toHaveBeenCalledTimes(1));
    const fields = lastEmbedFields();
    expect(fields["대상 직원"]).toBe("김크루");
    expect(fields["보정 사유"]).toBe("휴게 0분으로 수정 · 휴게 없이 근무 확인");
  });

  it.each([
    ["ADJUSTMENT_BUSINESS_DATE_IN_FUTURE", "아직 오지 않은 영업일"],
    ["CLOCK_IN_OUTSIDE_BUSINESS_DATE", "06:00"],
    ["CLOCK_TIME_IN_FUTURE", "현재 시각보다 늦은"],
    ["ATTENDANCE_SPAN_TOO_LONG", "24시간 이내"],
    ["ADJUSTMENT_REASON_REQUIRED", "보정 사유"],
    ["VOID_ATTENDANCE_NOT_ADJUSTABLE", "미근무(무효)"],
  ])("maps %s to its own Korean message and sends no alert", async (rpcCode, phrase) => {
    mockGetSession.mockResolvedValueOnce(managerSession);
    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: { message: rpcCode },
    });

    const res = await adjustAttendanceAction({
      targetProfileId: "prof-crew",
      businessDate: "2026-12-07",
      clockInAt: "2026-12-07T08:00:00Z",
      clockOutAt: "2026-12-07T16:00:00Z",
      reason: "보정",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe(rpcCode);
      expect(res.message).toContain(phrase);
    }
    expect(mockAfter).not.toHaveBeenCalled();
    expect(mockNotifyDiscord).not.toHaveBeenCalled();
  });
});
