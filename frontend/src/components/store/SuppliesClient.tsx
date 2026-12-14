"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  PackagePlus,
  Pencil,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteSupplyRequestAction,
  markSupplyPurchasedAction,
  reopenSupplyRequestAction,
  updateSupplyRequestAction,
  type SupplyUrgency,
} from "@/app/actions/supplies";
import { runAction } from "@/lib/actions/run-action";
import { StoreHubNav } from "@/components/store/StoreHubNav";
import { QuickSupplySheet } from "@/components/supplies/QuickSupplySheet";
import { formatKstDateTime } from "@/lib/time/format";
import type { UserRole } from "@/types/auth";

export interface SupplyItemData {
  id: string;
  itemName: string;
  quantityNote: string | null;
  urgency: SupplyUrgency;
  status: "NEEDED" | "PURCHASED";
  requestedById: string;
  requestedByName: string;
  createdAt: string;
  purchasedByName: string | null;
  purchasedAt: string | null;
}

interface SuppliesClientProps {
  storeName: string;
  actorProfileId: string;
  actorRole: UserRole;
  neededItems: SupplyItemData[];
  purchasedItems: SupplyItemData[];
}

export function SuppliesClient({
  storeName,
  actorProfileId,
  actorRole,
  neededItems,
  purchasedItems,
}: SuppliesClientProps) {
  const router = useRouter();
  const isAdmin = actorRole === "OWNER" || actorRole === "MANAGER";
  const isOwner = actorRole === "OWNER";

  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [editingItem, setEditingItem] = useState<SupplyItemData | null>(null);
  const [editName, setEditName] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editUrgency, setEditUrgency] = useState<SupplyUrgency>("NORMAL");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // The edit modal covers the page, so its save failure is shown inside the
  // modal instead of the page-level alert behind the backdrop (Issue #33 · M-10).
  const [editErrorMsg, setEditErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function canEditItem(item: SupplyItemData): boolean {
    if (isOwner) return true;
    if (actorRole === "MANAGER") return item.status === "NEEDED";
    return item.status === "NEEDED" && item.requestedById === actorProfileId;
  }

  function canDeleteItem(item: SupplyItemData): boolean {
    if (isOwner) return true;
    return item.status === "NEEDED" && item.requestedById === actorProfileId;
  }

  function openEdit(item: SupplyItemData) {
    setEditingItem(item);
    setEditName(item.itemName);
    setEditNote(item.quantityNote ?? "");
    setEditUrgency(item.urgency);
    setErrorMsg(null);
    setEditErrorMsg(null);
  }

  function closeEdit() {
    setEditingItem(null);
    setEditErrorMsg(null);
  }

  function handleMarkPurchased(item: SupplyItemData) {
    if (isPending) return;
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => markSupplyPurchasedAction(item.id));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setToast(`'${item.itemName}' 구매 완료 처리했어요.`);
      router.refresh();
    });
  }

  function handleReopen(item: SupplyItemData) {
    if (isPending) return;
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => reopenSupplyRequestAction(item.id));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setToast(`'${item.itemName}'을(를) 구매 필요 목록으로 되돌렸어요.`);
      router.refresh();
    });
  }

  function handleDelete(item: SupplyItemData) {
    if (isPending) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(`'${item.itemName}' 항목을 삭제하시겠습니까?`)
    ) {
      return;
    }
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => deleteSupplyRequestAction(item.id));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setToast("물품 항목을 삭제했어요.");
      router.refresh();
    });
  }

  function handleSaveEdit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingItem || isPending) return;
    setErrorMsg(null);
    setEditErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => updateSupplyRequestAction({
        id: editingItem.id,
        itemName: editName,
        quantityNote: editNote.trim() || null,
        urgency: editUrgency,
      }));
      if (!res.ok) {
        setEditErrorMsg(res.message);
        return;
      }
      closeEdit();
      setToast("물품 정보를 수정했어요.");
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-accent-amber">{storeName}</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-primary">
            매장 필요 물품
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateSheet(true)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-3.5 text-xs font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81]"
        >
          <PackagePlus className="h-4 w-4" />
          물품 등록
        </button>
      </header>

      <StoreHubNav
        active="supplies"
        pendingSuppliesCount={neededItems.length}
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

      {/* NEEDED List */}
      <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-ink-primary">
            구매 필요 ({neededItems.length}건)
          </h2>
          <span className="text-[11px] text-ink-muted">
            긴급 항목 최상단 우선 정렬
          </span>
        </div>

        {neededItems.length === 0 ? (
          <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-6 text-center text-xs text-ink-muted">
            현재 구매가 필요한 물품이 없어요. 부족한 소모품·재료를 3초 만에
            등록해 주세요.
          </p>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {neededItems.map((item) => (
              <li
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-[12px] border p-4 ${
                  item.urgency === "URGENT"
                    ? "border-[#6b433b] bg-[#2a1f1d]"
                    : "border-border-line bg-bg-elevated"
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.urgency === "URGENT" && (
                      <span className="rounded bg-[#46332f] px-2 py-0.5 text-[10px] font-extrabold text-status-rose">
                        긴급
                      </span>
                    )}
                    <span className="text-sm font-extrabold text-ink-primary">
                      {item.itemName}
                    </span>
                  </div>
                  {item.quantityNote && (
                    <p className="text-xs text-[#d6d8ce]">{item.quantityNote}</p>
                  )}
                  <p className="text-[11px] tabular-nums text-ink-muted">
                    요청: {item.requestedByName} ·{" "}
                    {formatKstDateTime(item.createdAt)}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleMarkPurchased(item)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-[8px] bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink disabled:opacity-45"
                    >
                      <Check className="h-3.5 w-3.5" />
                      구매 완료
                    </button>
                  )}
                  {canEditItem(item) && (
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      aria-label="수정"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#454a40] bg-[#2a2e27] text-ink-muted hover:text-ink-primary"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {canDeleteItem(item) && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleDelete(item)}
                      aria-label="삭제"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#6b433b] bg-[#2e201d] text-status-rose disabled:opacity-45"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* PURCHASED Collapsed Accordion (last 30 days / max 30 items) */}
      <details className="rounded-[15px] border border-border-line bg-bg-surface p-5">
        <summary className="cursor-pointer text-sm font-extrabold text-ink-primary">
          구매 완료 내역 (최근 30일 · {purchasedItems.length}건)
        </summary>

        {purchasedItems.length === 0 ? (
          <p className="mt-3 text-xs text-ink-muted">
            최근 30일 내 구매 완료 처리된 물품이 없습니다.
          </p>
        ) : (
          <ul className="mt-4 space-y-2">
            {purchasedItems.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[11px] border border-border-line bg-bg-elevated px-4 py-3 text-xs"
              >
                <div>
                  <p className="font-bold text-ink-muted line-through">
                    {item.itemName}
                    {item.quantityNote ? ` (${item.quantityNote})` : ""}
                  </p>
                  <p className="mt-0.5 tabular-nums text-[11px] text-ink-muted">
                    구매 완료: {item.purchasedByName ?? "관리자"} ·{" "}
                    {item.purchasedAt ? formatKstDateTime(item.purchasedAt) : "-"}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleReopen(item)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-[7px] border border-[#454a40] bg-[#2a2e27] px-2.5 text-[11px] font-semibold text-ink-primary"
                    >
                      <RotateCcw className="h-3 w-3" />
                      다시 필요로 되돌리기
                    </button>
                  )}
                  {canEditItem(item) && (
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      aria-label="완료 이력 수정"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-[#454a40] bg-[#2a2e27] text-ink-muted hover:text-ink-primary"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {isOwner && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleDelete(item)}
                      aria-label="완료 이력 삭제"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-[#6b433b] bg-[#2e201d] text-status-rose"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </details>

      {/* Create Sheet */}
      <QuickSupplySheet
        open={showCreateSheet}
        onClose={() => setShowCreateSheet(false)}
        onSuccess={(msg) => {
          setToast(msg);
          router.refresh();
        }}
      />

      {/* Edit Modal */}
      {editingItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="sheet-overlay z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
        >
          <div className="sheet-scroll max-h-[88%] w-full max-w-[440px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-0 shadow-2xl md:rounded-[17px]">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-ink-primary">
                필요 물품 수정
              </h2>
              <button
                type="button"
                onClick={closeEdit}
                aria-label="닫기"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="mt-4 space-y-4">
              {editErrorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{editErrorMsg}</span>
                </div>
              )}

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-ink-primary">
                  물품명
                </span>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-ink-primary">
                  수량 · 규격 메모
                </span>
                <input
                  type="text"
                  maxLength={80}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditUrgency("NORMAL")}
                  className={`min-h-[40px] rounded-[9px] border text-xs font-bold ${
                    editUrgency === "NORMAL"
                      ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                      : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                  }`}
                >
                  보통
                </button>
                <button
                  type="button"
                  onClick={() => setEditUrgency("URGENT")}
                  className={`min-h-[40px] rounded-[9px] border text-xs font-bold ${
                    editUrgency === "URGENT"
                      ? "border-[#b56657] bg-[#46332f] text-status-rose"
                      : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                  }`}
                >
                  긴급
                </button>
              </div>

              <div className="sheet-actions sheet-actions-end">
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink"
                >
                  {isPending ? "저장 중…" : "수정 저장"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
