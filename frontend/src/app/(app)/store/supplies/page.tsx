import type { Metadata } from "next";
import type { SupplyUrgency } from "@/app/actions/supplies";
import {
  SuppliesClient,
  type SupplyItemData,
} from "@/components/store/SuppliesClient";
import { requireActiveSession } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "매장 필요 물품",
};

interface SupplyRow {
  id: string;
  item_name: string;
  quantity_note: string | null;
  urgency: SupplyUrgency;
  status: "NEEDED" | "PURCHASED";
  requested_by: string;
  purchased_by: string | null;
  purchased_at: string | null;
  created_at: string;
}

function getThirtyDaysAgoIso(): string {
  return new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
}

export default async function StoreSuppliesPage() {
  const session = await requireActiveSession();
  const { profile } = session;
  const supabase = await createSupabaseServerClient();

  const thirtyDaysAgoIso = getThirtyDaysAgoIso();

  const [profilesRes, neededRes, purchasedRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, name")
      .eq("store_id", profile.storeId),
    supabase
      .from("supply_requests")
      .select(
        "id, item_name, quantity_note, urgency, status, requested_by, purchased_by, purchased_at, created_at",
      )
      .eq("store_id", profile.storeId)
      .eq("status", "NEEDED")
      .order("urgency", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("supply_requests")
      .select(
        "id, item_name, quantity_note, urgency, status, requested_by, purchased_by, purchased_at, created_at",
      )
      .eq("store_id", profile.storeId)
      .eq("status", "PURCHASED")
      .gte("purchased_at", thirtyDaysAgoIso)
      .order("purchased_at", { ascending: false })
      .limit(30),
  ]);

  const nameMap = new Map<string, string>();
  for (const row of (profilesRes.data ?? []) as { id: string; name: string }[]) {
    nameMap.set(row.id, row.name);
  }

  function mapRow(r: SupplyRow): SupplyItemData {
    return {
      id: r.id,
      itemName: r.item_name,
      quantityNote: r.quantity_note,
      urgency: r.urgency,
      status: r.status,
      requestedById: r.requested_by,
      requestedByName: nameMap.get(r.requested_by) ?? "직원",
      createdAt: r.created_at,
      purchasedByName: r.purchased_by
        ? (nameMap.get(r.purchased_by) ?? "관리자")
        : null,
      purchasedAt: r.purchased_at,
    };
  }

  const neededItems = ((neededRes.data ?? []) as SupplyRow[])
    .map(mapRow)
    .sort((a, b) => {
      if (a.urgency === "URGENT" && b.urgency !== "URGENT") return -1;
      if (a.urgency !== "URGENT" && b.urgency === "URGENT") return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });

  const purchasedItems = ((purchasedRes.data ?? []) as SupplyRow[]).map(mapRow);

  return (
    <SuppliesClient
      storeName={session.storeName}
      actorProfileId={profile.id}
      actorRole={profile.role}
      neededItems={neededItems}
      purchasedItems={purchasedItems}
    />
  );
}
