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

interface AffectedSupplyRow {
  id: string;
}

/**
 * PostgREST reports a write that matched no row (wrong id, a status filter, or
 * RLS narrowing the rows) as success with an empty result, so every mutation
 * chains `.select("id")` and treats "no row came back" as a failure
 * (GitHub Issue #33 · M-3).
 */
function affectedNoRows(data: AffectedSupplyRow[] | null): boolean {
  return !data || data.length === 0;
}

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
  const { data, error } = await supabase
    .from("supply_requests")
    .update({
      status: "PURCHASED",
      purchased_by: session.profile.id,
      purchased_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", session.profile.storeId)
    // 이미 구매 완료된 행은 건드리지 않는다. 두 사람이 거의 동시에 눌러도 처음 구매자·시각이 남는다.
    .eq("status", "NEEDED")
    .select("id");

  if (error) {
    return {
      ok: false,
      message: "구매 완료 처리에 실패했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }
  if (affectedNoRows(data)) {
    revalidateSupplyRoutes();
    return {
      ok: false,
      message:
        "구매 완료 처리할 물품을 찾지 못했습니다. 이미 다른 사람이 구매 완료했거나 삭제된 항목일 수 있어요.",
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
  const { data, error } = await supabase
    .from("supply_requests")
    .update({
      status: "NEEDED",
      purchased_by: null,
      purchased_at: null,
    })
    .eq("id", id)
    .eq("store_id", session.profile.storeId)
    // 이미 다시 필요로 돌아간 행은 건드리지 않는다.
    .eq("status", "PURCHASED")
    .select("id");

  if (error) {
    return {
      ok: false,
      message: "상태 변경에 실패했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }
  if (affectedNoRows(data)) {
    revalidateSupplyRoutes();
    return {
      ok: false,
      message:
        "되돌릴 물품을 찾지 못했습니다. 이미 다시 필요로 돌아갔거나 삭제된 항목일 수 있어요.",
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
  let query = supabase
    .from("supply_requests")
    .update({
      item_name: itemName,
      quantity_note: quantityNote,
      urgency: input.urgency === "URGENT" ? "URGENT" : "NORMAL",
    })
    .eq("id", input.id)
    .eq("store_id", session.profile.storeId);

  // PRD M1-F10: MANAGER·CREW may edit NEEDED requests only; the OWNER may edit
  // every request. RLS (`supply_requests_update_admin`) has no status condition
  // for MANAGER, so the completed-request rule is enforced here. Whose request
  // it is stays with RLS (MANAGER any NEEDED request, CREW their own).
  if (session.profile.role !== "OWNER") {
    query = query.eq("status", "NEEDED");
  }

  const { data, error } = await query.select("id");

  if (error) {
    return {
      ok: false,
      message: "물품 정보를 수정하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }
  if (affectedNoRows(data)) {
    revalidateSupplyRoutes();
    return {
      ok: false,
      message:
        "물품 정보를 수정하지 못했습니다. 이미 구매 완료됐거나 삭제된 항목이거나, 수정 권한이 없는 항목입니다.",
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
  const { data, error } = await supabase
    .from("supply_requests")
    .delete()
    .eq("id", id)
    .eq("store_id", session.profile.storeId)
    .select("id");

  if (error) {
    return {
      ok: false,
      message: "물품을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }
  if (affectedNoRows(data)) {
    revalidateSupplyRoutes();
    return {
      ok: false,
      message:
        "물품을 삭제하지 못했습니다. 이미 삭제됐거나 삭제 권한이 없는 항목입니다.",
    };
  }

  revalidateSupplyRoutes();
  return { ok: true };
}
