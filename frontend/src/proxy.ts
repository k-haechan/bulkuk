import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import {
  createForwardedSessionHeaders,
  FORWARDED_SESSION_HEADER,
  FORWARDED_SESSION_SIG_HEADER,
  resolveSessionForwardSecret,
  stripForwardedSessionHeaders,
} from "@/lib/auth/forwarded-session";
import { isAuthPath, resolveRouteRedirect } from "@/lib/auth/guards";
import type { AuthRouteState, AuthSessionState, UserRole } from "@/types/auth";

interface ProxyProfileRow {
  id?: string;
  store_id?: string;
  auth_user_id?: string | null;
  name?: string;
  role: UserRole;
  is_active: boolean;
  stores?: { name: string } | { name: string }[] | null;
}

interface CookieToApply {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
}

interface AuthIdentity {
  id: string;
  email: string | null;
}

function extractStoreName(
  stores: { name: string } | { name: string }[] | null | undefined,
): string {
  if (!stores) return "송리단길 벌컥";
  if (Array.isArray(stores)) {
    return stores[0]?.name ?? "송리단길 벌컥";
  }
  return stores.name ?? "송리단길 벌컥";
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

async function resolveAuthIdentity(
  supabase: ReturnType<typeof createServerClient>,
): Promise<AuthIdentity | null> {
  const authClient = supabase.auth as unknown as {
    getClaims?: () => Promise<{
      data?: { claims?: { sub?: unknown; email?: unknown } } | null;
      error?: unknown;
    }>;
    getUser: () => Promise<{
      data?: { user?: { id: string; email?: string | null } | null } | null;
      error?: unknown;
    }>;
  };

  // Prefer local ES256 JWKS verification via getClaims() (~1ms, zero remote Auth round-trip)
  // while keeping refresh token cookie rotation intact. Fall back to getUser() on error or legacy mocks.
  if (typeof authClient.getClaims === "function") {
    const { data, error } = await authClient.getClaims();
    if (!error) {
      const sub = data?.claims?.sub;
      if (typeof sub === "string" && sub.length > 0) {
        return {
          id: sub,
          email:
            typeof data?.claims?.email === "string" ? data.claims.email : null,
        };
      }
      return null;
    }
  }

  const { data } = await authClient.getUser();
  const user = data?.user;
  if (!user?.id) {
    return null;
  }
  return {
    id: user.id,
    email: user.email ?? null,
  };
}

async function resolveProxySession(
  authUser: AuthIdentity | null,
  supabaseUrl: string,
  serviceRoleKey: string | undefined,
): Promise<{
  routeState: AuthRouteState;
  forwardedState: AuthSessionState | null;
} | null> {
  if (!authUser) {
    return {
      routeState: { status: "unauthenticated" },
      forwardedState: { status: "unauthenticated" },
    };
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
    .select("id, store_id, auth_user_id, name, role, is_active, stores(name)")
    .eq("auth_user_id", authUser.id)
    .maybeSingle<ProxyProfileRow>();

  if (error) {
    return null;
  }

  if (!data) {
    return {
      routeState: { status: "unlinked" },
      forwardedState: {
        status: "unlinked",
        authUserId: authUser.id,
        email: authUser.email,
      },
    };
  }

  const hasFullProfile =
    typeof data.id === "string" &&
    typeof data.store_id === "string" &&
    typeof data.name === "string";

  if (!data.is_active) {
    return {
      routeState: { status: "inactive" },
      forwardedState: hasFullProfile
        ? {
            status: "inactive",
            authUserId: authUser.id,
            profile: {
              id: data.id!,
              storeId: data.store_id!,
              authUserId: data.auth_user_id ?? authUser.id,
              name: data.name!,
              role: data.role,
              isActive: false,
            },
          }
        : null,
    };
  }

  return {
    routeState: { status: "active", role: data.role },
    forwardedState: hasFullProfile
      ? {
          status: "active",
          authUserId: authUser.id,
          profile: {
            id: data.id!,
            storeId: data.store_id!,
            authUserId: data.auth_user_id ?? authUser.id,
            name: data.name!,
            role: data.role,
            isActive: true,
          },
          storeName: extractStoreName(data.stores),
        }
      : null,
  };
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  // Always strip client-supplied internal session headers first to prevent spoofing.
  const requestHeaders = new Headers(request.headers);
  stripForwardedSessionHeaders(requestHeaders);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const cookiesToApply = new Map<string, CookieToApply>();
  const headersToApply = new Map<string, string>();

  const buildNextResponse = (): NextResponse => {
    const cookieHeader = request.cookies
      .getAll()
      .map(({ name, value }) => `${name}=${value}`)
      .join("; ");
    if (cookieHeader) {
      requestHeaders.set("cookie", cookieHeader);
    }
    const nextRes = NextResponse.next({
      request: { headers: requestHeaders },
    });
    applyCookiesAndHeaders(nextRes, cookiesToApply, headersToApply);
    return nextRes;
  };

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
      },
    },
  });

  const authUser = await resolveAuthIdentity(supabase);

  // `/api/*` Route Handlers는 세션 쿠키 갱신만 수행하고 페이지 리다이렉트·세션 포워딩을 적용하지 않는다.
  // 인증·권한은 각 Route Handler가 JSON 401/403 또는 전용 토큰(X-Bot-Query-Token 등)으로 직접 검증한다.
  if (isApiPath(request.nextUrl.pathname)) {
    return buildNextResponse();
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const resolved = await resolveProxySession(
    authUser,
    supabaseUrl,
    serviceRoleKey,
  );

  if (!resolved) {
    return buildNextResponse();
  }

  // 연결된 계정이 `/auth` 화면에서 보낸 서버 액션은 홈으로 돌려보내지 않는다. 돌려보내면 액션이 실행되지
  // 않아 `AUTH_USER_ALREADY_LINKED` 같은 결과 대신 네트워크 오류 문구가 뜬다. (#92 G-07)
  const isActiveAuthPageAction =
    request.method === "POST" &&
    request.headers.has("next-action") &&
    resolved.routeState.status === "active" &&
    isAuthPath(request.nextUrl.pathname);

  const redirectTarget = isActiveAuthPageAction
    ? null
    : resolveRouteRedirect(
        request.nextUrl.pathname,
        resolved.routeState,
        request.nextUrl.search,
      );

  if (redirectTarget) {
    const redirectUrl = new URL(redirectTarget, request.url);
    const redirectResponse = NextResponse.redirect(redirectUrl);
    applyCookiesAndHeaders(redirectResponse, cookiesToApply, headersToApply);
    return redirectResponse;
  }

  const isReadNavigation =
    (request.method === "GET" || request.method === "HEAD") &&
    !request.headers.has("next-action");

  if (isReadNavigation && resolved.forwardedState) {
    // 서명 키는 전용 시크릿만 쓴다. 없으면 헤더를 붙이지 않고 페이지가 세션을 직접 확인한다.
    const signed = await createForwardedSessionHeaders(
      resolved.forwardedState,
      resolveSessionForwardSecret(),
    );
    if (signed) {
      requestHeaders.set(FORWARDED_SESSION_HEADER, signed.payload);
      requestHeaders.set(FORWARDED_SESSION_SIG_HEADER, signed.signature);
    }
  }

  return buildNextResponse();
}

// 이미지 확장자 제외는 루트 바로 아래 파일(`/apple-touch-icon.png` 등 브라우저가 직접 찾는 정적 파일)로 한정한다.
// 깊이 제한이 없으면 `/store/recipes/<id>.png`처럼 확장자로 끝나는 앱 경로가 프록시(세션 갱신·리다이렉트·
// 위조 세션 헤더 제거)를 건너뛴다. 하위 폴더의 정적 자산은 `brand/`·`icons/`·`images/` 접두사로 제외한다.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|api/cron|brand/|icons/|images/|manifest\\.json|favicon\\.ico|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
