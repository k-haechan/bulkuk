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

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireActiveOwnerAuthUserId(): Promise<
  { ok: true; authUserId: string } | { ok: false; message: string }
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

  return { ok: true, authUserId: user.id };
}

export async function createStaffProfileAction(
  input: CreateStaffFormInput,
): Promise<StaffActionResult> {
  const ownerCheck = await requireActiveOwnerAuthUserId();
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
  const ownerCheck = await requireActiveOwnerAuthUserId();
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
