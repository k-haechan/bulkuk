import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request): Promise<NextResponse> {
  const expectedSecret = process.env.CRON_SECRET;

  if (!expectedSecret) {
    return NextResponse.json(
      { ok: false, code: "CRON_SECRET_NOT_CONFIGURED" },
      { status: 500 },
    );
  }

  const providedSecret = request.headers.get("x-cron-secret");

  if (!verifyCronSecret(providedSecret, expectedSecret)) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }

  try {
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase.from("stores").select("id").limit(1);

    if (error) {
      return NextResponse.json(
        { ok: false, code: "KEEP_ALIVE_QUERY_FAILED" },
        { status: 500 },
      );
    }

    return NextResponse.json({ ok: true, mode: "keep_alive" }, { status: 200 });
  } catch {
    return NextResponse.json(
      { ok: false, code: "KEEP_ALIVE_ERROR" },
      { status: 500 },
    );
  }
}
