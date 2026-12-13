import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetUser,
  mockResolveProfile,
  mockAdminRpc,
  mockStoreUpdate,
  mockStoreUpdateEq,
  mockRevalidatePath,
} = vi.hoisted(() => ({
  mockStoreUpdate: vi.fn(),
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
      update: (payload: unknown) => {
        mockStoreUpdate(payload);
        return { eq: mockStoreUpdateEq };
      },
    }),
  }),
}));

import {
  deactivateStaffAction,
  updateDefaultShiftHoursAction,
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

describe("updateDefaultShiftHoursAction (Issue #80 기본 근무 시간)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const WEEKDAY = { startMin: 1080, endMin: 1380 }; // 18:00 ~ 23:00
  const WEEKEND = { startMin: 960, endMin: 1560 }; // 16:00 ~ 익일 02:00

  it("saves the weekday and weekend hours as minutes for the OWNER's own store", async () => {
    mockActiveOwner();
    mockStoreUpdateEq.mockResolvedValue({ error: null });

    const res = await updateDefaultShiftHoursAction({
      weekday: WEEKDAY,
      weekend: WEEKEND,
    });

    expect(res.ok).toBe(true);
    expect(mockStoreUpdate).toHaveBeenCalledWith({
      weekday_shift_start_min: 1080,
      weekday_shift_end_min: 1380,
      weekend_shift_start_min: 960,
      weekend_shift_end_min: 1560,
    });
    expect(mockStoreUpdateEq).toHaveBeenCalledWith("id", "store-1");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/admin");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/shifts");
  });

  it.each([
    ["30분 단위가 아닌 출근", { startMin: 1090, endMin: 1380 }],
    ["30분 단위가 아닌 퇴근", { startMin: 1080, endMin: 1390 }],
    ["출근과 퇴근이 같음", { startMin: 1080, endMin: 1080 }],
    ["출근이 퇴근보다 늦음", { startMin: 1380, endMin: 1080 }],
    ["06:00 이전 출근", { startMin: 330, endMin: 1380 }],
    ["익일 06:00 이후 퇴근", { startMin: 1080, endMin: 1830 }],
    ["숫자가 아닌 값", { startMin: Number.NaN, endMin: 1380 }],
  ])("rejects %s without touching the store", async (_label, bad) => {
    mockActiveOwner();

    const asWeekday = await updateDefaultShiftHoursAction({
      weekday: bad,
      weekend: WEEKEND,
    });
    const asWeekend = await updateDefaultShiftHoursAction({
      weekday: WEEKDAY,
      weekend: bad,
    });

    expect(asWeekday.ok).toBe(false);
    expect(asWeekend.ok).toBe(false);
    expect(mockStoreUpdate).not.toHaveBeenCalled();
  });

  it.each(["MANAGER", "CREW"] as const)(
    "blocks %s from changing the default hours",
    async (role) => {
      mockActiveOwner();
      mockResolveProfile.mockResolvedValue({
        ok: true,
        data: {
          profile: {
            id: STAFF_UUID,
            storeId: "store-1",
            authUserId: "auth-staff-1",
            name: "직원",
            role,
            isActive: true,
          },
          storeName: "송리단길 벌컥",
        },
      });

      const res = await updateDefaultShiftHoursAction({
        weekday: WEEKDAY,
        weekend: WEEKEND,
      });

      expect(res.ok).toBe(false);
      expect(mockStoreUpdate).not.toHaveBeenCalled();
    },
  );

  it("reports a Korean message and skips revalidation when the store update fails", async () => {
    mockActiveOwner();
    mockStoreUpdateEq.mockResolvedValue({ error: { message: "boom" } });

    const res = await updateDefaultShiftHoursAction({
      weekday: WEEKDAY,
      weekend: WEEKEND,
    });

    expect(res).toEqual({
      ok: false,
      message: "기본 근무 시간을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});
