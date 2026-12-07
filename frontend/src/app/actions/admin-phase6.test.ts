import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetUser,
  mockResolveProfile,
  mockAdminRpc,
  mockStoreUpdateEq,
  mockRevalidatePath,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockResolveProfile: vi.fn(),
  mockAdminRpc: vi.fn(),
  mockStoreUpdateEq: vi.fn(),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("@/lib/auth/session", () => ({
  resolveProfileByAuthUserId: mockResolveProfile,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mockAdminRpc,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: mockGetUser,
    },
    from: () => ({
      update: () => ({
        eq: mockStoreUpdateEq,
      }),
    }),
  }),
}));

import {
  deactivateStaffAction,
  updateStoreSettingsAction,
} from "./staff";

const OWNER_UUID = "11111111-1111-1111-1111-111111111111";
const STAFF_UUID = "22222222-2222-2222-2222-222222222222";

function mockActiveOwner() {
  mockGetUser.mockResolvedValue({
    data: { user: { id: "auth-owner-1" } },
    error: null,
  });
  mockResolveProfile.mockResolvedValue({
    ok: true,
    data: {
      profile: {
        id: OWNER_UUID,
        storeId: "store-1",
        authUserId: "auth-owner-1",
        name: "사장님",
        role: "OWNER",
        isActive: true,
      },
      storeName: "송리단길 벌컥",
    },
  });
}

describe("Phase 6 admin staff & store settings actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks OWNER self-deactivation before calling RPC", async () => {
    mockActiveOwner();

    const res = await deactivateStaffAction({
      targetProfileId: OWNER_UUID,
      employmentEndedOn: "2026-12-07",
    });

    expect(res.ok).toBe(false);
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("calls deactivate_staff RPC for non-OWNER staff", async () => {
    mockActiveOwner();
    mockAdminRpc.mockResolvedValue({ data: { ok: true }, error: null });

    const res = await deactivateStaffAction({
      targetProfileId: STAFF_UUID,
      employmentEndedOn: "2026-12-07",
    });

    expect(res.ok).toBe(true);
    expect(mockAdminRpc).toHaveBeenCalledWith("deactivate_staff", {
      p_actor_auth_user_id: "auth-owner-1",
      p_target_profile_id: STAFF_UUID,
      p_employment_ended_on: "2026-12-07",
    });
  });

  it("rejects GPS radius outside 30-50m range", async () => {
    mockActiveOwner();

    const tooSmall = await updateStoreSettingsAction({
      latitude: 37.5085,
      longitude: 127.1066,
      allowedRadiusM: 25,
    });
    const tooLarge = await updateStoreSettingsAction({
      latitude: 37.5085,
      longitude: 127.1066,
      allowedRadiusM: 60,
    });

    expect(tooSmall.ok).toBe(false);
    expect(tooLarge.ok).toBe(false);
    expect(mockStoreUpdateEq).not.toHaveBeenCalled();
  });

  it("updates store coordinates and valid 30-50m radius for OWNER", async () => {
    mockActiveOwner();
    mockStoreUpdateEq.mockResolvedValue({ error: null });

    const res = await updateStoreSettingsAction({
      latitude: 37.508512,
      longitude: 127.106612,
      allowedRadiusM: 45,
    });

    expect(res.ok).toBe(true);
    expect(mockStoreUpdateEq).toHaveBeenCalledWith("id", "store-1");
  });
});
