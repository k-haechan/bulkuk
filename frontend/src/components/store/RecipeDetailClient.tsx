"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Expand,
  Pencil,
  Trash2,
} from "lucide-react";
import { deleteRecipeAction } from "@/app/actions/recipes";
import { runAction } from "@/lib/actions/run-action";
import { ImageLightbox } from "@/components/store/ImageLightbox";
import {
  RecipeEditorSheet,
  type EditableRecipe,
} from "@/components/store/RecipeEditorSheet";
import { SignedImage } from "@/components/store/SignedImage";

interface RecipeDetailClientProps {
  storeId: string;
  isOwner: boolean;
  recipe: EditableRecipe;
}

export function RecipeDetailClient({
  storeId,
  isOwner,
  recipe,
}: RecipeDetailClientProps) {
  const router = useRouter();
  const [editorOpen, setEditorOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleDelete() {
    if (isPending) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(`'${recipe.name}' 레시피를 삭제하시겠습니까?`)
    ) {
      return;
    }
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => deleteRecipeAction(recipe.id));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      router.push("/store/recipes");
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-[780px] flex-col gap-5 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/store/recipes"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-ink-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          레시피북 목록
        </Link>

        {isOwner && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditorOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-bold text-ink-primary"
            >
              <Pencil className="h-3.5 w-3.5 text-accent-amber" />
              수정
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={handleDelete}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#6b433b] bg-[#2e201d] px-3 text-xs font-bold text-status-rose disabled:opacity-45"
            >
              <Trash2 className="h-3.5 w-3.5" />
              삭제
            </button>
          </div>
        )}
      </div>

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

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[11px] border border-[#6b433b] bg-[#2e201d] p-3.5 text-xs text-status-rose"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <header className="space-y-2">
        <span
          className={`inline-block rounded-md px-2.5 py-0.5 text-xs font-bold ${
            recipe.category === "DRINK"
              ? "bg-[#3c3324] text-[#ffd283]"
              : "bg-[#36454c] text-[#c4d3dd]"
          }`}
        >
          {recipe.category === "DRINK" ? "주류 · 푸어링" : "음식 · 조리"}
        </span>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink-primary sm:text-3xl">
          {recipe.name}
        </h1>
      </header>

      {/* Representative Photo (tap to zoom) */}
      {recipe.imagePath && (
        <SignedImage
          src={recipe.imageUrl}
          alt={recipe.name}
          className="max-h-[360px] w-full object-cover"
          fallbackClassName="rounded-[15px]"
        >
          {(image) => (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              className="group relative overflow-hidden rounded-[15px] border border-border-line bg-bg-surface text-left"
            >
              {image}
              <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-md bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white">
                <Expand className="h-3.5 w-3.5" />
                탭하여 확대
              </span>
            </button>
          )}
        </SignedImage>
      )}

      {/* Ingredients Table (hidden when empty) */}
      {recipe.ingredients.length > 0 && (
        <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
          <h2 className="text-sm font-extrabold text-accent-amber">
            재료 · 준비물
          </h2>
          <div className="mt-3 overflow-hidden rounded-[10px] border border-border-line">
            <table className="w-full text-left text-sm">
              <tbody className="divide-y divide-border-line">
                {recipe.ingredients.map((item, idx) => (
                  <tr key={`${item.name}-${idx}`} className="bg-bg-elevated">
                    <td className="px-4 py-2.5 font-semibold text-ink-primary">
                      {item.name}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold tabular-nums text-[#ffd283]">
                      {item.amount || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* High-contrast 15.5px+ Instructions */}
      <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
        <h2 className="text-sm font-extrabold text-accent-amber">
          따르는 방법 · 조리 가이드
        </h2>
        <p className="mt-3 whitespace-pre-wrap text-[16px] leading-[1.8] text-[#f3f3ee]">
          {recipe.description}
        </p>
      </section>

      <ImageLightbox
        src={lightboxOpen ? recipe.imageUrl : null}
        alt={recipe.name}
        onClose={() => setLightboxOpen(false)}
      />

      <RecipeEditorSheet
        open={editorOpen}
        storeId={storeId}
        editingRecipe={recipe}
        onClose={() => setEditorOpen(false)}
        onSuccess={(msg) => {
          setToast(msg);
          router.refresh();
        }}
      />
    </div>
  );
}
