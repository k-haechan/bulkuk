/**
 * 앱의 공개 기준 URL(`NEXT_PUBLIC_APP_URL`)을 읽습니다 (GitHub Issue #33 · M-1).
 *
 * 디스코드 알림처럼 앱 밖으로 나가는 절대 링크는 이 값으로만 만듭니다.
 * `Host` / `X-Forwarded-Host` 요청 헤더는 호출자가 조작할 수 있으므로 쓰지 않습니다.
 */

const ALLOWED_PROTOCOLS = new Set(["https:", "http:"]);

export type AppBaseUrlResult =
  | { ok: true; origin: string }
  | { ok: false; reason: "MISSING" | "INVALID" };

/** 원시 값을 검증해 origin(`https://host[:port]`)만 돌려줍니다. 경로·쿼리는 버립니다. */
export function parseAppBaseUrl(raw: string | undefined | null): AppBaseUrlResult {
  const trimmed = raw?.trim();
  if (!trimmed) return { ok: false, reason: "MISSING" };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "INVALID" };
  }

  if (!ALLOWED_PROTOCOLS.has(url.protocol) || !url.hostname) {
    return { ok: false, reason: "INVALID" };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "INVALID" };
  }

  return { ok: true, origin: url.origin };
}

/**
 * 설정된 기준 URL의 origin을 돌려줍니다. 설정이 없거나 잘못되면 null을 돌려주고
 * 서버 로그에 남깁니다. 호출부는 null일 때 절대 링크를 생략해야 하며, 저장 흐름을
 * 막아서는 안 됩니다.
 */
export function getAppBaseUrl(): string | null {
  const result = parseAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL);
  if (result.ok) return result.origin;

  console.error(
    result.reason === "MISSING"
      ? "[config] NEXT_PUBLIC_APP_URL이 설정되지 않아 절대 링크를 생략합니다."
      : "[config] NEXT_PUBLIC_APP_URL 값이 올바른 http(s) URL이 아니어서 절대 링크를 생략합니다.",
  );
  return null;
}
