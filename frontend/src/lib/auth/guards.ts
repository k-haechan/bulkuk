import type { AuthRouteState, UserRole } from "@/types/auth";

export const ROLE_LABELS: Record<UserRole, string> = {
  OWNER: "사장",
  MANAGER: "매니저",
  CREW: "크루",
};

export function isAuthPath(pathname: string): boolean {
  return pathname === "/auth" || pathname === "/auth/";
}

export function isAuthCallbackPath(pathname: string): boolean {
  return pathname === "/auth/callback" || pathname.startsWith("/auth/callback/");
}

export function isInactivePath(pathname: string): boolean {
  return pathname === "/auth/inactive" || pathname.startsWith("/auth/inactive/");
}

const FALLBACK_ORIGIN = "https://bulkuk.local";

export function sanitizeNextPath(
  next: string | null | undefined,
  allowedOrigin?: string,
): string {
  if (!next) {
    return "/";
  }
  const trimmed = next.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return "/";
  }

  const base = allowedOrigin ?? FALLBACK_ORIGIN;
  let baseOrigin: string;
  let parsed: URL;
  try {
    baseOrigin = new URL(base).origin;
    parsed = new URL(trimmed, baseOrigin);
  } catch {
    return "/";
  }

  if (parsed.origin !== baseOrigin) {
    return "/";
  }

  // 위 검사는 원본에 했지만 돌려주는 값은 URL 이 정규화한 경로다. "/.//host"·"/%2e//host" 는
  // 정규화 뒤 "//host" 가 되고, 호출부가 다른 출처를 기준으로 풀면 그 host 로 나간다.
  if (parsed.pathname.startsWith("//")) {
    return "/";
  }

  if (parsed.pathname === "/auth" || parsed.pathname.startsWith("/auth/")) {
    return "/";
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export const AUTH_NEXT_COOKIE_NAME = "bulkuk_auth_next";

export function buildAuthRedirectPath(
  base: "/auth" | "/auth?step=invite",
  next: string | null | undefined,
): string {
  const safeNext = sanitizeNextPath(next);
  if (safeNext === "/") {
    return base;
  }
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}next=${encodeURIComponent(safeNext)}`;
}

export function buildSafeRedirectUrl(
  next: string | null | undefined,
  requestUrl: string,
): URL {
  const requestOrigin = new URL(requestUrl).origin;
  const safePath = sanitizeNextPath(next, requestOrigin);
  const candidate = new URL(safePath, requestOrigin);

  if (candidate.origin !== requestOrigin) {
    return new URL("/", requestOrigin);
  }

  return candidate;
}

export function canAccessRouteForRole(
  pathname: string,
  role: UserRole,
  options?: { isCrewOpenShiftToday?: boolean },
): boolean {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return role === "OWNER";
  }

  if (pathname === "/payroll" || pathname.startsWith("/payroll/")) {
    return role === "CREW" || role === "MANAGER";
  }

  if (
    pathname === "/operations/close" ||
    pathname.startsWith("/operations/close/")
  ) {
    return role === "OWNER" || role === "MANAGER";
  }

  if (pathname === "/operations" || pathname.startsWith("/operations/")) {
    if (role === "OWNER" || role === "MANAGER") {
      return true;
    }
    return Boolean(options?.isCrewOpenShiftToday);
  }

  return true;
}

/**
 * Resolves whether a request to `pathname` should be redirected based on auth & profile state.
 * Note: `/operations` open-shift check for CREW is enforced at the Server Component layer
 * so middleware/proxy stays fast and avoids extra shift queries on every request.
 */
export function resolveRouteRedirect(
  pathname: string,
  state: AuthRouteState,
  search: string = "",
): string | null {
  if (isAuthCallbackPath(pathname)) {
    return null;
  }

  const currentPathWithQuery = `${pathname}${search}`;

  if (state.status === "unauthenticated") {
    if (isAuthPath(pathname)) {
      return null;
    }
    return buildAuthRedirectPath("/auth", currentPathWithQuery);
  }

  if (state.status === "unlinked") {
    if (isAuthPath(pathname)) {
      return null;
    }
    return buildAuthRedirectPath("/auth?step=invite", currentPathWithQuery);
  }

  if (state.status === "inactive") {
    if (isInactivePath(pathname)) {
      return null;
    }
    return "/auth/inactive";
  }

  // state.status === "active"
  if (isAuthPath(pathname)) {
    const nextParam = new URLSearchParams(search).get("next");
    return sanitizeNextPath(nextParam);
  }

  if (isInactivePath(pathname)) {
    return "/";
  }

  if (
    state.role === "OWNER" &&
    (pathname === "/payroll" || pathname.startsWith("/payroll/"))
  ) {
    return "/admin?tab=pay";
  }

  if (
    state.role !== "OWNER" &&
    (pathname === "/admin" || pathname.startsWith("/admin/"))
  ) {
    return "/?notice=forbidden";
  }

  if (
    state.role === "CREW" &&
    (pathname === "/operations/close" ||
      pathname.startsWith("/operations/close/"))
  ) {
    return "/?notice=forbidden";
  }

  return null;
}
