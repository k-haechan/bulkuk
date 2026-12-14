"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertTriangle, ImagePlus, Plus, Trash2, X } from "lucide-react";
import {
  createRecipeAction,
  updateRecipeAction,
  type RecipeCategory,
  type RecipeIngredientInput,
} from "@/app/actions/recipes";
import { SignedImage } from "@/components/store/SignedImage";
import { useUnsavedUploads } from "@/components/store/useUnsavedUploads";
import { runAction } from "@/lib/actions/run-action";
import { uploadImageToPrivateBucket } from "@/lib/storage/images";

export interface EditableRecipe {
  id: string;
  category: RecipeCategory;
  name: string;
  description: string;
  ingredients: RecipeIngredientInput[];
  displayOrder: number;
  imagePath: string | null;
  imageUrl: string | null;
}

interface RecipeEditorSheetProps {
  open: boolean;
  storeId: string;
  editingRecipe: EditableRecipe | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function RecipeEditorSheet({
  open,
  storeId,
  editingRecipe,
  onClose,
  onSuccess,
}: RecipeEditorSheetProps) {
  if (!open) return null;

  return (
    <RecipeEditorSheetInner
      key={editingRecipe?.id ?? "new-recipe"}
      storeId={storeId}
      editingRecipe={editingRecipe}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

function RecipeEditorSheetInner({
  storeId,
  editingRecipe,
  onClose,
  onSuccess,
}: {
  storeId: string;
  editingRecipe: EditableRecipe | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const [category, setCategory] = useState<RecipeCategory>(
    editingRecipe?.category ?? "DRINK",
  );
  const [name, setName] = useState(editingRecipe?.name ?? "");
  const [displayOrder, setDisplayOrder] = useState(
    String(editingRecipe?.displayOrder ?? 0),
  );
  const [ingredients, setIngredients] = useState<RecipeIngredientInput[]>(
    editingRecipe?.ingredients ?? [],
  );
  const [description, setDescription] = useState(
    editingRecipe?.description ?? "",
  );
  const [imagePath, setImagePath] = useState<string | null>(
    editingRecipe?.imagePath ?? null,
  );
  // 이번 편집에서 새로 고른 사진의 기기 내 미리보기 주소. 저장된 사진은 Signed URL로 보여 줍니다.
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const uploads = useUnsavedUploads(
    "recipe-images",
    editingRecipe?.imagePath ?? null,
  );

  const savedImagePath = editingRecipe?.imagePath ?? null;
  const showsSavedPhoto =
    !localPreviewUrl && imagePath !== null && imagePath === savedImagePath;

  useEffect(() => {
    if (!localPreviewUrl) return;
    return () => URL.revokeObjectURL(localPreviewUrl);
  }, [localPreviewUrl]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    // 같은 파일을 다시 골라도 change 이벤트가 오도록 선택을 비웁니다.
    input.value = "";
    if (!file) return;
    setErrorMsg(null);
    setUploading(true);
    const uploaded = await uploadImageToPrivateBucket({
      bucket: "recipe-images",
      storeId,
      file,
    });
    setUploading(false);

    if (!uploaded.ok) {
      setErrorMsg(uploaded.message);
      return;
    }

    // 올리는 사이 창이 닫혔으면 방금 올린 파일은 이미 버렸습니다.
    if (!uploads.attach(uploaded.path)) return;
    setImagePath(uploaded.path);
    setLocalPreviewUrl(URL.createObjectURL(file));
  }

  function handleRemovePhoto() {
    // 저장 요청이 가는 중에는 그 요청에 실린 사진을 건드리지 않습니다.
    if (isPending) return;
    // 이번 편집에서 올린 사진만 지웁니다. 저장된 사진은 저장 후 서버가 정리합니다.
    uploads.detach();
    setImagePath(null);
    setLocalPreviewUrl(null);
  }

  function addIngredientRow() {
    setIngredients((prev) => [...prev, { name: "", amount: "" }]);
  }

  function updateIngredient(
    idx: number,
    field: "name" | "amount",
    value: string,
  ) {
    setIngredients((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)),
    );
  }

  function removeIngredient(idx: number) {
    setIngredients((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending || uploading) return;
    setErrorMsg(null);

    startTransition(async () => {
      const payload = {
        category,
        name,
        description,
        ingredients,
        displayOrder: Number(displayOrder) || 0,
        imagePath,
      };
      const res = editingRecipe
        ? await runAction(() => updateRecipeAction({ id: editingRecipe.id, ...payload }))
        : await runAction(() => createRecipeAction(payload));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      uploads.commit(payload.imagePath);
      onSuccess(
        editingRecipe ? "레시피를 수정했어요." : "새 레시피를 등록했어요.",
      );
      onClose();
    });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="recipe-editor-title"
      className="sheet-overlay z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
    >
      <div className="sheet-scroll max-h-[88%] w-full max-w-[520px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-0 shadow-2xl md:rounded-[17px]">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="recipe-editor-title"
            className="text-lg font-extrabold text-ink-primary"
          >
            {editingRecipe ? "레시피 수정" : "새 레시피 등록"}
          </h2>
          <button
            type="button"
            onClick={() => !isPending && onClose()}
            aria-label="닫기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-ink-primary">
                카테고리
              </span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as RecipeCategory)}
                className="h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary"
              >
                <option value="DRINK">주류 (DRINK)</option>
                <option value="FOOD">음식 (FOOD)</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-ink-primary">
                정렬 순서
              </span>
              <input
                type="number"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
                className="h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-ink-primary">
              메뉴명 <span className="text-status-rose">*</span>
            </span>
            <input
              type="text"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 생맥주 기본 따르기"
              className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
            />
          </label>

          {/* Optional photo */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-ink-primary">
              대표 사진 (선택 · JPEG/PNG/WebP · 최대 5MB)
            </span>
            {(localPreviewUrl || showsSavedPhoto) && (
              <div className="relative overflow-hidden rounded-[11px] border border-border-line bg-bg-surface">
                {localPreviewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={localPreviewUrl}
                    alt="레시피 미리보기"
                    className="max-h-44 w-full object-cover"
                  />
                ) : (
                  <SignedImage
                    src={editingRecipe?.imageUrl ?? null}
                    alt="레시피 미리보기"
                    className="max-h-44 w-full object-cover"
                    fallbackClassName="rounded-none border-0"
                  />
                )}
                <button
                  type="button"
                  onClick={handleRemovePhoto}
                  disabled={isPending}
                  className="absolute right-2 top-2 rounded-md bg-black/75 px-2.5 py-1 text-[11px] font-bold text-status-rose disabled:opacity-45"
                >
                  사진 제거
                </button>
              </div>
            )}
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3.5 text-xs font-semibold text-ink-primary hover:bg-[#242822]">
              <ImagePlus className="h-4 w-4 text-accent-amber" />
              <span>{uploading ? "업로드 중…" : "사진 선택하기"}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                disabled={uploading || isPending}
                className="hidden"
              />
            </label>
          </div>

          {/* Dynamic Ingredients */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-primary">
                재료 · 준비물 (선택)
              </span>
              <button
                type="button"
                onClick={addIngredientRow}
                className="inline-flex items-center gap-1 rounded-md bg-[#33362f] px-2 py-1 text-[11px] font-bold text-accent-amber"
              >
                <Plus className="h-3 w-3" />
                재료 추가
              </button>
            </div>
            {ingredients.map((row, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={row.name}
                  onChange={(e) => updateIngredient(idx, "name", e.target.value)}
                  placeholder="재료명 (예: 생맥주)"
                  className="min-h-[38px] flex-1 rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-2.5 text-xs text-ink-primary"
                />
                <input
                  type="text"
                  value={row.amount}
                  onChange={(e) =>
                    updateIngredient(idx, "amount", e.target.value)
                  }
                  placeholder="분량 (예: 1잔)"
                  className="min-h-[38px] w-28 rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-2.5 text-xs text-ink-primary"
                />
                <button
                  type="button"
                  onClick={() => removeIngredient(idx)}
                  aria-label="재료 삭제"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[#6b433b] bg-[#2e201d] text-status-rose"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <label className="block space-y-1.5">
            <div className="flex justify-between">
              <span className="text-xs font-semibold text-ink-primary">
                따르는 방법 · 조리 가이드 <span className="text-status-rose">*</span>
              </span>
              <span className="text-[11px] tabular-nums text-ink-muted">
                {description.length} / 1,500
              </span>
            </div>
            <textarea
              rows={5}
              required
              maxLength={1500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="단계별 따르는 방법이나 조리 포인트를 줄바꿈으로 구분해 적어 주세요."
              className="w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] p-3 text-sm leading-relaxed text-ink-primary focus:border-accent-amber focus:outline-none"
            />
          </label>

          <div className="sheet-actions sheet-actions-end">
            <button
              type="submit"
              disabled={isPending || uploading}
              className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] disabled:opacity-45"
            >
              {isPending
                ? "저장 중…"
                : editingRecipe
                  ? "레시피 수정 저장"
                  : "레시피 등록"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
