"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Expand,
  ImagePlus,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  createManualAction,
  deleteManualAction,
  updateManualAction,
  type ManualPhase,
} from "@/app/actions/manuals";
import { runAction } from "@/lib/actions/run-action";
import { ImageLightbox } from "@/components/store/ImageLightbox";
import { StoreHubNav } from "@/components/store/StoreHubNav";
import { uploadImageToPrivateBucket } from "@/lib/storage/images";

export interface ManualItemData {
  id: string;
  phase: ManualPhase;
  title: string;
  description: string | null;
  isRequired: boolean;
  displayOrder: number;
  imagePath: string | null;
  imageUrl: string | null;
}

interface ManualsClientProps {
  storeName: string;
  storeId: string;
  isOwner: boolean;
  pendingSuppliesCount: number;
  initialPhase: ManualPhase;
  manuals: ManualItemData[];
}

export function ManualsClient({
  storeName,
  storeId,
  isOwner,
  pendingSuppliesCount,
  initialPhase,
  manuals,
}: ManualsClientProps) {
  const router = useRouter();
  const [phase, setPhase] = useState<ManualPhase>(initialPhase);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [lightboxAlt, setLightboxAlt] = useState<string>("");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // M1-B09 Editor Modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ManualItemData | null>(null);
  const [formPhase, setFormPhase] = useState<ManualPhase>(initialPhase);
  const [formOrder, setFormOrder] = useState("0");
  const [formTitle, setFormTitle] = useState("");
  const [formRequired, setFormRequired] = useState(true);
  const [formDesc, setFormDesc] = useState("");
  const [formImagePath, setFormImagePath] = useState<string | null>(null);
  const [formPreviewUrl, setFormPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const visibleManuals = manuals.filter((m) => m.phase === phase);

  function openCreateModal() {
    setEditing(null);
    setFormPhase(phase);
    setFormOrder(String(visibleManuals.length + 1));
    setFormTitle("");
    setFormRequired(true);
    setFormDesc("");
    setFormImagePath(null);
    setFormPreviewUrl(null);
    setModalError(null);
    setEditorOpen(true);
  }

  function openEditModal(m: ManualItemData) {
    setEditing(m);
    setFormPhase(m.phase);
    setFormOrder(String(m.displayOrder));
    setFormTitle(m.title);
    setFormRequired(m.isRequired);
    setFormDesc(m.description ?? "");
    setFormImagePath(m.imagePath);
    setFormPreviewUrl(m.imageUrl);
    setModalError(null);
    setEditorOpen(true);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setModalError(null);
    setUploading(true);
    const uploaded = await uploadImageToPrivateBucket({
      bucket: "manual-images",
      storeId,
      file,
    });
    setUploading(false);
    if (!uploaded.ok) {
      setModalError(uploaded.message);
      return;
    }
    setFormImagePath(uploaded.path);
    setFormPreviewUrl(URL.createObjectURL(file));
  }

  function handleSaveManual(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending || uploading) return;
    setModalError(null);

    startTransition(async () => {
      const payload = {
        phase: formPhase,
        title: formTitle,
        description: formDesc.trim() || null,
        isRequired: formRequired,
        displayOrder: Number(formOrder) || 0,
        imagePath: formImagePath,
      };
      const res = editing
        ? await runAction(() => updateManualAction({ id: editing.id, ...payload }))
        : await runAction(() => createManualAction(payload));

      if (!res.ok) {
        setModalError(res.message);
        return;
      }

      setEditorOpen(false);
      setToast(
        editing ? "매뉴얼을 수정했어요." : "새 매뉴얼을 등록했어요.",
      );
      router.refresh();
    });
  }

  function handleDeleteManual(m: ManualItemData) {
    if (isPending) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `'${m.title}' 매뉴얼을 삭제하시겠습니까? (과거 영업일 체크 스냅샷은 유지됩니다.)`,
      )
    ) {
      return;
    }
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => deleteManualAction(m.id));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setToast("매뉴얼을 삭제했어요.");
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-accent-amber">{storeName}</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-primary">
            오픈 · 마감 매뉴얼
          </h1>
        </div>
        {isOwner && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-3.5 text-xs font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81]"
          >
            <Plus className="h-4 w-4" />
            매뉴얼 등록
          </button>
        )}
      </header>

      <StoreHubNav
        active="manuals"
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

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[11px] border border-[#6b433b] bg-[#2e201d] p-3.5 text-xs text-status-rose"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* OPEN / CLOSE Segment Tabs */}
      <div className="grid max-w-[420px] grid-cols-2 gap-1.5 rounded-[12px] border border-border-line bg-bg-surface p-1">
        <button
          type="button"
          onClick={() => setPhase("OPEN")}
          className={`min-h-[40px] rounded-[8px] text-xs font-extrabold transition-colors ${
            phase === "OPEN"
              ? "bg-accent-amber text-accent-amber-ink"
              : "text-ink-muted hover:text-ink-primary"
          }`}
        >
          오픈 매뉴얼 (OPEN)
        </button>
        <button
          type="button"
          onClick={() => setPhase("CLOSE")}
          className={`min-h-[40px] rounded-[8px] text-xs font-extrabold transition-colors ${
            phase === "CLOSE"
              ? "bg-accent-amber text-accent-amber-ink"
              : "text-ink-muted hover:text-ink-primary"
          }`}
        >
          마감 매뉴얼 (CLOSE)
        </button>
      </div>

      {/* Accordion List */}
      {visibleManuals.length === 0 ? (
        <section className="rounded-[15px] border border-border-line bg-bg-surface p-8 text-center text-xs text-ink-muted">
          등록된 {phase === "OPEN" ? "오픈" : "마감"} 매뉴얼이 없습니다.
        </section>
      ) : (
        <ol className="space-y-2.5">
          {visibleManuals.map((m, idx) => {
            const expanded = Boolean(expandedIds[m.id]);
            return (
              <li
                key={m.id}
                className="rounded-[14px] border border-border-line bg-bg-surface p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedIds((prev) => ({
                        ...prev,
                        [m.id]: !prev[m.id],
                      }))
                    }
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#33362f] text-xs font-extrabold tabular-nums text-accent-amber">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-ink-primary">
                          {m.title}
                        </span>
                        {m.isRequired ? (
                          <span className="rounded bg-[#46332f] px-2 py-0.5 text-[10px] font-bold text-status-rose">
                            필수 체크
                          </span>
                        ) : (
                          <span className="rounded bg-[#33362f] px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                            참고
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(m)}
                          aria-label="매뉴얼 수정"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#454a40] bg-[#2a2e27] text-ink-muted hover:text-ink-primary"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleDeleteManual(m)}
                          aria-label="매뉴얼 삭제"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#6b433b] bg-[#2e201d] text-status-rose disabled:opacity-45"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedIds((prev) => ({
                          ...prev,
                          [m.id]: !prev[m.id],
                        }))
                      }
                      aria-label="상세 열기/닫기"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-[#33362f]"
                    >
                      {expanded ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="mt-3 space-y-3 border-t border-border-line pt-3">
                    {m.description ? (
                      <p className="whitespace-pre-wrap text-[14.5px] leading-relaxed text-[#e6e7e0]">
                        {m.description}
                      </p>
                    ) : (
                      <p className="text-xs text-ink-muted">
                        등록된 상세 설명이 없습니다.
                      </p>
                    )}

                    {m.imageUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setLightboxSrc(m.imageUrl);
                          setLightboxAlt(m.title);
                        }}
                        className="relative overflow-hidden rounded-[11px] border border-border-line"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={m.imageUrl}
                          alt={m.title}
                          className="max-h-60 w-auto object-cover"
                        />
                        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                          <Expand className="h-3 w-3" />
                          확대
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <ImageLightbox
        src={lightboxSrc}
        alt={lightboxAlt}
        onClose={() => setLightboxSrc(null)}
      />

      {/* M1-B09 Manual Create/Edit Modal */}
      {editorOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-editor-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
        >
          <div className="max-h-[92vh] w-full max-w-[480px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl md:rounded-[17px] md:pb-5">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="manual-editor-title"
                className="text-lg font-extrabold text-ink-primary"
              >
                {editing ? "매뉴얼 수정" : "새 매뉴얼 등록"}
              </h2>
              <button
                type="button"
                onClick={() => !isPending && setEditorOpen(false)}
                aria-label="닫기"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManual} className="mt-4 space-y-4">
              {modalError && (
                <div
                  role="alert"
                  className="rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
                >
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-ink-primary">
                    구분
                  </span>
                  <select
                    value={formPhase}
                    onChange={(e) => setFormPhase(e.target.value as ManualPhase)}
                    className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary"
                  >
                    <option value="OPEN">오픈 매뉴얼 (OPEN)</option>
                    <option value="CLOSE">마감 매뉴얼 (CLOSE)</option>
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-ink-primary">
                    정렬 순서
                  </span>
                  <input
                    type="number"
                    value={formOrder}
                    onChange={(e) => setFormOrder(e.target.value)}
                    className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-ink-primary">
                  항목 제목 <span className="text-status-rose">*</span>
                </span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="예: 생맥주 CO2 압력 게이지(2.5 bar) 확인"
                  className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-border-line bg-bg-surface p-3 text-xs font-bold text-ink-primary">
                <input
                  type="checkbox"
                  checked={formRequired}
                  onChange={(e) => setFormRequired(e.target.checked)}
                  className="h-4 w-4 rounded accent-accent-amber"
                />
                필수 체크 항목으로 지정 (오픈/마감 시 반드시 체크해야 진행 가능)
              </label>

              <div className="space-y-2">
                <span className="text-xs font-semibold text-ink-primary">
                  참고 사진 (선택)
                </span>
                {formPreviewUrl && (
                  <div className="relative overflow-hidden rounded-[10px] border border-border-line">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={formPreviewUrl}
                      alt="매뉴얼 참고 사진"
                      className="max-h-40 w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setFormImagePath(null);
                        setFormPreviewUrl(null);
                      }}
                      className="absolute right-2 top-2 rounded bg-black/75 px-2 py-1 text-[11px] font-bold text-status-rose"
                    >
                      사진 제거
                    </button>
                  </div>
                )}
                <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3.5 text-xs font-semibold text-ink-primary">
                  <ImagePlus className="h-4 w-4 text-accent-amber" />
                  <span>{uploading ? "업로드 중…" : "참고 사진 선택"}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-ink-primary">
                  상세 설명 (선택)
                </span>
                <textarea
                  rows={4}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="초보 직원도 바로 따라할 수 있도록 구체적인 위치·수치를 적어 주세요."
                  className="w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] p-3 text-sm leading-relaxed text-ink-primary focus:border-accent-amber focus:outline-none"
                />
              </label>

              <button
                type="submit"
                disabled={isPending || uploading}
                className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] disabled:opacity-45"
              >
                {isPending
                  ? "저장 중…"
                  : editing
                    ? "매뉴얼 수정 저장"
                    : "매뉴얼 등록"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
