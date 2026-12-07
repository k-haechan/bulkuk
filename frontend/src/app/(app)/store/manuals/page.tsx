import type { Metadata } from "next";
import type { ManualPhase } from "@/app/actions/manuals";
import {
  ManualsClient,
  type ManualItemData,
} from "@/components/store/ManualsClient";
import { requireActiveSession } from "@/lib/auth/session";
import { createSignedUrlsMap } from "@/lib/storage/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "오픈·마감 매뉴얼",
};

interface ManualsPageProps {
  searchParams: Promise<{ tab?: string }>;
}

interface ManualRow {
  id: string;
  phase: ManualPhase;
  title: string;
  description: string | null;
  is_required: boolean;
  display_order: number;
  image_path: string | null;
}

export default async function StoreManualsPage({
  searchParams,
}: ManualsPageProps) {
  const session = await requireActiveSession();
  const { profile } = session;
  const params = await searchParams;
  const initialPhase: ManualPhase =
    params.tab?.toUpperCase() === "CLOSE" ? "CLOSE" : "OPEN";

  const supabase = await createSupabaseServerClient();
  const [manualsRes, suppliesCountRes] = await Promise.all([
    supabase
      .from("operation_manuals")
      .select("id, phase, title, description, is_required, display_order, image_path")
      .eq("store_id", profile.storeId)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("supply_requests")
      .select("id", { count: "exact", head: true })
      .eq("store_id", profile.storeId)
      .eq("status", "NEEDED"),
  ]);

  const rows = (manualsRes.data ?? []) as ManualRow[];
  const signedMap = await createSignedUrlsMap(
    "manual-images",
    rows.map((r) => r.image_path),
  );

  const manuals: ManualItemData[] = rows.map((m) => ({
    id: m.id,
    phase: m.phase,
    title: m.title,
    description: m.description,
    isRequired: m.is_required,
    displayOrder: m.display_order,
    imagePath: m.image_path,
    imageUrl: m.image_path ? (signedMap.get(m.image_path) ?? null) : null,
  }));

  return (
    <ManualsClient
      storeName={session.storeName}
      storeId={profile.storeId}
      isOwner={profile.role === "OWNER"}
      pendingSuppliesCount={suppliesCountRes.count ?? 0}
      initialPhase={initialPhase}
      manuals={manuals}
    />
  );
}
