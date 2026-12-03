import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { resolveRouteRedirect } from "@/lib/auth/guards";
import type { AuthRouteState, UserRole } from "@/types/auth";

interface ProxyProfileRow {
  role: UserRole;
  is_active: boolean;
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
  const cookiesToApply: Array<{
    name: string;
    value: string;
    options?: Parameters<NextResponse["cookies"]["set"]>[2];
  }> = [];

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        cookiesToApply.length = 0;
        for (const cookie of cookiesToSet) {
          cookiesToApply.push(cookie);
          response.cookies.set(cookie.name, cookie.value, cookie.options);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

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
  );

  if (redirectTarget) {
    const redirectUrl = new URL(redirectTarget, request.url);
    const redirectResponse = NextResponse.redirect(redirectUrl);
    for (const cookie of cookiesToApply) {
      redirectResponse.cookies.set(cookie.name, cookie.value, cookie.options);
    }
    return redirectResponse;
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|api/cron|brand/|icons/|images/|manifest\\.json|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
