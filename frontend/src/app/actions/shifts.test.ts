import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  mockGetAuthSessionState,
  mockAdminRpc,
  mockUserRpc,
  mockNotifyDiscord,
  mockAfter,
  mockRevalidatePath,
} = vi.hoisted(() => ({
  mockGetAuthSessionState: vi.fn(),
  mockAdminRpc: vi.fn(),
  mockUserRpc: vi.fn(),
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

describe("shifts Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

    const res = await requestShiftChangeAction({
      shiftId: "sh-1",
      requestedSubstituteId: "p-crew-2",
      requestedSubstituteName: "박크루",
      requestNote: "학교 시험",
    });

    expect(res.ok).toBe(true);
    expect(mockUserRpc).toHaveBeenCalledWith(
      "request_shift_change",
      expect.objectContaining({ p_shift_id: "sh-1" }),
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
      data: { ok: true },
      error: null,
    });

    const res = await reviewShiftAction({
      shiftId: "sh-1",
      decision: "APPROVED",
      businessDate: "2026-12-09",
      targetName: "김크루",
      substituteName: "박크루",
    });

    expect(res.ok).toBe(true);
    expect(mockAdminRpc).toHaveBeenCalledWith(
      "review_shift",
      expect.objectContaining({ p_decision: "APPROVED" }),
    );
    expect(mockNotifyDiscord).toHaveBeenCalledWith(
      "ATTENDANCE_SHIFT",
      expect.objectContaining({
        embeds: expect.arrayContaining([
          expect.objectContaining({ footer: { text: "EVENT: SHIFT_REVIEWED" } }),
        ]),
      }),
    );
  });
});
