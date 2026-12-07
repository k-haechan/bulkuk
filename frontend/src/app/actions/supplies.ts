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

function revalidateSupplyRoutes() {
  revalidatePath("/");
  revalidatePath("/store");
  revalidatePath("/store/supplies");
  revalidatePath("/operations");
  revalidatePath("/operations/close");
}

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

  revalidateSupplyRoutes();
  return { ok: true, id: data.id };
}

export async function markSupplyPurchasedAction(
  id: string,
): Promise<SupplyActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return {
      ok: false,
      message: "사장 또는 매니저만 구매 완료 처리할 수 있습니다.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("supply_requests")
    .update({
      status: "PURCHASED",
      purchased_by: session.profile.id,
      purchased_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "구매 완료 처리에 실패했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  revalidateSupplyRoutes();
  return { ok: true, id };
}

export async function reopenSupplyRequestAction(
  id: string,
): Promise<SupplyActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return {
      ok: false,
      message: "사장 또는 매니저만 다시 필요로 되돌릴 수 있습니다.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("supply_requests")
    .update({
      status: "NEEDED",
      purchased_by: null,
      purchased_at: null,
    })
    .eq("id", id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "상태 변경에 실패했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  revalidateSupplyRoutes();
  return { ok: true, id };
}

export async function updateSupplyRequestAction(input: {
  id: string;
  itemName: string;
  quantityNote?: string | null;
  urgency: SupplyUrgency;
}): Promise<SupplyActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }

  const itemName = input.itemName.trim();
  if (itemName.length < 1 || itemName.length > 60) {
    return { ok: false, message: "물품명은 1~60자로 입력해 주세요." };
  }
  const quantityNote = input.quantityNote?.trim() || null;
  if (quantityNote && quantityNote.length > 80) {
    return { ok: false, message: "수량·규격 메모는 80자 이하로 입력해 주세요." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("supply_requests")
    .update({
      item_name: itemName,
      quantity_note: quantityNote,
      urgency: input.urgency === "URGENT" ? "URGENT" : "NORMAL",
    })
    .eq("id", input.id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "물품 정보를 수정하지 못했습니다. 권한을 확인해 주세요.",
    };
  }

  revalidateSupplyRoutes();
  return { ok: true, id: input.id };
}

export async function deleteSupplyRequestAction(
  id: string,
): Promise<SupplyActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("supply_requests")
    .delete()
    .eq("id", id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "물품을 삭제하지 못했습니다. 권한을 확인해 주세요.",
    };
  }

  revalidateSupplyRoutes();
  return { ok: true };
}
