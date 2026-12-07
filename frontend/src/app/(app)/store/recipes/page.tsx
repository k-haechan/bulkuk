import type { Metadata } from "next";
import type { RecipeCategory, RecipeIngredientInput } from "@/app/actions/recipes";
import type { EditableRecipe } from "@/components/store/RecipeEditorSheet";
import { RecipesClient } from "@/components/store/RecipesClient";
import { requireActiveSession } from "@/lib/auth/session";
import { createSignedUrlsMap } from "@/lib/storage/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "매장 레시피북",
};

interface RecipeRow {
  id: string;
  category: RecipeCategory;
  name: string;
  description: string;
  ingredients: RecipeIngredientInput[] | null;
  display_order: number;
  image_path: string | null;
}

export default async function StoreRecipesPage() {
  const session = await requireActiveSession();
  const { profile } = session;
  const supabase = await createSupabaseServerClient();

  const [recipesRes, suppliesCountRes] = await Promise.all([
    supabase
      .from("recipes")
      .select("id, category, name, description, ingredients, display_order, image_path")
      .eq("store_id", profile.storeId)
      .order("display_order", { ascending: true })
      .order("name", { ascending: true }),
    supabase
      .from("supply_requests")
      .select("id", { count: "exact", head: true })
      .eq("store_id", profile.storeId)
      .eq("status", "NEEDED"),
  ]);

  const rows = (recipesRes.data ?? []) as RecipeRow[];
  const signedMap = await createSignedUrlsMap(
    "recipe-images",
    rows.map((r) => r.image_path),
  );

  const recipes: EditableRecipe[] = rows.map((r) => ({
    id: r.id,
    category: r.category,
    name: r.name,
    description: r.description,
    ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
    displayOrder: r.display_order,
    imagePath: r.image_path,
    imageUrl: r.image_path ? (signedMap.get(r.image_path) ?? null) : null,
  }));

  return (
    <RecipesClient
      storeName={session.storeName}
      storeId={profile.storeId}
      isOwner={profile.role === "OWNER"}
      pendingSuppliesCount={suppliesCountRes.count ?? 0}
      recipes={recipes}
    />
  );
}
