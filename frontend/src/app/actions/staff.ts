"use server";

import { revalidatePath } from "next/cache";
import { resolveProfileByAuthUserId } from "@/lib/auth/session";
import {
  mapStaffRpcError,
  parseStaffName,
  validateCreateStaffInput,
  type CreateStaffFormInput,
} from "@/lib/auth/staff";
import { isValidDefaultRange, type MinuteRange } from "@/lib/shifts/time-range";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PayType } from "@/types/auth";

interface StaffInviteRpcResponse {
  profile_id: string;
  invite_code: string;
  expires_at: string;
}

export type StaffActionResult =
  | {
      ok: true;
      profileId: string;
      inviteCode: string;
      expiresAt: string;
    }
  | {
      ok: false;
      message: string;
    };

export type SimpleAdminActionResult =
  | { ok: true }
  | { ok: false; message: string };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

async function requireActiveOwnerContext(): Promise<
  | { ok: true; authUserId: string; profileId: string; storeId: string }
  | { ok: false; message: string }
> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { ok: false, message: "로그인이 필요합니다. 다시 로그인해 주세요." };
  }

  const lookup = await resolveProfileByAuthUserId(user.id);
  if (!lookup.ok) {
    return {
      ok: false,
      message: lookup.message,
    };
  }

  if (!lookup.data || !lookup.data.profile.isActive) {
    return {
      ok: false,
      message: "비활성화된 계정으로는 요청할 수 없습니다.",
    };
  }

  if (lookup.data.profile.role !== "OWNER") {
    return {
      ok: false,
      message: "사장님(OWNER) 권한으로만 실행할 수 있습니다.",
    };
  }

  return {
    ok: true,
    authUserId: user.id,
    profileId: lookup.data.profile.id,
    storeId: lookup.data.profile.storeId,
  };
}

export async function createStaffProfileAction(
  input: CreateStaffFormInput,
): Promise<StaffActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  const validated = validateCreateStaffInput(input);
  if (!validated.ok) {
    return validated;
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("create_staff_profile", {
    p_actor_auth_user_id: ownerCheck.authUserId,
    ...validated.data,
  });

  if (error || !data) {
    return {
      ok: false,
      message: mapStaffRpcError(error?.message ?? ""),
    };
  }

  const result = data as StaffInviteRpcResponse;
  revalidatePath("/admin");

  return {
    ok: true,
    profileId: result.profile_id,
    inviteCode: result.invite_code.trim(),
    expiresAt: result.expires_at,
  };
}

export async function reissueInviteCodeAction(
  targetProfileId: string,
  inviteExpiresHours: number = 72,
): Promise<StaffActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  if (!UUID_PATTERN.test(targetProfileId)) {
    return { ok: false, message: "올바르지 않은 직원 식별자입니다." };
  }

  const validHours =
    Number.isInteger(inviteExpiresHours) &&
    inviteExpiresHours >= 1 &&
    inviteExpiresHours <= 720
      ? inviteExpiresHours
      : 72;

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("reissue_invite_code", {
    p_actor_auth_user_id: ownerCheck.authUserId,
    p_target_profile_id: targetProfileId,
    p_invite_expires_hours: validHours,
  });

  if (error || !data) {
    return {
      ok: false,
      message: mapStaffRpcError(error?.message ?? ""),
    };
  }

  const result = data as StaffInviteRpcResponse;
  revalidatePath("/admin");

  return {
    ok: true,
    profileId: result.profile_id,
    inviteCode: result.invite_code.trim(),
    expiresAt: result.expires_at,
  };
}

export async function updateStaffPayProfileAction(input: {
  targetProfileId: string;
  effectiveFrom?: string | null;
  payType?: PayType | null;
  hourlyWage?: number | null;
  monthlySalary?: number | null;
  roundingUnit?: number | null;
  defaultBreakMinutes?: number | null;
  phone?: string | null;
  bankAccount?: string | null;
  employmentStartedOn?: string | null;
  employmentEndedOn?: string | null;
  /**
   * 값을 비울 때만 true 로 보낸다. 연락처·계좌·퇴사일은 null(또는 빈 문자열)이면
   * "건드리지 않음"이고, 지우려면 아래 플래그를 명시해야 한다. (#33 M-7)
   */
  clearPhone?: boolean;
  clearBankAccount?: boolean;
  clearEmploymentEndedOn?: boolean;
}): Promise<SimpleAdminActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  if (!UUID_PATTERN.test(input.targetProfileId)) {
    return { ok: false, message: "올바르지 않은 직원 식별자입니다." };
  }

  const phone = input.phone?.trim() || null;
  const bankAccount = input.bankAccount?.trim() || null;
  const clearPhone = input.clearPhone === true;
  const clearBankAccount = input.clearBankAccount === true;
  const clearEmploymentEndedOn = input.clearEmploymentEndedOn === true;

  if (
    (clearPhone && phone) ||
    (clearBankAccount && bankAccount) ||
    (clearEmploymentEndedOn && input.employmentEndedOn)
  ) {
    return {
      ok: false,
      message: "같은 항목을 지우면서 동시에 새 값으로 바꿀 수는 없습니다.",
    };
  }

  if (input.effectiveFrom && !DATE_PATTERN.test(input.effectiveFrom)) {
    return { ok: false, message: "급여 적용일 형식이 올바르지 않습니다." };
  }
  if (
    input.employmentStartedOn &&
    !DATE_PATTERN.test(input.employmentStartedOn)
  ) {
    return { ok: false, message: "입사일 형식이 올바르지 않습니다." };
  }
  if (input.employmentEndedOn && !DATE_PATTERN.test(input.employmentEndedOn)) {
    return { ok: false, message: "퇴사일 형식이 올바르지 않습니다." };
  }
  if (
    input.payType === "HOURLY" &&
    typeof input.defaultBreakMinutes === "number" &&
    (!Number.isInteger(input.defaultBreakMinutes) ||
      input.defaultBreakMinutes < 0 ||
      input.defaultBreakMinutes > 480)
  ) {
    return {
      ok: false,
      message: "기본 휴게시간은 0분 이상 480분 이하의 정수로 입력해 주세요.",
    };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("update_staff_pay_profile", {
    p_actor_auth_user_id: ownerCheck.authUserId,
    p_target_profile_id: input.targetProfileId,
    p_effective_from: input.effectiveFrom || null,
    p_pay_type: input.payType || null,
    p_hourly_wage:
      input.payType === "HOURLY" && typeof input.hourlyWage === "number"
        ? Math.trunc(input.hourlyWage)
        : null,
    p_monthly_salary:
      input.payType === "MONTHLY" && typeof input.monthlySalary === "number"
        ? Math.trunc(input.monthlySalary)
        : null,
    p_rounding_unit:
      input.payType === "HOURLY" &&
      (input.roundingUnit === 1 || input.roundingUnit === 10)
        ? input.roundingUnit
        : null,
    p_default_break_minutes:
      input.payType === "HOURLY" && typeof input.defaultBreakMinutes === "number"
        ? input.defaultBreakMinutes
        : null,
    p_phone: phone,
    p_bank_account: bankAccount,
    p_employment_started_on: input.employmentStartedOn || null,
    p_employment_ended_on: input.employmentEndedOn || null,
    // 비움 플래그는 true 일 때만 보낸다. 평소 요청은 이전 함수 시그니처와도 그대로 맞는다.
    ...(clearPhone ? { p_clear_phone: true } : {}),
    ...(clearBankAccount ? { p_clear_bank_account: true } : {}),
    ...(clearEmploymentEndedOn ? { p_clear_employment_ended_on: true } : {}),
  });

  if (error) {
    return { ok: false, message: mapStaffRpcError(error.message) };
  }

  revalidatePath("/admin");
  revalidatePath("/payroll");
  return { ok: true };
}

export async function updateStaffNameAction(input: {
  targetProfileId: string;
  name: string;
}): Promise<SimpleAdminActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  if (!UUID_PATTERN.test(input.targetProfileId)) {
    return { ok: false, message: "올바르지 않은 직원 식별자입니다." };
  }

  const name = parseStaffName(input.name);
  if (!name.ok) {
    return name;
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("update_staff_name", {
    p_actor_auth_user_id: ownerCheck.authUserId,
    p_target_profile_id: input.targetProfileId,
    p_name: name.name,
  });

  if (error) {
    return { ok: false, message: mapStaffRpcError(error.message) };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deactivateStaffAction(input: {
  targetProfileId: string;
  employmentEndedOn: string;
}): Promise<SimpleAdminActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  if (!UUID_PATTERN.test(input.targetProfileId)) {
    return { ok: false, message: "올바르지 않은 직원 식별자입니다." };
  }
  if (input.targetProfileId === ownerCheck.profileId) {
    return {
      ok: false,
      message: "사장님 본인 계정은 비활성화(퇴사) 처리할 수 없습니다.",
    };
  }
  if (!DATE_PATTERN.test(input.employmentEndedOn)) {
    return { ok: false, message: "퇴사일(YYYY-MM-DD)을 올바르게 입력해 주세요." };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("deactivate_staff", {
    p_actor_auth_user_id: ownerCheck.authUserId,
    p_target_profile_id: input.targetProfileId,
    p_employment_ended_on: input.employmentEndedOn,
  });

  if (error) {
    return { ok: false, message: mapStaffRpcError(error.message) };
  }

  revalidatePath("/admin");
  revalidatePath("/shifts");
  return { ok: true };
}

export async function updateStoreSettingsAction(input: {
  latitude: number;
  longitude: number;
  allowedRadiusM: number;
}): Promise<SimpleAdminActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  const lat = Number(input.latitude);
  const lng = Number(input.longitude);
  const radius = Number(input.allowedRadiusM);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { ok: false, message: "유효한 위도(-90 ~ 90)를 입력해 주세요." };
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { ok: false, message: "유효한 경도(-180 ~ 180)를 입력해 주세요." };
  }
  if (!Number.isInteger(radius) || radius < 30 || radius > 50) {
    return {
      ok: false,
      message: "GPS 허용 반경은 30m ~ 50m 사이의 정수로 설정해 주세요.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("stores")
    .update({
      latitude: lat,
      longitude: lng,
      allowed_radius_m: radius,
    })
    .eq("id", ownerCheck.storeId);

  if (error) {
    return {
      ok: false,
      message: "매장 GPS 설정을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  revalidatePath("/admin");
  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/operations/close");

  return { ok: true };
}

/**
 * 매장 기본 근무 시간(평일·주말)을 저장한다. 근무 일정 등록 화면이 슬라이더에 미리 놓는 값이다.
 * 값은 영업일 00:00 KST 부터 센 분이며, DB CHECK 와 같은 규칙(30분 단위, 06:00~익일 06:00,
 * 출근 < 퇴근)을 먼저 확인한다. (GitHub Issue #80)
 */
export async function updateDefaultShiftHoursAction(input: {
  weekday: MinuteRange;
  weekend: MinuteRange;
}): Promise<SimpleAdminActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  const weekday = {
    startMin: Number(input.weekday?.startMin),
    endMin: Number(input.weekday?.endMin),
  };
  const weekend = {
    startMin: Number(input.weekend?.startMin),
    endMin: Number(input.weekend?.endMin),
  };
  if (!isValidDefaultRange(weekday) || !isValidDefaultRange(weekend)) {
    return {
      ok: false,
      message:
        "기본 근무 시간은 30분 단위로, 06:00부터 익일 06:00 사이에서 퇴근이 출근보다 늦게 정해 주세요.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("stores")
    .update({
      weekday_shift_start_min: weekday.startMin,
      weekday_shift_end_min: weekday.endMin,
      weekend_shift_start_min: weekend.startMin,
      weekend_shift_end_min: weekend.endMin,
    })
    .eq("id", ownerCheck.storeId);

  if (error) {
    return {
      ok: false,
      message: "기본 근무 시간을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  revalidatePath("/admin");
  revalidatePath("/shifts");

  return { ok: true };
}
