import { NextResponse, type NextRequest } from "next/server";
import { sanitizeNextPath } from "@/lib/auth/guards";
import { resolveProfileByAuthUserId } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  const nextPath = sanitizeNextPath(searchParams.get("next"));

  if (oauthError || !code) {
    return NextResponse.redirect(
      new URL("/auth?error=oauth_failed", request.url),
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user) {
    return NextResponse.redirect(
      new URL("/auth?error=oauth_failed", request.url),
    );
  }

  const resolved = await resolveProfileByAuthUserId(data.user.id);

  if (!resolved) {
    return NextResponse.redirect(
      new URL("/auth?step=invite", request.url),
    );
  }

  if (!resolved.profile.isActive) {
    return NextResponse.redirect(new URL("/auth/inactive", request.url));
  }

  return NextResponse.redirect(new URL(nextPath, request.url));
}
