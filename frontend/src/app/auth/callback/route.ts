import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_NEXT_COOKIE_NAME,
  buildAuthRedirectPath,
  buildSafeRedirectUrl,
  sanitizeNextPath,
} from "@/lib/auth/guards";
import { resolveProfileByAuthUserId } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function decodeNextCookie(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function redirectAndClearNextCookie(target: URL): NextResponse {
  const response = NextResponse.redirect(target);
  response.cookies.set(AUTH_NEXT_COOKIE_NAME, "", {
    path: "/",
    maxAge: 0,
    sameSite: "lax",
  });
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  const rawNext =
    searchParams.get("next") ??
    decodeNextCookie(request.cookies.get(AUTH_NEXT_COOKIE_NAME)?.value);
  const safeNextPath = sanitizeNextPath(rawNext, request.url);
  const safeRedirectUrl = buildSafeRedirectUrl(rawNext, request.url);

  if (oauthError || !code) {
    return redirectAndClearNextCookie(
      new URL("/auth?error=oauth_failed", request.url),
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user) {
    return redirectAndClearNextCookie(
      new URL("/auth?error=oauth_failed", request.url),
    );
  }

  const lookup = await resolveProfileByAuthUserId(data.user.id);

  if (!lookup.ok) {
    return redirectAndClearNextCookie(
      new URL("/auth?error=profile_lookup_failed", request.url),
    );
  }

  if (!lookup.data) {
    return redirectAndClearNextCookie(
      new URL(
        buildAuthRedirectPath("/auth?step=invite", safeNextPath),
        request.url,
      ),
    );
  }

  if (!lookup.data.profile.isActive) {
    return redirectAndClearNextCookie(new URL("/auth/inactive", request.url));
  }

  return redirectAndClearNextCookie(safeRedirectUrl);
}
