import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type {
  InquiryCategory,
  InquiryStatus,
  SanitizedDeviceContext,
} from "@/app/actions/support";
import { SupportDetailClient } from "@/components/support/SupportDetailClient";
import { requireActiveSession } from "@/lib/auth/session";
import { createSignedUrlsMap } from "@/lib/storage/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "개발자 문의 상세",
};

interface SupportDetailPageProps {
  params: Promise<{ id: string }>;
}

interface InquiryDetailRow {
  id: string;
  category: InquiryCategory;
  title: string;
  description: string;
  status: InquiryStatus;
  reporter_id: string;
  screenshot_path: string | null;
  device_context: Partial<SanitizedDeviceContext> | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
}

export default async function SupportDetailPage({
  params,
}: SupportDetailPageProps) {
  const session = await requireActiveSession();
  const { id } = await params;
  const supabase = await createSupabaseServerClient();

  const { data } = await supabase
    .from("support_inquiries")
    .select(
      "id, category, title, description, status, reporter_id, screenshot_path, device_context, resolution_note, resolved_at, created_at",
    )
    .eq("id", id)
    .eq("store_id", session.profile.storeId)
    .maybeSingle<InquiryDetailRow>();

  // RLS already blocks unauthorized non-owner reads; redirect cleanly back to /support
  if (!data) {
    redirect("/support?tab=list");
  }

  const [{ data: reporter }, signedMap] = await Promise.all([
    supabase
      .from("profiles")
      .select("name")
      .eq("id", data.reporter_id)
      .maybeSingle<{ name: string }>(),
    createSignedUrlsMap("inquiry-screenshots", [data.screenshot_path]),
  ]);

  return (
    <SupportDetailClient
      isOwner={session.profile.role === "OWNER"}
      inquiry={{
        id: data.id,
        category: data.category,
        title: data.title,
        description: data.description,
        status: data.status,
        reporterName: reporter?.name ?? "직원",
        createdAt: data.created_at,
        resolvedAt: data.resolved_at,
        resolutionNote: data.resolution_note,
        screenshotUrl: data.screenshot_path
          ? (signedMap.get(data.screenshot_path) ?? null)
          : null,
        deviceContext: data.device_context ?? {},
      }}
    />
  );
}
