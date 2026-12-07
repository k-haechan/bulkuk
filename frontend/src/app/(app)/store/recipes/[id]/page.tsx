import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { RecipeCategory, RecipeIngredientInput } from "@/app/actions/recipes";
import { RecipeDetailClient } from "@/components/store/RecipeDetailClient";
import type { EditableRecipe } from "@/components/store/RecipeEditorSheet";
import { requireActiveSession } from "@/lib/auth/session";
import { createSignedUrlsMap } from "@/lib/storage/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "레시피 상세",
};

interface RecipeDetailPageProps {
  params: Promise<{ id: string }>;
}

interface RecipeRow {
  id: string;
  category: RecipeCategory;
  name: string;
  description: string;
  ingredients: RecipeIngredientInput[] | null;
  display_order: number;
  image_path: string | null;
}

export default async function RecipeDetailPage({
  params,
}: RecipeDetailPageProps) {
  const session = await requireActiveSession();
  const { id } = await params;
  const supabase = await createSupabaseServerClient();

  const { data } = await supabase
    .from("recipes")
    .select("id, category, name, description, ingredients, display_order, image_path")
    .eq("id", id)
    .eq("store_id", session.profile.storeId)
    .maybeSingle<RecipeRow>();

  if (!data) {
    notFound();
  }

  const signedMap = await createSignedUrlsMap("recipe-images", [
    data.image_path,
  ]);

  const recipe: EditableRecipe = {
    id: data.id,
    category: data.category,
    name: data.name,
    description: data.description,
    ingredients: Array.isArray(data.ingredients) ? data.ingredients : [],
    displayOrder: data.display_order,
    imagePath: data.image_path,
    imageUrl: data.image_path ? (signedMap.get(data.image_path) ?? null) : null,
  };

  return (
    <RecipeDetailClient
      storeId={session.profile.storeId}
      isOwner={session.profile.role === "OWNER"}
      recipe={recipe}
    />
  );
}
