import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { resolveRouteRedirect } from "@/lib/auth/guards";
import type { AuthRouteState, UserRole } from "@/types/auth";

interface ProxyProfileRow {
  role: UserRole;
  is_active: boolean;
}

interface CookieToApply {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
}

function applyCookiesAndHeaders(
  target: NextResponse,
  cookiesToApply: Map<string, CookieToApply>,
  headersToApply: Map<string, string>,
): void {
  for (const cookie of cookiesToApply.values()) {
    target.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  for (const [key, value] of headersToApply.entries()) {
    target.headers.set(key, value);
  }
}

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

async function resolveRouteState(
  authUserId: string | null,
  supabaseUrl: string,
  serviceRoleKey: string | undefined,
): Promise<AuthRouteState | null> {
  if (!authUserId) {
    return { status: "unauthenticated" };
  }

  if (!serviceRoleKey) {
    return null;
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const { data, error } = await admin
    .from("profiles")
    .select("role, is_active")
    .eq("auth_user_id", authUserId)
    .maybeSingle<ProxyProfileRow>();

  if (error) {
    return null;
  }

  if (!data) {
    return { status: "unlinked" };
  }

  if (!data.is_active) {
    return { status: "inactive" };
  }

  return { status: "active", role: data.role };
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const cookiesToApply = new Map<string, CookieToApply>();
  const headersToApply = new Map<string, string>();

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        for (const cookie of cookiesToSet) {
          cookiesToApply.set(cookie.name, cookie);
        }
        if (headers) {
          for (const [key, value] of Object.entries(headers)) {
            headersToApply.set(key, value);
          }
        }
        response = NextResponse.next({ request });
        applyCookiesAndHeaders(response, cookiesToApply, headersToApply);
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // `/api/*` Route Handlers는 세션 쿠키 갱신만 수행하고 페이지 리다이렉트를 적용하지 않는다.
  // 인증·권한은 각 Route Handler가 JSON 401/403 또는 전용 토큰(X-Bot-Query-Token 등)으로 직접 검증한다.
  if (isApiPath(request.nextUrl.pathname)) {
    return response;
  }

  const routeState = await resolveRouteState(
    user?.id ?? null,
    supabaseUrl,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  );

  if (!routeState) {
    return response;
  }

  const redirectTarget = resolveRouteRedirect(
    request.nextUrl.pathname,
    routeState,
    request.nextUrl.search,
  );

  if (redirectTarget) {
    const redirectUrl = new URL(redirectTarget, request.url);
    const redirectResponse = NextResponse.redirect(redirectUrl);
    applyCookiesAndHeaders(redirectResponse, cookiesToApply, headersToApply);
    return redirectResponse;
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|api/cron|brand/|icons/|images/|manifest\\.json|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
