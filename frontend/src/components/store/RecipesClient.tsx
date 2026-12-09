"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Beer, CheckCircle2, Plus, Search, Utensils } from "lucide-react";
import {
  RecipeEditorSheet,
  type EditableRecipe,
} from "@/components/store/RecipeEditorSheet";
import { SignedImage } from "@/components/store/SignedImage";
import { StoreHubNav } from "@/components/store/StoreHubNav";
import type { RecipeCategory } from "@/app/actions/recipes";

interface RecipesClientProps {
  storeName: string;
  storeId: string;
  isOwner: boolean;
  pendingSuppliesCount: number;
  recipes: EditableRecipe[];
}

function RecipeCardIcon({ category }: { category: RecipeCategory }) {
  return (
    <div className="flex h-full w-full items-center justify-center text-accent-amber/40">
      {category === "DRINK" ? (
        <Beer className="h-10 w-10" />
      ) : (
        <Utensils className="h-10 w-10" />
      )}
    </div>
  );
}

export function RecipesClient({
  storeName,
  storeId,
  isOwner,
  pendingSuppliesCount,
  recipes,
}: RecipesClientProps) {
  const router = useRouter();
  const [categoryFilter, setCategoryFilter] = useState<"ALL" | RecipeCategory>(
    "ALL",
  );
  const [query, setQuery] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recipes.filter((r) => {
      if (categoryFilter !== "ALL" && r.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const inName = r.name.toLowerCase().includes(q);
      const inDesc = r.description.toLowerCase().includes(q);
      const inIng = r.ingredients.some((i) => i.name.toLowerCase().includes(q));
      return inName || inDesc || inIng;
    });
  }, [categoryFilter, query, recipes]);

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-accent-amber">{storeName}</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-primary">
            매장 레시피북
          </h1>
        </div>
        {isOwner && (
          <button
            type="button"
            onClick={() => setEditorOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-3.5 text-xs font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81]"
          >
            <Plus className="h-4 w-4" />
            레시피 등록
          </button>
        )}
      </header>

      <StoreHubNav
        active="recipes"
        pendingSuppliesCount={pendingSuppliesCount}
      />

      {toast && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[11px] border border-[#3d6347] bg-[#1e2d22] px-4 py-3 text-xs font-semibold text-status-green"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" />
            {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-ink-muted"
          >
            닫기
          </button>
        </div>
      )}

      {/* Filter & Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1.5">
          {(
            [
              { key: "ALL", label: "전체" },
              { key: "DRINK", label: "주류" },
              { key: "FOOD", label: "음식" },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setCategoryFilter(f.key)}
              className={`min-h-[36px] rounded-full border px-3.5 text-xs font-bold transition-colors ${
                categoryFilter === f.key
                  ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                  : "border-border-line bg-bg-surface text-ink-muted hover:text-ink-primary"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <label className="relative block sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="메뉴명·재료·가이드 검색"
            className="min-h-[40px] w-full rounded-[9px] border border-border-line bg-bg-surface pl-9 pr-3 text-xs text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
          />
        </label>
      </div>

      {/* 2-Column Card Grid */}
      {filtered.length === 0 ? (
        <section className="rounded-[15px] border border-border-line bg-bg-surface p-8 text-center text-xs text-ink-muted">
          {recipes.length === 0
            ? "아직 등록된 매장 레시피가 없습니다."
            : "검색 조건에 맞는 레시피가 없습니다."}
        </section>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {filtered.map((recipe) => (
            <Link
              key={recipe.id}
              href={`/store/recipes/${recipe.id}`}
              prefetch={false}
              className="group overflow-hidden rounded-[14px] border border-border-line bg-bg-surface transition-colors hover:border-[#5b5138]"
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#1a1d19]">
                {recipe.imagePath ? (
                  // 카드 전체가 링크라 버튼을 넣을 수 없습니다. 사진을 못 불러오면
                  // 아이콘 자리표시로 바꾸고 주소 재발급만 자동으로 시도합니다.
                  <SignedImage
                    src={recipe.imageUrl}
                    alt={recipe.name}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    fallback={<RecipeCardIcon category={recipe.category} />}
                  />
                ) : (
                  <RecipeCardIcon category={recipe.category} />
                )}
                <span
                  className={`absolute left-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-[10px] font-bold ${
                    recipe.category === "DRINK"
                      ? "text-[#ffd283]"
                      : "text-[#c4d3dd]"
                  }`}
                >
                  {recipe.category === "DRINK" ? "주류" : "음식"}
                </span>
              </div>

              <div className="p-3">
                <h2 className="line-clamp-1 text-sm font-extrabold text-ink-primary">
                  {recipe.name}
                </h2>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-muted">
                  {recipe.description}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}

      <RecipeEditorSheet
        open={editorOpen}
        storeId={storeId}
        editingRecipe={null}
        onClose={() => setEditorOpen(false)}
        onSuccess={(msg) => {
          setToast(msg);
          router.refresh();
        }}
      />
    </div>
  );
}
