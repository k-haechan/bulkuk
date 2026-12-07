import type { Metadata } from "next";
import type { InquiryCategory, InquiryStatus } from "@/app/actions/support";
import {
  SupportClient,
  type SupportInquiryListItem,
} from "@/components/support/SupportClient";
import { requireActiveSession } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "개발자 문의",
};

interface SupportPageProps {
  searchParams: Promise<{ tab?: string }>;
}

interface InquiryRow {
  id: string;
  category: InquiryCategory;
  title: string;
  status: InquiryStatus;
  reporter_id: string;
  screenshot_path: string | null;
  created_at: string;
}

export default async function SupportPage({ searchParams }: SupportPageProps) {
  const session = await requireActiveSession();
  const { profile } = session;
  const params = await searchParams;
  const initialTab: "new" | "list" = params.tab === "list" ? "list" : "new";

  const supabase = await createSupabaseServerClient();
  const [profilesRes, inquiriesRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, name")
      .eq("store_id", profile.storeId),
    supabase
      .from("support_inquiries")
      .select("id, category, title, status, reporter_id, screenshot_path, created_at")
      .eq("store_id", profile.storeId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const nameMap = new Map<string, string>();
  for (const p of (profilesRes.data ?? []) as { id: string; name: string }[]) {
    nameMap.set(p.id, p.name);
  }

  const inquiries: SupportInquiryListItem[] = (
    (inquiriesRes.data ?? []) as InquiryRow[]
  ).map((row) => ({
    id: row.id,
    category: row.category,
    title: row.title,
    status: row.status,
    reporterName: nameMap.get(row.reporter_id) ?? "직원",
    createdAt: row.created_at,
    hasScreenshot: Boolean(row.screenshot_path),
  }));

  return (
    <SupportClient
      storeName={session.storeName}
      storeId={profile.storeId}
      profileId={profile.id}
      isOwner={profile.role === "OWNER"}
      initialTab={initialTab}
      inquiries={inquiries}
    />
  );
}
