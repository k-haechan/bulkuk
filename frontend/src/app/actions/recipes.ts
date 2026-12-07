"use server";

import { revalidatePath } from "next/cache";
import { getAuthSessionState } from "@/lib/auth/session";
import {
  isValidStoragePathForScope,
  removeStorageObjectBestEffort,
} from "@/lib/storage/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type RecipeCategory = "DRINK" | "FOOD";

export interface RecipeIngredientInput {
  name: string;
  amount: string;
}

export type RecipeActionResult =
  | { ok: true; id?: string }
  | { ok: false; message: string };

function sanitizeIngredients(
  raw: RecipeIngredientInput[] | undefined,
): RecipeIngredientInput[] {
  if (!Array.isArray(raw)) return [];
  const result: RecipeIngredientInput[] = [];
  for (const item of raw) {
    const name = String(item?.name ?? "").trim().slice(0, 60);
    const amount = String(item?.amount ?? "").trim().slice(0, 40);
    if (name.length > 0) {
      result.push({ name, amount });
    }
  }
  return result.slice(0, 40);
}

export async function createRecipeAction(input: {
  category: RecipeCategory;
  name: string;
  description: string;
  ingredients?: RecipeIngredientInput[];
  displayOrder?: number;
  imagePath?: string | null;
}): Promise<RecipeActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return { ok: false, message: "사장님 계정만 레시피를 등록할 수 있습니다." };
  }

  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 1 || name.length > 60) {
    return { ok: false, message: "메뉴명은 1~60자로 입력해 주세요." };
  }
  if (description.length < 1 || description.length > 1500) {
    return { ok: false, message: "조리·푸어링 가이드는 1~1,500자로 입력해 주세요." };
  }

  const category: RecipeCategory =
    input.category === "FOOD" ? "FOOD" : "DRINK";
  const displayOrder = Number.isFinite(Number(input.displayOrder))
    ? Math.trunc(Number(input.displayOrder))
    : 0;

  let cleanImagePath: string | null = null;
  if (input.imagePath && input.imagePath.trim()) {
    if (
      !isValidStoragePathForScope({
        bucket: "recipe-images",
        path: input.imagePath,
        storeId: session.profile.storeId,
      })
    ) {
      return { ok: false, message: "유효하지 않은 레시피 이미지 경로입니다." };
    }
    cleanImagePath = input.imagePath.trim();
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("recipes")
    .insert({
      store_id: session.profile.storeId,
      category,
      name,
      description,
      ingredients: sanitizeIngredients(input.ingredients),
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
      message: "레시피를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  // Note: Recipes NEVER trigger Discord notifications.
  revalidatePath("/store");
  revalidatePath("/store/recipes");

  return { ok: true, id: data.id };
}

export async function updateRecipeAction(input: {
  id: string;
  category: RecipeCategory;
  name: string;
  description: string;
  ingredients?: RecipeIngredientInput[];
  displayOrder?: number;
  imagePath?: string | null;
}): Promise<RecipeActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return { ok: false, message: "사장님 계정만 레시피를 수정할 수 있습니다." };
  }

  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 1 || name.length > 60) {
    return { ok: false, message: "메뉴명은 1~60자로 입력해 주세요." };
  }
  if (description.length < 1 || description.length > 1500) {
    return { ok: false, message: "조리·푸어링 가이드는 1~1,500자로 입력해 주세요." };
  }

  let cleanImagePath: string | null = null;
  if (input.imagePath && input.imagePath.trim()) {
    if (
      !isValidStoragePathForScope({
        bucket: "recipe-images",
        path: input.imagePath,
        storeId: session.profile.storeId,
      })
    ) {
      return { ok: false, message: "유효하지 않은 레시피 이미지 경로입니다." };
    }
    cleanImagePath = input.imagePath.trim();
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("recipes")
    .select("image_path")
    .eq("id", input.id)
    .eq("store_id", session.profile.storeId)
    .maybeSingle<{ image_path: string | null }>();

  const { error } = await supabase
    .from("recipes")
    .update({
      category: input.category === "FOOD" ? "FOOD" : "DRINK",
      name,
      description,
      ingredients: sanitizeIngredients(input.ingredients),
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
      message: "레시피를 수정하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  if (existing?.image_path && existing.image_path !== cleanImagePath) {
    await removeStorageObjectBestEffort("recipe-images", existing.image_path);
  }

  revalidatePath("/store/recipes");
  revalidatePath(`/store/recipes/${input.id}`);

  return { ok: true, id: input.id };
}

export async function deleteRecipeAction(
  id: string,
): Promise<RecipeActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active" || session.profile.role !== "OWNER") {
    return { ok: false, message: "사장님 계정만 레시피를 삭제할 수 있습니다." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("recipes")
    .select("image_path")
    .eq("id", id)
    .eq("store_id", session.profile.storeId)
    .maybeSingle<{ image_path: string | null }>();

  const { error } = await supabase
    .from("recipes")
    .delete()
    .eq("id", id)
    .eq("store_id", session.profile.storeId);

  if (error) {
    return {
      ok: false,
      message: "레시피를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  if (existing?.image_path) {
    await removeStorageObjectBestEffort("recipe-images", existing.image_path);
  }

  revalidatePath("/store/recipes");

  return { ok: true };
}
