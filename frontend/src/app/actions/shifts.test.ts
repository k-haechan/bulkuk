import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  mockGetAuthSessionState,
  mockAdminRpc,
  mockUserRpc,
  mockUserFrom,
  mockNotifyDiscord,
  mockAfter,
  mockRevalidatePath,
} = vi.hoisted(() => ({
  mockGetAuthSessionState: vi.fn(),
  mockAdminRpc: vi.fn(),
  mockUserRpc: vi.fn(),
  mockUserFrom: vi.fn(),
  mockNotifyDiscord: vi.fn(),
  mockAfter: vi.fn((cb: () => Promise<void> | void) => {
    void cb();
  }),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("next/server", () => ({
  after: mockAfter,
}));

vi.mock("@/lib/auth/session", () => ({
  getAuthSessionState: mockGetAuthSessionState,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mockAdminRpc,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: mockUserRpc,
    from: mockUserFrom,
  }),
}));

vi.mock("@/lib/discord/notify", async () => {
  const actual = await vi.importActual<typeof import("@/lib/discord/notify")>(
    "@/lib/discord/notify",
  );
  return {
    ...actual,
    notifyDiscord: mockNotifyDiscord,
  };
});

import {
  createShiftAction,
  requestShiftChangeAction,
  reviewShiftAction,
} from "./shifts";

function lastEmbedFields(): Record<string, string> {
  const call = mockNotifyDiscord.mock.calls.at(-1);
  const payload = call?.[1] as {
    embeds: { fields: { name: string; value: string }[] }[];
  };
  return Object.fromEntries(
    (payload.embeds[0]?.fields ?? []).map((f) => [f.name, f.value]),
  );
}

/** 세션 클라이언트의 profiles 이름 조회를 흉내 내고, 어떤 조건으로 읽었는지 기록한다. */
function mockProfileNameLookup(name: string | null): [string, string][] {
  const eqCalls: [string, string][] = [];
  mockUserFrom.mockImplementation((table: string) => {
    expect(table).toBe("profiles");
    const chain = {
      select: () => chain,
      eq: (column: string, value: string) => {
        eqCalls.push([column, value]);
        return chain;
      },
      maybeSingle: async () => ({
        data: name === null ? null : { name },
        error: null,
      }),
    };
    return chain;
  });
  return eqCalls;
}

describe("shifts Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNotifyDiscord.mockResolvedValue(undefined);
  });

  it("blocks CREW from creating shifts", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-crew",
      profile: { id: "p-crew", storeId: "s-1", name: "김크루", role: "CREW" },
    });

    const res = await createShiftAction({
      profileId: "p-crew",
      businessDate: "2026-12-08",
      scheduledStartAt: "2026-12-08T08:00:00Z",
      scheduledEndAt: "2026-12-08T14:00:00Z",
      isOpenShift: false,
    });

    expect(res.ok).toBe(false);
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("calls session-based request_shift_change RPC and notifies Discord on CREW request", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-crew",
      profile: { id: "p-crew", storeId: "s-1", name: "김크루", role: "CREW" },
    });
    mockUserRpc.mockResolvedValue({
      data: { shift_id: "sh-1", business_date: "2026-12-09", request_status: "PENDING" },
      error: null,
    });

    const eqCalls = mockProfileNameLookup("박크루");

    // 브라우저가 옛 인자(requestedSubstituteName)를 끼워 보내도 알림에 쓰이지 않아야 한다. (#33 M-12)
    const forged = {
      shiftId: "sh-1",
      requestedSubstituteId: "p-crew-2",
      requestedSubstituteName: "위조된 대타",
      requestNote: "학교 시험",
    } as Parameters<typeof requestShiftChangeAction>[0];

    const res = await requestShiftChangeAction(forged);

    expect(res.ok).toBe(true);
    expect(mockUserRpc).toHaveBeenCalledWith(
      "request_shift_change",
      expect.objectContaining({ p_shift_id: "sh-1" }),
    );
    await vi.waitFor(() => expect(mockNotifyDiscord).toHaveBeenCalledTimes(1));
    expect(eqCalls).toEqual([
      ["store_id", "s-1"],
      ["id", "p-crew-2"],
    ]);
    expect(JSON.stringify(mockNotifyDiscord.mock.calls)).toContain("박크루");
    expect(JSON.stringify(mockNotifyDiscord.mock.calls)).not.toContain(
      "위조된 대타",
    );
    expect(mockNotifyDiscord).toHaveBeenCalledWith(
      "ATTENDANCE_SHIFT",
      expect.objectContaining({
        embeds: expect.arrayContaining([
          expect.objectContaining({ footer: { text: "EVENT: SHIFT_REQUESTED" } }),
        ]),
      }),
    );
  });

  it("approves shift via review_shift RPC and sends SHIFT_REVIEWED Discord alert", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-mgr",
      profile: { id: "p-mgr", storeId: "s-1", name: "이매니저", role: "MANAGER" },
    });
    mockAdminRpc.mockResolvedValue({
      data: {
        shift_id: "sh-1",
        business_date: "2026-12-09",
        request_status: "APPROVED",
        target_name: "김크루",
        substitute_name: "박크루",
      },
      error: null,
    });

    // 영업일·이름을 브라우저가 끼워 보내도 RPC 반환값만 알림에 쓴다. (#33 M-12)
    const forged = {
      shiftId: "sh-1",
      decision: "APPROVED",
      businessDate: "1999-01-01",
      targetName: "위조된 요청자",
      substituteName: "위조된 대타",
    } as Parameters<typeof reviewShiftAction>[0];

    const res = await reviewShiftAction(forged);

    expect(res.ok).toBe(true);
    expect(mockAdminRpc).toHaveBeenCalledWith("review_shift", {
      p_actor_auth_user_id: "u-mgr",
      p_shift_id: "sh-1",
      p_decision: "APPROVED",
    });
    const sent = JSON.stringify(mockNotifyDiscord.mock.calls);
    expect(sent).toContain("2026-12-09");
    expect(sent).toContain("김크루");
    expect(sent).toContain("박크루");
    expect(sent).not.toContain("1999-01-01");
    expect(sent).not.toContain("위조된");
    expect(mockNotifyDiscord).toHaveBeenCalledWith(
      "ATTENDANCE_SHIFT",
      expect.objectContaining({
        embeds: expect.arrayContaining([
          expect.objectContaining({ footer: { text: "EVENT: SHIFT_REVIEWED" } }),
        ]),
      }),
    );
  });

  it("never falls back to client-supplied names when the database returns none", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-owner",
      profile: { id: "p-owner", storeId: "s-1", name: "사장님", role: "OWNER" },
    });
    // 이름을 돌려주지 않는 이전 review_shift 반환 형태
    mockAdminRpc.mockResolvedValue({
      data: { shift_id: "sh-1", business_date: "2026-12-09", request_status: "REJECTED" },
      error: null,
    });

    const forged = {
      shiftId: "sh-1",
      decision: "REJECTED",
      targetName: "위조된 요청자",
    } as Parameters<typeof reviewShiftAction>[0];

    const res = await reviewShiftAction(forged);

    expect(res.ok).toBe(true);
    expect(mockNotifyDiscord).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockNotifyDiscord.mock.calls)).not.toContain("위조된");
    expect(Object.values(lastEmbedFields())).toContain("(이름 확인 불가)");
  });

  it("sends a time-only change request without looking up any substitute", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-crew",
      profile: { id: "p-crew", storeId: "s-1", name: "김크루", role: "CREW" },
    });
    mockUserRpc.mockResolvedValue({
      data: { shift_id: "sh-1", business_date: "2026-12-09", request_status: "PENDING" },
      error: null,
    });

    const res = await requestShiftChangeAction({
      shiftId: "sh-1",
      requestedStartAt: "2026-12-09T09:00:00Z",
      requestedEndAt: "2026-12-09T14:00:00Z",
    });

    expect(res.ok).toBe(true);
    await vi.waitFor(() => expect(mockNotifyDiscord).toHaveBeenCalledTimes(1));
    expect(mockUserFrom).not.toHaveBeenCalled();
  });

  // GitHub Issue #33 · Low: 근무 일정 RPC 가 내는 코드는 전부 전용 문구로 매핑한다.
  it.each([
    ["SHIFT_HAS_ATTENDANCE", "SHIFT_HAS_ATTENDANCE"],
    ["INVALID_SHIFT_TIME_RANGE", "INVALID_TIME_RANGE"],
    ["INVALID_TIME_RANGE", "INVALID_TIME_RANGE"],
    ["INVALID_SHIFT_PROFILE", "INVALID_SHIFT_PROFILE"],
    ["SHIFT_NOT_FOUND", "SHIFT_NOT_FOUND"],
    ["SHIFT_NOT_FOUND_OR_FORBIDDEN", "SHIFT_NOT_FOUND"],
    ["INCOMPLETE_TIME_CHANGE", "INCOMPLETE_TIME_CHANGE"],
    ["STAFF_NOT_FOUND_OR_INACTIVE", "STAFF_NOT_FOUND_OR_INACTIVE"],
    ["INVALID_REVIEW_DECISION", "INVALID_REVIEW_DECISION"],
    ["SHIFT_ALREADY_EXISTS:SUBSTITUTE", "SUBSTITUTE_SHIFT_ALREADY_EXISTS"],
    ["SHIFT_ALREADY_EXISTS", "SHIFT_ALREADY_EXISTS"],
    ["SHIFT_ALREADY_ATTENDED", "SHIFT_ALREADY_ATTENDED"],
    ["SHIFT_ALREADY_ABSENT", "SHIFT_ALREADY_ABSENT"],
    ["SHIFT_NOT_PENDING", "SHIFT_NOT_PENDING"],
    ["SHIFT_IN_PAST", "SHIFT_IN_PAST"],
    ["SHIFT_REQUEST_ALREADY_PENDING", "SHIFT_REQUEST_ALREADY_PENDING"],
    ["SHIFT_REQUEST_PENDING", "SHIFT_REQUEST_PENDING"],
    ["EMPTY_SHIFT_CHANGE_REQUEST", "EMPTY_SHIFT_CHANGE_REQUEST"],
    ["CANNOT_SUBSTITUTE_SELF", "CANNOT_SUBSTITUTE_SELF"],
    ["INVALID_SUBSTITUTE_PROFILE", "INVALID_SUBSTITUTE_PROFILE"],
    ["REQUEST_NOTE_TOO_LONG", "REQUEST_NOTE_TOO_LONG"],
    ["OPERATION_CLOSED", "OPERATION_CLOSED"],
    ["PAYROLL_LOCKED:2026-11", "PAYROLL_LOCKED"],
  ])("maps shift RPC error %s to %s instead of the generic message", async (rpcMessage, expectedCode) => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-owner",
      profile: { id: "p-owner", storeId: "s-1", name: "사장님", role: "OWNER" },
    });
    mockAdminRpc.mockResolvedValue({ data: null, error: { message: rpcMessage } });

    const res = await reviewShiftAction({ shiftId: "sh-1", decision: "APPROVED" });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe(expectedCode);
      expect(res.message).not.toContain("잠시 후 다시 시도");
    }
    expect(mockNotifyDiscord).not.toHaveBeenCalled();
  });

  it("tells a duplicate substitute shift apart from a duplicate assignment", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-owner",
      profile: { id: "p-owner", storeId: "s-1", name: "사장님", role: "OWNER" },
    });
    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "SHIFT_ALREADY_EXISTS:SUBSTITUTE" },
    });
    const substitute = await reviewShiftAction({ shiftId: "sh-1", decision: "APPROVED" });

    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "SHIFT_ALREADY_EXISTS" },
    });
    const assignment = await createShiftAction({
      profileId: "p-crew",
      businessDate: "2026-12-08",
      scheduledStartAt: "2026-12-08T08:00:00Z",
      scheduledEndAt: "2026-12-08T14:00:00Z",
      isOpenShift: false,
    });

    expect(substitute).toMatchObject({ ok: false, code: "SUBSTITUTE_SHIFT_ALREADY_EXISTS" });
    expect(assignment).toMatchObject({ ok: false, code: "SHIFT_ALREADY_EXISTS" });
    if (!substitute.ok && !assignment.ok) {
      expect(substitute.message).toContain("대타 직원");
      expect(assignment.message).not.toBe(substitute.message);
    }
  });
});
