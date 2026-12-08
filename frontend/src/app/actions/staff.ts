"use server";

import { revalidatePath } from "next/cache";
import { resolveProfileByAuthUserId } from "@/lib/auth/session";
import {
  mapStaffRpcError,
  validateCreateStaffInput,
  type CreateStaffFormInput,
} from "@/lib/auth/staff";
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
}): Promise<SimpleAdminActionResult> {
  const ownerCheck = await requireActiveOwnerContext();
  if (!ownerCheck.ok) {
    return ownerCheck;
  }

  if (!UUID_PATTERN.test(input.targetProfileId)) {
    return { ok: false, message: "올바르지 않은 직원 식별자입니다." };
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
    p_phone: input.phone?.trim() ? input.phone.trim() : null,
    p_bank_account: input.bankAccount?.trim() ? input.bankAccount.trim() : null,
    p_employment_started_on: input.employmentStartedOn || null,
    p_employment_ended_on: input.employmentEndedOn || null,
  });

  if (error) {
    return { ok: false, message: mapStaffRpcError(error.message) };
  }

  revalidatePath("/admin");
  revalidatePath("/payroll");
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
