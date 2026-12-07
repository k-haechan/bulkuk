import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetAuthSessionState, mockAdminRpc, mockRevalidatePath } = vi.hoisted(
  () => ({
    mockGetAuthSessionState: vi.fn(),
    mockAdminRpc: vi.fn(),
    mockRevalidatePath: vi.fn(),
  }),
);

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("@/lib/auth/session", () => ({
  getAuthSessionState: mockGetAuthSessionState,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mockAdminRpc,
  }),
}));

import { confirmPayrollAction } from "./payroll";

describe("confirmPayrollAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks non-OWNER roles from confirming payroll", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-mgr",
      profile: { id: "p-mgr", storeId: "s-1", name: "이매니저", role: "MANAGER" },
    });

    const res = await confirmPayrollAction({
      yearMonth: "2026-11",
      adjustments: {},
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("UNAUTHORIZED");
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("returns PAYROLL_UNRESOLVED list from confirm_payroll RPC", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-owner",
      profile: { id: "p-owner", storeId: "s-1", name: "사장님", role: "OWNER" },
    });
    mockAdminRpc.mockResolvedValue({
      data: {
        ok: false,
        code: "PAYROLL_UNRESOLVED",
        unresolved: [
          {
            business_date: "2026-11-28",
            profile_id: "p-crew",
            name: "김크루",
            reason: "UNCLOSED_ATTENDANCE",
          },
        ],
      },
      error: null,
    });

    const res = await confirmPayrollAction({
      yearMonth: "2026-11",
      adjustments: {},
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("PAYROLL_UNRESOLVED");
      expect(res.unresolved).toHaveLength(1);
    }
  });

  it("confirms payroll idempotently for OWNER", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-owner",
      profile: { id: "p-owner", storeId: "s-1", name: "사장님", role: "OWNER" },
    });
    mockAdminRpc.mockResolvedValue({
      data: {
        ok: true,
        already_confirmed: false,
        year_month: "2026-11",
        confirmed_at: "2026-12-01T00:00:00Z",
        snapshot_count: 3,
      },
      error: null,
    });

    const res = await confirmPayrollAction({
      yearMonth: "2026-11",
      adjustments: {
        "p-crew": { adjustment_amount: 30000, adjustment_note: "주말 보너스" },
      },
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.snapshotCount).toBe(3);
    }
    expect(mockRevalidatePath).toHaveBeenCalledWith("/admin");
  });
});
