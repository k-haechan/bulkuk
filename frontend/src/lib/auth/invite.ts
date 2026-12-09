import { ROLE_LABELS } from "@/lib/auth/guards";
import type { UserRole } from "@/types/auth";

export const INVITE_CODE_PATTERN = /^[A-Z0-9]{6}$/;

export const INVALID_OR_EXPIRED_INVITE_MESSAGE =
  "유효하지 않거나 만료된 6자리 코드입니다.";

export type InviteErrorCode =
  | "UNAUTHENTICATED"
  | "INVALID_FORMAT"
  | "INVALID_OR_EXPIRED"
  | "INACTIVE_PROFILE"
  | "PROFILE_ALREADY_LINKED"
  | "AUTH_USER_ALREADY_LINKED"
  | "TOO_MANY_ATTEMPTS"
  | "UNKNOWN_ERROR";

/** 초대 코드 시도 제한(계정당 15분에 5회 실패, ADR-0013)의 안내 문구용 기본 대기 시간. */
const INVITE_LOCKOUT_FALLBACK_SECONDS = 15 * 60;

/** `INVITE_ATTEMPTS_EXCEEDED:<남은 초>` 예외 메시지에서 남은 초를 읽는다. */
export function parseInviteRetryAfterSeconds(errorMessage: string): number {
  const match = /INVITE_ATTEMPTS_EXCEEDED:(\d+)/i.exec(errorMessage);
  const seconds = match ? Number(match[1]) : Number.NaN;
  return Number.isFinite(seconds) && seconds > 0
    ? seconds
    : INVITE_LOCKOUT_FALLBACK_SECONDS;
}

export function buildInviteAttemptsExceededMessage(
  retryAfterSeconds: number,
): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `초대 코드를 여러 번 잘못 입력했습니다. 약 ${minutes}분 뒤에 다시 시도해 주세요.`;
}

/** 틀린·만료 코드 안내에 남은 시도 횟수를 덧붙인다(횟수를 모르면 기본 문구만). */
export function buildInvalidInviteMessage(
  remainingAttempts: number | null | undefined,
): string {
  if (
    typeof remainingAttempts !== "number" ||
    !Number.isInteger(remainingAttempts) ||
    remainingAttempts < 0
  ) {
    return INVALID_OR_EXPIRED_INVITE_MESSAGE;
  }
  if (remainingAttempts === 0) {
    return `${INVALID_OR_EXPIRED_INVITE_MESSAGE} ${buildInviteAttemptsExceededMessage(
      INVITE_LOCKOUT_FALLBACK_SECONDS,
    )}`;
  }
  return `${INVALID_OR_EXPIRED_INVITE_MESSAGE} (남은 시도 ${remainingAttempts}회)`;
}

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
  if (!record || record.usedAt !== null) {
    return {
      ok: false,
      code: "INVALID_OR_EXPIRED",
      message: INVALID_OR_EXPIRED_INVITE_MESSAGE,
    };
  }

  const expiresAtMs = Date.parse(record.expiresAt);
  if (Number.isNaN(expiresAtMs) || expiresAtMs <= now.getTime()) {
    return {
      ok: false,
      code: "INVALID_OR_EXPIRED",
      message: INVALID_OR_EXPIRED_INVITE_MESSAGE,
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

  if (msg.includes("INVITE_ATTEMPTS_EXCEEDED")) {
    return {
      code: "TOO_MANY_ATTEMPTS",
      message: buildInviteAttemptsExceededMessage(
        parseInviteRetryAfterSeconds(errorMessage),
      ),
    };
  }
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
      code: "INVALID_OR_EXPIRED",
      message: INVALID_OR_EXPIRED_INVITE_MESSAGE,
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
