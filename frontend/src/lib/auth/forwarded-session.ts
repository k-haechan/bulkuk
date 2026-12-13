import type { AuthSessionState, UserRole } from "@/types/auth";

export const FORWARDED_SESSION_HEADER = "x-bulkuk-session";
export const FORWARDED_SESSION_SIG_HEADER = "x-bulkuk-session-sig";

const SIGNATURE_DOMAIN = "bulkuk-forwarded-session-v1:";
export const FORWARDED_SESSION_TTL_MS = 10_000;
const MAX_FUTURE_SKEW_MS = 2_000;

export const SESSION_FORWARD_SECRET_MIN_LENGTH = 32;

/**
 * 세션 포워딩 서명 키(`SESSION_FORWARD_SECRET`)를 읽는다. 이 키는 서명에만 쓴다.
 *
 * 쓸 수 없는 값이면 `undefined` 를 돌려주고, 그러면 프록시는 헤더를 붙이지 않고 페이지는
 * 붙어 온 헤더를 믿지 않는다. 페이지가 세션을 직접 확인하므로 느려질 뿐 동작은 같다.
 * `SUPABASE_SERVICE_ROLE_KEY` 로 대신 서명하지 않는다.
 *
 * 쓸 수 없는 값: 미설정·공백, 32자 미만, `SUPABASE_SERVICE_ROLE_KEY` 와 같은 값.
 *
 * 인자 없이 부르면 다른 서버 시크릿과 같은 방식(`process.env.이름`)으로 읽는다.
 * `env` 인자는 테스트에서 값을 넣어 볼 때만 쓴다.
 */
export function resolveSessionForwardSecret(env?: {
  SESSION_FORWARD_SECRET?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}): string | undefined {
  const rawSecret = env
    ? env.SESSION_FORWARD_SECRET
    : process.env.SESSION_FORWARD_SECRET;
  const rawServiceRoleKey = env
    ? env.SUPABASE_SERVICE_ROLE_KEY
    : process.env.SUPABASE_SERVICE_ROLE_KEY;

  const secret = rawSecret?.trim();
  if (!secret || secret.length < SESSION_FORWARD_SECRET_MIN_LENGTH) {
    return undefined;
  }
  if (secret === rawServiceRoleKey?.trim()) {
    return undefined;
  }
  return secret;
}

interface ForwardedSessionEnvelope {
  v: 1;
  issuedAt: number;
  state: AuthSessionState;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

async function signPayloadBase64Url(
  encodedPayload: string,
  secret: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${SIGNATURE_DOMAIN}${encodedPayload}`),
  );
  return bytesToBase64Url(new Uint8Array(sigBuffer));
}

function isValidRole(value: unknown): value is UserRole {
  return value === "OWNER" || value === "MANAGER" || value === "CREW";
}

function isValidSessionState(value: unknown): value is AuthSessionState {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  if (s.status === "unauthenticated") return true;
  if (s.status === "unlinked") {
    return (
      typeof s.authUserId === "string" &&
      (s.email === null || typeof s.email === "string")
    );
  }
  if (s.status === "inactive" || s.status === "active") {
    const p = s.profile as Record<string, unknown> | undefined;
    const validProfile =
      Boolean(p) &&
      typeof p?.id === "string" &&
      typeof p?.storeId === "string" &&
      (p?.authUserId === null || typeof p?.authUserId === "string") &&
      typeof p?.name === "string" &&
      isValidRole(p?.role) &&
      typeof p?.isActive === "boolean";
    if (!validProfile || typeof s.authUserId !== "string") return false;
    if (s.status === "active") {
      return typeof s.storeName === "string" && p?.isActive === true;
    }
    return p?.isActive === false;
  }
  return false;
}

export function stripForwardedSessionHeaders(headers: Headers): void {
  headers.delete(FORWARDED_SESSION_HEADER);
  headers.delete(FORWARDED_SESSION_SIG_HEADER);
}

export async function createForwardedSessionHeaders(
  state: AuthSessionState,
  secret: string | undefined,
  nowMs: number = Date.now(),
): Promise<{ payload: string; signature: string } | null> {
  if (!secret || state.status === "error") {
    return null;
  }
  const envelope: ForwardedSessionEnvelope = {
    v: 1,
    issuedAt: nowMs,
    state,
  };
  const payload = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify(envelope)),
  );
  const signature = await signPayloadBase64Url(payload, secret);
  return { payload, signature };
}

export async function readVerifiedForwardedSession(
  headers: Pick<Headers, "get">,
  secret: string | undefined,
  nowMs: number = Date.now(),
): Promise<AuthSessionState | null> {
  if (!secret) return null;
  const payload = headers.get(FORWARDED_SESSION_HEADER);
  const signature = headers.get(FORWARDED_SESSION_SIG_HEADER);
  if (!payload || !signature) return null;

  const expectedSig = await signPayloadBase64Url(payload, secret);
  const actualBytes = base64UrlToBytes(signature);
  const expectedBytes = base64UrlToBytes(expectedSig);
  if (!actualBytes || !expectedBytes) return null;
  if (!timingSafeEqualBytes(actualBytes, expectedBytes)) return null;

  const decodedBytes = base64UrlToBytes(payload);
  if (!decodedBytes) return null;

  try {
    const parsed = JSON.parse(
      new TextDecoder().decode(decodedBytes),
    ) as Partial<ForwardedSessionEnvelope>;
    if (parsed.v !== 1 || typeof parsed.issuedAt !== "number") {
      return null;
    }
    if (
      nowMs - parsed.issuedAt > FORWARDED_SESSION_TTL_MS ||
      parsed.issuedAt - nowMs > MAX_FUTURE_SKEW_MS
    ) {
      return null;
    }
    if (!isValidSessionState(parsed.state)) {
      return null;
    }
    return parsed.state;
  } catch {
    return null;
  }
}
