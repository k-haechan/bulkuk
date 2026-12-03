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

export function sanitizeNextPath(next: string | null | undefined): string {
  if (!next) {
    return "/";
  }
  const trimmed = next.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  if (trimmed.startsWith("/auth")) {
    return "/";
  }
  return trimmed;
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
): string | null {
  if (isAuthCallbackPath(pathname)) {
    return null;
  }

  if (state.status === "unauthenticated") {
    if (isAuthPath(pathname)) {
      return null;
    }
    return "/auth";
  }

  if (state.status === "unlinked") {
    if (isAuthPath(pathname)) {
      return null;
    }
    return "/auth?step=invite";
  }

  if (state.status === "inactive") {
    if (isInactivePath(pathname)) {
      return null;
    }
    return "/auth/inactive";
  }

  // state.status === "active"
  if (isAuthPath(pathname) || isInactivePath(pathname)) {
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
