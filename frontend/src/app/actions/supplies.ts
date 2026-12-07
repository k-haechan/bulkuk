"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getAuthSessionState } from "@/lib/auth/session";
import {
  buildUrgentSupplyPayload,
  notifyDiscord,
} from "@/lib/discord/notify";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type SupplyUrgency = "NORMAL" | "URGENT";

export type SupplyActionResult =
  | { ok: true; id?: string }
  | { ok: false; message: string };

export async function createSupplyRequestAction(input: {
  itemName: string;
  quantityNote?: string | null;
  urgency: SupplyUrgency;
}): Promise<SupplyActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return {
      ok: false,
      message: "재직 중인 로그인 계정으로만 필요 물품을 등록할 수 있습니다.",
    };
  }

  const itemName = input.itemName.trim();
  if (itemName.length < 1 || itemName.length > 60) {
    return { ok: false, message: "물품명은 1~60자로 입력해 주세요." };
  }

  const quantityNote = input.quantityNote?.trim() || null;
  if (quantityNote && quantityNote.length > 80) {
    return { ok: false, message: "수량·규격 메모는 80자 이하로 입력해 주세요." };
  }

  const urgency: SupplyUrgency =
    input.urgency === "URGENT" ? "URGENT" : "NORMAL";

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("supply_requests")
    .insert({
      store_id: session.profile.storeId,
      item_name: itemName,
      quantity_note: quantityNote,
      urgency,
      status: "NEEDED",
      requested_by: session.profile.id,
    })
    .select("id")
    .single<{ id: string }>();

  if (error || !data) {
    return {
      ok: false,
      message: "필요 물품을 등록하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  // Only URGENT supply requests trigger #오픈-마감 Discord notification (per M1 PRD)
  if (urgency === "URGENT") {
    after(() =>
      notifyDiscord(
        "OPERATIONS",
        buildUrgentSupplyPayload({
          itemName,
          quantityNote,
          requesterName: session.profile.name,
          requesterRole: session.profile.role,
        }),
      ),
    );
  }

  revalidatePath("/");
  revalidatePath("/store");
  revalidatePath("/store/supplies");
  revalidatePath("/operations");
  revalidatePath("/operations/close");

  return { ok: true, id: data.id };
}
