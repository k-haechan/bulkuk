import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isValidIsoCalendarDate,
  mapStaffRpcError,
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

import {
  createStaffProfileAction,
  reissueInviteCodeAction,
  updateStaffNameAction,
  updateStaffPayProfileAction,
} from "./staff";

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

describe("updateStaffPayProfileAction", () => {
  const TARGET_ID = "22222222-2222-2222-2222-222222222203";

  function signInAsOwner() {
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
  }

  function lastRpcArgs(): Record<string, unknown> {
    const call = mockAdminRpc.mock.calls.at(-1);
    expect(call?.[0]).toBe("update_staff_pay_profile");
    return call?.[1] as Record<string, unknown>;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminRpc.mockResolvedValue({ data: { profile_id: TARGET_ID }, error: null });
  });

  // 기본 휴게시간은 0~480분의 정수만 받는다.
  it.each([
    [-1, false],
    [0, true],
    [480, true],
    [481, false],
    [30.5, false],
    [Number.NaN, false],
  ])("validates HOURLY defaultBreakMinutes=%s (accepted: %s)", async (minutes, accepted) => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      effectiveFrom: "2027-01-01",
      payType: "HOURLY",
      hourlyWage: 12000,
      roundingUnit: 10,
      defaultBreakMinutes: minutes,
    });

    if (accepted) {
      expect(res).toEqual({ ok: true });
      expect(lastRpcArgs().p_default_break_minutes).toBe(minutes);
    } else {
      expect(res).toEqual({
        ok: false,
        message: "기본 휴게시간은 0분 이상 480분 이하의 정수로 입력해 주세요.",
      });
      expect(mockAdminRpc).not.toHaveBeenCalled();
    }
  });

  it("ignores defaultBreakMinutes for MONTHLY pay and never forwards it", async () => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      effectiveFrom: "2027-01-01",
      payType: "MONTHLY",
      monthlySalary: 2800000,
      defaultBreakMinutes: 999,
    });

    expect(res).toEqual({ ok: true });
    const args = lastRpcArgs();
    expect(args.p_default_break_minutes).toBeNull();
    expect(args.p_hourly_wage).toBeNull();
    expect(args.p_monthly_salary).toBe(2800000);
  });

  it("leaves the break untouched (null) when HOURLY defaultBreakMinutes is not given", async () => {
    signInAsOwner();

    await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      effectiveFrom: "2027-01-01",
      payType: "HOURLY",
      hourlyWage: 13000,
    });

    expect(lastRpcArgs().p_default_break_minutes).toBeNull();
  });

  // GitHub Issue #33 · M-7: 빈 값은 "건드리지 않음", 지우려면 clear 플래그를 명시한다.
  it("treats blank phone and bank account as untouched and sends no clear flags", async () => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      phone: "   ",
      bankAccount: "",
    });

    expect(res).toEqual({ ok: true });
    const args = lastRpcArgs();
    expect(args.p_phone).toBeNull();
    expect(args.p_bank_account).toBeNull();
    // 평소 요청은 clear 인자를 아예 보내지 않는다.
    expect(Object.keys(args).filter((k) => k.startsWith("p_clear_"))).toEqual([]);
  });

  it("sends only the clear flags that were requested", async () => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      phone: "010-1234-5678",
      clearBankAccount: true,
    });

    expect(res).toEqual({ ok: true });
    const args = lastRpcArgs();
    expect(args.p_phone).toBe("010-1234-5678");
    expect(args.p_bank_account).toBeNull();
    expect(args.p_clear_bank_account).toBe(true);
    expect("p_clear_phone" in args).toBe(false);
  });

  // GitHub Issue #47: 퇴사일은 퇴사 처리에서만 기록한다. 요청을 직접 만들어 퇴사일을 넣거나
  // 지우려 해도 RPC 인자에 실리지 않는다(RPC 에도 그 인자가 없다).
  it.each([
    [{ employmentEndedOn: "2027-01-31" }],
    [{ clearEmploymentEndedOn: true }],
    [{ employmentEndedOn: "2027-01-31", clearEmploymentEndedOn: true }],
  ])("never forwards a crafted end date to the RPC: %o", async (crafted) => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      phone: "010-1234-5678",
      ...crafted,
    } as Parameters<typeof updateStaffPayProfileAction>[0]);

    expect(res).toEqual({ ok: true });
    const args = lastRpcArgs();
    expect(Object.keys(args).filter((k) => k.includes("ended_on"))).toEqual([]);
    expect(args.p_phone).toBe("010-1234-5678");
  });

  it.each([
    [{ phone: "010-1234-5678", clearPhone: true }],
    [{ bankAccount: "국민 123-45", clearBankAccount: true }],
  ])("rejects clearing and setting the same field together: %o", async (fields) => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      ...fields,
    });

    expect(res).toEqual({
      ok: false,
      message: "같은 항목을 지우면서 동시에 새 값으로 바꿀 수는 없습니다.",
    });
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  // 직원 수정 모달은 지우기 표시를 항상 불리언으로 보낸다(꺼져 있으면 false).
  it("sends no clear flags when the modal reports them as false", async () => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      phone: "010-1234-5678",
      bankAccount: null,
      clearPhone: false,
      clearBankAccount: false,
    });

    expect(res).toEqual({ ok: true });
    const args = lastRpcArgs();
    expect(args.p_phone).toBe("010-1234-5678");
    expect(args.p_bank_account).toBeNull();
    expect(Object.keys(args).filter((k) => k.startsWith("p_clear_"))).toEqual([]);
  });

  it("clears phone and bank account together with no values attached", async () => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      phone: null,
      bankAccount: null,
      clearPhone: true,
      clearBankAccount: true,
    });

    expect(res).toEqual({ ok: true });
    const args = lastRpcArgs();
    expect(args.p_phone).toBeNull();
    expect(args.p_bank_account).toBeNull();
    expect(args.p_clear_phone).toBe(true);
    expect(args.p_clear_bank_account).toBe(true);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/admin");
  });

  it("treats whitespace next to a clear flag as no value, not as a conflict", async () => {
    signInAsOwner();

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      phone: "   ",
      clearPhone: true,
    });

    expect(res).toEqual({ ok: true });
    const args = lastRpcArgs();
    expect(args.p_phone).toBeNull();
    expect(args.p_clear_phone).toBe(true);
  });

  it.each([
    ["CONFLICTING_CLEAR_AND_VALUE", "지우면서 동시에"],
  ])("returns the mapped message when the RPC raises %s", async (code, phrase) => {
    signInAsOwner();
    mockAdminRpc.mockResolvedValue({ data: null, error: { message: code } });

    const res = await updateStaffPayProfileAction({
      targetProfileId: TARGET_ID,
      clearPhone: true,
    });

    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.message).toContain(phrase);
    // 저장이 실패했으면 화면을 다시 그리게 하지 않는다.
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});

describe("updateStaffNameAction (Issue #63 결정 9)", () => {
  const TARGET_ID = "22222222-2222-2222-2222-222222222203";
  const NAME_MESSAGE = "직원 이름은 1~20자로 입력해 주세요.";

  function signInAs(role: "OWNER" | "MANAGER" | "CREW", isActive = true) {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: `auth-${role}` } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: `prof-${role}`,
          storeId: "store-1",
          authUserId: `auth-${role}`,
          name: "로그인한 사람",
          role,
          isActive,
        },
        storeName: "테스트 매장",
      },
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminRpc.mockResolvedValue({
      data: { profile_id: TARGET_ID, name: "김크루정" },
      error: null,
    });
  });

  it("saves the trimmed name through update_staff_name for an active OWNER", async () => {
    signInAs("OWNER");

    const res = await updateStaffNameAction({
      targetProfileId: TARGET_ID,
      name: "  김크루정 ",
    });

    expect(res).toEqual({ ok: true });
    expect(mockAdminRpc).toHaveBeenCalledWith("update_staff_name", {
      p_actor_auth_user_id: "auth-OWNER",
      p_target_profile_id: TARGET_ID,
      p_name: "김크루정",
    });
    // 이름은 근무표·오픈·마감·급여 화면 어디에나 나오므로 앱 전체를 다시 그린다.
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it.each([
    ["MANAGER", true, "사장님(OWNER) 권한으로만 실행할 수 있습니다."],
    ["CREW", true, "사장님(OWNER) 권한으로만 실행할 수 있습니다."],
    ["OWNER", false, "비활성화된 계정으로는 요청할 수 없습니다."],
  ] as const)(
    "refuses %s (active: %s) before calling the RPC",
    async (role, isActive, message) => {
      signInAs(role, isActive);

      const res = await updateStaffNameAction({
        targetProfileId: TARGET_ID,
        name: "김크루정",
      });

      expect(res).toEqual({ ok: false, message });
      expect(mockAdminRpc).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["empty", ""],
    ["spaces only", "   "],
    ["21 characters", "가".repeat(21)],
  ])("rejects a %s name without calling the RPC", async (_label, name) => {
    signInAs("OWNER");

    const res = await updateStaffNameAction({ targetProfileId: TARGET_ID, name });

    expect(res).toEqual({ ok: false, message: NAME_MESSAGE });
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("accepts 20 characters, the same limit as registration", async () => {
    signInAs("OWNER");

    const res = await updateStaffNameAction({
      targetProfileId: TARGET_ID,
      name: "가".repeat(20),
    });

    expect(res).toEqual({ ok: true });
  });

  it("rejects a malformed staff id", async () => {
    signInAs("OWNER");

    const res = await updateStaffNameAction({
      targetProfileId: "not-a-uuid",
      name: "김크루정",
    });

    expect(res).toEqual({ ok: false, message: "올바르지 않은 직원 식별자입니다." });
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("maps the RPC's INVALID_STAFF_NAME to the same message and does not revalidate", async () => {
    signInAs("OWNER");
    mockAdminRpc.mockResolvedValue({
      data: null,
      error: { message: "INVALID_STAFF_NAME" },
    });

    const res = await updateStaffNameAction({
      targetProfileId: TARGET_ID,
      name: "김크루정",
    });

    expect(res).toEqual({ ok: false, message: NAME_MESSAGE });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});

describe("mapStaffRpcError", () => {
  it("uses a PAYROLL_LOCKED message that fits hire date, end date, and pay effective date alike", () => {
    const message = mapStaffRpcError("PAYROLL_LOCKED:2026-11");
    expect(message).toContain("급여가 확정된 달");
    expect(message).not.toContain("입사일");
    expect(message).not.toContain("퇴사일");
  });

  it.each([
    ["CONFLICTING_CLEAR_AND_VALUE", "지우면서 동시에"],
    ["PAY_TERM_CONFLICT_WITH_LATER_TERM:2027-02-15", "이후에 적용되는"],
    ["PAY_TERM_CONFLICT_IN_MONTH:2027-02-15", "같은 달"],
    ["MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM", "적용일을 입사일로"],
    ["MID_MONTH_CHANGE_ONLY_HOURLY_WAGE_ALLOWED", "시급만"],
    ["INVALID_DEFAULT_BREAK_MINUTES", "기본 휴게시간"],
  ])("maps %s to a specific Korean message", (rpcMessage, phrase) => {
    const message = mapStaffRpcError(rpcMessage);
    expect(message).toContain(phrase);
    expect(message).not.toContain("입력 값을 확인한 뒤 다시 시도");
  });
});
