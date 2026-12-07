"use server";

import { revalidatePath } from "next/cache";
import { getAuthSessionState } from "@/lib/auth/session";
import {
  isValidStoragePathForScope,
  removeStorageObjectBestEffort,
} from "@/lib/storage/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ManualPhase = "OPEN" | "CLOSE";

export type ManualActionResult =
  | { ok: true; id?: string }
  | { ok: false; message: string };

export async function createManualAction(input: {
  phase: ManualPhase;
  title: string;
  description?: string | null;
  isRequired: boolean;
  displayOrder?: number;
  imagePath?: string | null;
}): Promise<ManualActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return { ok: false, message: "사장님 계정만 매뉴얼을 등록할 수 있습니다." };
  }

  const title = input.title.trim();
  if (title.length < 1 || title.length > 80) {
    return { ok: false, message: "매뉴얼 제목은 1~80자로 입력해 주세요." };
  }

  const description = input.description?.trim() || null;
  const phase: ManualPhase = input.phase === "CLOSE" ? "CLOSE" : "OPEN";
  const displayOrder = Number.isFinite(Number(input.displayOrder))
    ? Math.trunc(Number(input.displayOrder))
    : 0;

  let cleanImagePath: string | null = null;
  if (input.imagePath && input.imagePath.trim()) {
    if (
      !isValidStoragePathForScope({
        bucket: "manual-images",
        path: input.imagePath,
        storeId: session.profile.storeId,
      })
    ) {
      return { ok: false, message: "유효하지 않은 매뉴얼 이미지 경로입니다." };
    }
    cleanImagePath = input.imagePath.trim();
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("operation_manuals")
    .insert({
      store_id: session.profile.storeId,
      phase,
      title,
      description,
      is_required: Boolean(input.isRequired),
      display_order: displayOrder,
      image_path: cleanImagePath,
      created_by: session.profile.id,
      updated_by: session.profile.id,
    })
    .select("id")
    .single<{ id: string }>();

  if (error || !data) {
    return {
      ok: false,
      message: "매뉴얼을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  // Note: Manuals NEVER trigger Discord notifications.
  revalidatePath("/store/manuals");
  revalidatePath("/operations");
  revalidatePath("/operations/close");

  return { ok: true, id: data.id };
}

export async function updateManualAction(input: {
  id: string;
  phase: ManualPhase;
  title: string;
  description?: string | null;
  isRequired: boolean;
  displayOrder?: number;
  imagePath?: string | null;
}): Promise<ManualActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return { ok: false, message: "사장님 계정만 매뉴얼을 수정할 수 있습니다." };
  }

  const title = input.title.trim();
  if (title.length < 1 || title.length > 80) {
    return { ok: false, message: "매뉴얼 제목은 1~80자로 입력해 주세요." };
  }

  let cleanImagePath: string | null = null;
  if (input.imagePath && input.imagePath.trim()) {
    if (
      !isValidStoragePathForScope({
        bucket: "manual-images",
        path: input.imagePath,
        storeId: session.profile.storeId,
      })
    ) {
      return { ok: false, message: "유효하지 않은 매뉴얼 이미지 경로입니다." };
    }
    cleanImagePath = input.imagePath.trim();
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("operation_manuals")
    .select("image_path")
    .eq("id", input.id)
    .eq("store_id", session.profile.storeId)
    .maybeSingle<{ image_path: string | null }>();

  const { error } = await supabase
    .from("operation_manuals")
    .update({
      phase: input.phase === "CLOSE" ? "CLOSE" : "OPEN",
      title,
      description: input.description?.trim() || null,
      is_required: Boolean(input.isRequired),
      display_order: Number.isFinite(Number(input.displayOrder))
        ? Math.trunc(Number(input.displayOrder))
        : 0,
      image_path: cleanImagePath,
      updated_by: session.profile.id,
    })
    .eq("id", input.id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "매뉴얼을 수정하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  if (existing?.image_path && existing.image_path !== cleanImagePath) {
    await removeStorageObjectBestEffort("manual-images", existing.image_path);
  }

  revalidatePath("/store/manuals");
  revalidatePath("/operations");
  revalidatePath("/operations/close");

  return { ok: true, id: input.id };
}

export async function deleteManualAction(
  id: string,
): Promise<ManualActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return { ok: false, message: "사장님 계정만 매뉴얼을 삭제할 수 있습니다." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("operation_manuals")
    .select("image_path")
    .eq("id", id)
    .eq("store_id", session.profile.storeId)
    .maybeSingle<{ image_path: string | null }>();

  const { error } = await supabase
    .from("operation_manuals")
    .delete()
    .eq("id", id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "매뉴얼을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  if (existing?.image_path) {
    await removeStorageObjectBestEffort("manual-images", existing.image_path);
  }

  revalidatePath("/store/manuals");
  revalidatePath("/operations");
  revalidatePath("/operations/close");

  return { ok: true };
}
