import { ROLE_LABELS } from "@/lib/auth/guards";
import type { UserRole } from "@/types/auth";

export const INVITE_CODE_PATTERN = /^[A-Z0-9]{6}$/;

export type InviteErrorCode =
  | "UNAUTHENTICATED"
  | "INVALID_FORMAT"
  | "NOT_FOUND"
  | "EXPIRED"
  | "ALREADY_USED"
  | "INACTIVE_PROFILE"
  | "PROFILE_ALREADY_LINKED"
  | "AUTH_USER_ALREADY_LINKED"
  | "UNKNOWN_ERROR";

export interface InviteLookupRecord {
  code: string;
  expiresAt: string;
  usedAt: string | null;
  storeName: string;
  profile: {
    name: string;
    role: UserRole;
    isActive: boolean;
    authUserId: string | null;
  } | null;
}

export interface InvitePreview {
  code: string;
  profileName: string;
  role: UserRole;
  storeName: string;
  expiresAt: string;
}

export type InviteLookupResult =
  | { ok: true; preview: InvitePreview }
  | { ok: false; code: InviteErrorCode; message: string };

export function normalizeInviteCode(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

export function isValidInviteCodeFormat(code: string): boolean {
  return INVITE_CODE_PATTERN.test(code);
}

export function classifyInviteRecord(
  record: InviteLookupRecord | null,
  now: Date = new Date(),
): InviteLookupResult {
  if (!record) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "일치하는 6자리 초대 코드를 찾지 못했습니다. 코드를 다시 확인해 주세요.",
    };
  }

  if (record.usedAt !== null) {
    return {
      ok: false,
      code: "ALREADY_USED",
      message:
        "이미 사용된 6자리 초대 코드입니다. 사장님께 새 초대 코드 재발급을 요청해 주세요.",
    };
  }

  const expiresAtMs = Date.parse(record.expiresAt);
  if (Number.isNaN(expiresAtMs) || expiresAtMs <= now.getTime()) {
    return {
      ok: false,
      code: "EXPIRED",
      message:
        "만료된 6자리 초대 코드입니다. 사장님께 새 초대 코드 재발급을 요청해 주세요.",
    };
  }

  if (!record.profile || !record.profile.isActive) {
    return {
      ok: false,
      code: "INACTIVE_PROFILE",
      message: "비활성화된 직원 프로필의 초대 코드입니다. 사장님께 문의해 주세요.",
    };
  }

  if (record.profile.authUserId !== null) {
    return {
      ok: false,
      code: "PROFILE_ALREADY_LINKED",
      message:
        "이미 다른 카카오 계정에 연결된 프로필입니다. 사장님께 확인을 요청해 주세요.",
    };
  }

  return {
    ok: true,
    preview: {
      code: normalizeInviteCode(record.code),
      profileName: record.profile.name,
      role: record.profile.role,
      storeName: record.storeName,
      expiresAt: record.expiresAt,
    },
  };
}

export function mapRedeemRpcError(errorMessage: string): {
  code: InviteErrorCode;
  message: string;
} {
  const msg = errorMessage.toUpperCase();

  if (msg.includes("UNAUTHENTICATED")) {
    return {
      code: "UNAUTHENTICATED",
      message: "카카오 로그인이 필요합니다. 다시 로그인해 주세요.",
    };
  }
  if (msg.includes("AUTH_USER_ALREADY_LINKED")) {
    return {
      code: "AUTH_USER_ALREADY_LINKED",
      message: "이미 매장 계정에 연결된 카카오 계정입니다. 중복 매핑은 차단됩니다.",
    };
  }
  if (msg.includes("INVALID_INVITE_CODE")) {
    return {
      code: "INVALID_FORMAT",
      message: "6자리 대문자 영숫자 초대 코드를 정확히 입력해 주세요.",
    };
  }
  if (msg.includes("INVALID_OR_EXPIRED_INVITE_CODE")) {
    return {
      code: "EXPIRED",
      message:
        "만료되었거나 이미 사용된 6자리 초대 코드입니다. 사장님께 재발급을 요청해 주세요.",
    };
  }
  if (msg.includes("INACTIVE_PROFILE")) {
    return {
      code: "INACTIVE_PROFILE",
      message: "비활성화된 직원 프로필입니다. 사장님께 문의해 주세요.",
    };
  }
  if (msg.includes("PROFILE_ALREADY_LINKED")) {
    return {
      code: "PROFILE_ALREADY_LINKED",
      message: "이미 다른 계정에 연결된 프로필입니다. 사장님께 문의해 주세요.",
    };
  }

  return {
    code: "UNKNOWN_ERROR",
    message: "초대 코드 연결 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.",
  };
}

export function buildKakaoInviteShareText(params: {
  storeName: string;
  staffName: string;
  role: UserRole;
  inviteCode: string;
  appUrl: string;
}): string {
  const roleLabel = ROLE_LABELS[params.role];
  const cleanUrl = params.appUrl.replace(/\/+$/, "");
  return [
    `[${params.storeName}] ${params.staffName}님(${roleLabel}) 초대 안내`,
    `• 초대 코드: ${normalizeInviteCode(params.inviteCode)}`,
    `• 앱 주소: ${cleanUrl}/auth`,
    "카카오 로그인 후 6자리 초대 코드를 입력하면 바로 시작할 수 있어요.",
  ].join("\n");
}
