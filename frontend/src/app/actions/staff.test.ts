import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isValidIsoCalendarDate,
  validateCreateStaffInput,
} from "@/lib/auth/staff";
import { getKstBusinessDate } from "@/lib/time/business-date";

const mockGetUser = vi.fn();
const mockResolveProfile = vi.fn();
const mockAdminRpc = vi.fn();
const mockRevalidatePath = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: mockGetUser,
    },
  }),
}));

vi.mock("@/lib/auth/session", () => ({
  resolveProfileByAuthUserId: (...args: unknown[]) =>
    mockResolveProfile(...args),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mockAdminRpc,
  }),
}));

import { createStaffProfileAction, reissueInviteCodeAction } from "./staff";

describe("staff registration pure validation", () => {
  it("computes KST 06:00 business-day boundary accurately", () => {
    // 2026-12-02 05:59 KST = 2026-12-01 20:59 UTC -> business_date 2026-12-01
    expect(getKstBusinessDate(new Date("2026-12-01T20:59:00Z"))).toBe(
      "2026-12-01",
    );
    // 2026-12-02 06:00 KST = 2026-12-01 21:00 UTC -> business_date 2026-12-02
    expect(getKstBusinessDate(new Date("2026-12-01T21:00:00Z"))).toBe(
      "2026-12-02",
    );
  });

  it("rejects impossible calendar dates like 2026-02-31 while allowing leap days", () => {
    expect(isValidIsoCalendarDate("2026-02-31")).toBe(false);
    expect(isValidIsoCalendarDate("2026-02-29")).toBe(false);
    expect(isValidIsoCalendarDate("2026-04-31")).toBe(false);
    expect(isValidIsoCalendarDate("2024-02-29")).toBe(true);

    const res = validateCreateStaffInput({
      name: "김크루",
      role: "CREW",
      payType: "HOURLY",
      hourlyWage: 12000,
      employmentStartedOn: "2026-02-31",
    });
    expect(res.ok).toBe(false);
  });

  it("blocks OWNER role to enforce ADR-0010 (no OWNER pay profile/terms)", () => {
    const res = validateCreateStaffInput({
      name: "사장님",
      role: "OWNER",
      payType: "MONTHLY",
      monthlySalary: 3000000,
      employmentStartedOn: "2026-12-01",
    });
    expect(res.ok).toBe(false);
  });

  it("validates HOURLY staff with default 0-minute break and 10-won rounding", () => {
    const res = validateCreateStaffInput({
      name: "  김크루 ",
      role: "CREW",
      payType: "HOURLY",
      hourlyWage: 12000,
      employmentStartedOn: "2026-12-03",
      phone: "010-1234-5678",
    });

    expect(res).toEqual({
      ok: true,
      data: {
        p_name: "김크루",
        p_role: "CREW",
        p_pay_type: "HOURLY",
        p_hourly_wage: 12000,
        p_monthly_salary: null,
        p_employment_started_on: "2026-12-03",
        p_rounding_unit: 10,
        p_default_break_minutes: 0,
        p_phone: "010-1234-5678",
        p_bank_account: null,
        p_invite_expires_hours: 72,
      },
    });
  });

  it("forces default_break_minutes=0 and hourly_wage=null for MONTHLY staff", () => {
    const res = validateCreateStaffInput({
      name: "이매니저",
      role: "MANAGER",
      payType: "MONTHLY",
      monthlySalary: 2800000,
      defaultBreakMinutes: 30,
      employmentStartedOn: "2026-12-01",
    });

    expect(res).toEqual({
      ok: true,
      data: {
        p_name: "이매니저",
        p_role: "MANAGER",
        p_pay_type: "MONTHLY",
        p_hourly_wage: null,
        p_monthly_salary: 2800000,
        p_employment_started_on: "2026-12-01",
        p_rounding_unit: 10,
        p_default_break_minutes: 0,
        p_phone: null,
        p_bank_account: null,
        p_invite_expires_hours: 72,
      },
    });
  });
});

describe("createStaffProfileAction & reissueInviteCodeAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects non-OWNER callers before invoking service_role RPC", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-mgr-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-mgr-1",
          storeId: "store-1",
          authUserId: "auth-mgr-1",
          name: "매니저",
          role: "MANAGER",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });

    const res = await createStaffProfileAction({
      name: "신규크루",
      role: "CREW",
      payType: "HOURLY",
      hourlyWage: 12000,
      employmentStartedOn: "2026-12-03",
    });

    expect(res.ok).toBe(false);
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("rejects inactive OWNER profiles", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-inactive-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-1",
          storeId: "store-1",
          authUserId: "auth-inactive-1",
          name: "퇴사자",
          role: "OWNER",
          isActive: false,
        },
        storeName: "송리단길 벌컥",
      },
    });

    const res = await createStaffProfileAction({
      name: "신규크루",
      role: "CREW",
      payType: "HOURLY",
      hourlyWage: 12000,
      employmentStartedOn: "2026-12-03",
    });

    expect(res.ok).toBe(false);
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("invokes create_staff_profile RPC for active OWNER and returns issued 6-char code", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-owner-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-owner-1",
          storeId: "store-1",
          authUserId: "auth-owner-1",
          name: "사장님",
          role: "OWNER",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        profile_id: "22222222-2222-2222-2222-222222222299",
        invite_code: "AB34CD",
        expires_at: "2026-12-06T12:00:00Z",
      },
      error: null,
    });

    const res = await createStaffProfileAction({
      name: "박크루",
      role: "CREW",
      payType: "HOURLY",
      hourlyWage: 13000,
      roundingUnit: 10,
      defaultBreakMinutes: 0,
      employmentStartedOn: "2026-12-03",
      phone: "010-9999-8888",
      bankAccount: "카카오뱅크 3333-00-1234567",
    });

    expect(mockAdminRpc).toHaveBeenCalledWith("create_staff_profile", {
      p_actor_auth_user_id: "auth-owner-1",
      p_name: "박크루",
      p_role: "CREW",
      p_pay_type: "HOURLY",
      p_hourly_wage: 13000,
      p_monthly_salary: null,
      p_employment_started_on: "2026-12-03",
      p_rounding_unit: 10,
      p_default_break_minutes: 0,
      p_phone: "010-9999-8888",
      p_bank_account: "카카오뱅크 3333-00-1234567",
      p_invite_expires_hours: 72,
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/admin");
    expect(res).toEqual({
      ok: true,
      profileId: "22222222-2222-2222-2222-222222222299",
      inviteCode: "AB34CD",
      expiresAt: "2026-12-06T12:00:00Z",
    });
  });

  it("reissues invite code via reissue_invite_code RPC for active OWNER", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-owner-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-owner-1",
          storeId: "store-1",
          authUserId: "auth-owner-1",
          name: "사장님",
          role: "OWNER",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        profile_id: "22222222-2222-2222-2222-222222222203",
        invite_code: "ZX98YQ",
        expires_at: "2026-12-06T15:00:00Z",
      },
      error: null,
    });

    const res = await reissueInviteCodeAction(
      "22222222-2222-2222-2222-222222222203",
      72,
    );

    expect(mockAdminRpc).toHaveBeenCalledWith("reissue_invite_code", {
      p_actor_auth_user_id: "auth-owner-1",
      p_target_profile_id: "22222222-2222-2222-2222-222222222203",
      p_invite_expires_hours: 72,
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/admin");
    expect(res).toEqual({
      ok: true,
      profileId: "22222222-2222-2222-2222-222222222203",
      inviteCode: "ZX98YQ",
      expiresAt: "2026-12-06T15:00:00Z",
    });
  });

  it("rejects invalid UUID in reissueInviteCodeAction", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-owner-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-owner-1",
          storeId: "store-1",
          authUserId: "auth-owner-1",
          name: "사장님",
          role: "OWNER",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });

    const res = await reissueInviteCodeAction("not-a-uuid");
    expect(res.ok).toBe(false);
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("propagates profile lookup failure instead of treating it as inactive", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-owner-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: false,
      message: "계정 프로필을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    });

    const res = await createStaffProfileAction({
      name: "박크루",
      role: "CREW",
      payType: "HOURLY",
      hourlyWage: 12000,
      employmentStartedOn: "2026-12-03",
    });

    expect(res).toEqual({
      ok: false,
      message: "계정 프로필을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    });
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });
});
