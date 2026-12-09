"use server";

import { revalidatePath } from "next/cache";
import {
  buildInvalidInviteMessage,
  classifyInviteRecord,
  isValidInviteCodeFormat,
  mapRedeemRpcError,
  normalizeInviteCode,
  type InviteErrorCode,
  type InviteLookupRecord,
  type InviteLookupResult,
} from "@/lib/auth/invite";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { UserRole } from "@/types/auth";

interface InviteRow {
  code: string;
  expires_at: string;
  used_at: string | null;
  profile_id: string;
  store_id: string;
}

interface TargetProfileRow {
  name: string;
  role: UserRole;
  is_active: boolean;
  auth_user_id: string | null;
}

interface StoreRow {
  name: string;
}

interface ExistingUserProfileRow {
  id: string;
  is_active: boolean;
}

interface RedeemRpcResponse {
  profile_id: string;
  store_id: string;
  name: string;
  role: UserRole;
}

/**
 * redeem_invite_code 는 20261209000100 부터 틀린·만료 코드를 예외가 아니라
 * `{ ok: false }` 로 돌려준다(예외는 실패 횟수 증가까지 롤백하기 때문).
 */
interface RedeemRpcFailure {
  ok: false;
  code?: string;
  remaining_attempts?: number;
}

/** lookup_invite_code 반환값. 대상 프로필의 auth_user_id 는 내려오지 않고 연결 여부만 온다. */
interface LookupInviteRpcResponse {
  found?: boolean;
  remaining_attempts?: number;
  code?: string;
  expires_at?: string;
  store_name?: string | null;
  profile?: {
    name: string;
    role: UserRole;
    is_active: boolean;
    is_linked: boolean;
  } | null;
}

interface RpcErrorLike {
  code?: string;
  message?: string;
}

/** 아직 마이그레이션이 적용되지 않은 DB(함수 없음)인지 판별한다. */
function isMissingFunctionError(error: RpcErrorLike): boolean {
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /could not find the function/i.test(error.message ?? "")
  );
}

function isRedeemFailure(data: unknown): data is RedeemRpcFailure {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { ok?: unknown }).ok === false
  );
}

export type RedeemInviteResult =
  | {
      ok: true;
      profile: {
        profileId: string;
        storeId: string;
        name: string;
        role: UserRole;
      };
    }
  | {
      ok: false;
      code: InviteErrorCode;
      message: string;
    };

export async function previewInviteCode(
  rawCode: string,
): Promise<InviteLookupResult> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      message: "카카오 로그인이 필요합니다. 먼저 로그인해 주세요.",
    };
  }

  const normalized = normalizeInviteCode(rawCode);
  if (!isValidInviteCodeFormat(normalized)) {
    return {
      ok: false,
      code: "INVALID_FORMAT",
      message: "6자리 대문자 영숫자 초대 코드를 입력해 주세요.",
    };
  }

  const admin = createSupabaseAdminClient();

  const { data: existingProfile, error: existingError } = await admin
    .from("profiles")
    .select("id, is_active")
    .eq("auth_user_id", user.id)
    .maybeSingle<ExistingUserProfileRow>();

  if (existingError) {
    return {
      ok: false,
      code: "UNKNOWN_ERROR",
      message: "계정 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  if (existingProfile) {
    if (!existingProfile.is_active) {
      return {
        ok: false,
        code: "INACTIVE_PROFILE",
        message: "비활성화된 계정입니다. 사장님께 문의해 주세요.",
      };
    }
    return {
      ok: false,
      code: "AUTH_USER_ALREADY_LINKED",
      message: "이미 매장 계정에 연결된 카카오 계정입니다. 중복 매핑은 차단됩니다.",
    };
  }

  // 틀린 코드 조회도 계정당 실패 횟수에 포함되도록 서버 전용 RPC 로 조회한다. (#33 M-4)
  // 이 미리보기가 직원 이름·직급·매장명을 돌려주므로 코드 탐색의 실제 통로는 여기다.
  const { data: lookupData, error: lookupError } = await admin.rpc(
    "lookup_invite_code",
    { p_actor_auth_user_id: user.id, p_code: normalized },
  );

  if (lookupError && !isMissingFunctionError(lookupError)) {
    const mapped = mapRedeemRpcError(lookupError.message ?? "");
    if (mapped.code === "TOO_MANY_ATTEMPTS") {
      return { ok: false, code: mapped.code, message: mapped.message };
    }
    return {
      ok: false,
      code: "UNKNOWN_ERROR",
      message: "초대 코드를 조회하는 중 오류가 발생했습니다. 다시 시도해 주세요.",
    };
  }

  if (!lookupError) {
    const lookup = (lookupData ?? {}) as LookupInviteRpcResponse;
    if (lookup.found !== true || !lookup.code || !lookup.expires_at) {
      return {
        ok: false,
        code: "INVALID_OR_EXPIRED",
        message: buildInvalidInviteMessage(lookup.remaining_attempts),
      };
    }
    return classifyInviteRecord({
      code: lookup.code,
      expiresAt: lookup.expires_at,
      usedAt: null,
      storeName: lookup.store_name ?? "송리단길 벌컥",
      profile: lookup.profile
        ? {
            name: lookup.profile.name,
            role: lookup.profile.role,
            isActive: lookup.profile.is_active,
            // 실제 계정 ID 는 받지 않는다. 연결 여부만 표시용 값으로 옮긴다.
            authUserId: lookup.profile.is_linked ? "linked" : null,
          }
        : null,
    });
  }

  // 이하: lookup_invite_code 가 아직 없는 DB(프런트가 마이그레이션보다 먼저 배포된 동안)용
  // 이전 조회 경로. 이 경로에는 시도 제한이 없다.
  const { data: inviteRow, error: inviteError } = await admin
    .from("invite_codes")
    .select("code, expires_at, used_at, profile_id, store_id")
    .eq("code", normalized)
    .maybeSingle<InviteRow>();

  if (inviteError) {
    return {
      ok: false,
      code: "UNKNOWN_ERROR",
      message: "초대 코드를 조회하는 중 오류가 발생했습니다. 다시 시도해 주세요.",
    };
  }

  if (!inviteRow) {
    return classifyInviteRecord(null);
  }

  const [profileRes, storeRes] = await Promise.all([
    admin
      .from("profiles")
      .select("name, role, is_active, auth_user_id")
      .eq("id", inviteRow.profile_id)
      .eq("store_id", inviteRow.store_id)
      .maybeSingle<TargetProfileRow>(),
    admin
      .from("stores")
      .select("name")
      .eq("id", inviteRow.store_id)
      .maybeSingle<StoreRow>(),
  ]);

  if (profileRes.error || storeRes.error) {
    return {
      ok: false,
      code: "UNKNOWN_ERROR",
      message: "초대 대상 정보를 조회하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  const record: InviteLookupRecord = {
    code: inviteRow.code,
    expiresAt: inviteRow.expires_at,
    usedAt: inviteRow.used_at,
    storeName: storeRes.data?.name ?? "송리단길 벌컥",
    profile: profileRes.data
      ? {
          name: profileRes.data.name,
          role: profileRes.data.role,
          isActive: profileRes.data.is_active,
          authUserId: profileRes.data.auth_user_id,
        }
      : null,
  };

  return classifyInviteRecord(record);
}

export async function redeemInviteCode(
  rawCode: string,
): Promise<RedeemInviteResult> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      message: "카카오 로그인이 필요합니다. 먼저 로그인해 주세요.",
    };
  }

  const normalized = normalizeInviteCode(rawCode);
  if (!isValidInviteCodeFormat(normalized)) {
    return {
      ok: false,
      code: "INVALID_FORMAT",
      message: "6자리 대문자 영숫자 초대 코드를 정확히 입력해 주세요.",
    };
  }

  const { data, error } = await supabase.rpc("redeem_invite_code", {
    p_code: normalized,
  });

  if (error || !data) {
    const mapped = mapRedeemRpcError(error?.message ?? "");
    return {
      ok: false,
      code: mapped.code,
      message: mapped.message,
    };
  }

  if (isRedeemFailure(data)) {
    return {
      ok: false,
      code: "INVALID_OR_EXPIRED",
      message: buildInvalidInviteMessage(data.remaining_attempts),
    };
  }

  const result = data as RedeemRpcResponse;
  revalidatePath("/", "layout");

  return {
    ok: true,
    profile: {
      profileId: result.profile_id,
      storeId: result.store_id,
      name: result.name,
      role: result.role,
    },
  };
}

export type SignOutResult =
  | { ok: true }
  | { ok: false; message: string };

export async function signOutAction(): Promise<SignOutResult> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });

  if (error) {
    return {
      ok: false,
      message: "로그아웃 처리 중 오류가 발생했습니다. 다시 시도해 주세요.",
    };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}
