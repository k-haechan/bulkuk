"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, PackagePlus, X } from "lucide-react";
import {
  createSupplyRequestAction,
  type SupplyUrgency,
} from "@/app/actions/supplies";
import { runAction } from "@/lib/actions/run-action";

interface QuickSupplySheetProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function QuickSupplySheet({
  open,
  onClose,
  onSuccess,
}: QuickSupplySheetProps) {
  const [itemName, setItemName] = useState("");
  const [quantityNote, setQuantityNote] = useState("");
  const [urgency, setUrgency] = useState<SupplyUrgency>("NORMAL");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!open) return null;

  function resetAndClose() {
    if (isPending) return;
    setItemName("");
    setQuantityNote("");
    setUrgency("NORMAL");
    setErrorMsg(null);
    onClose();
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setErrorMsg("오프라인 상태에서는 물품을 등록할 수 없습니다.");
      return;
    }

    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => createSupplyRequestAction({
        itemName,
        quantityNote: quantityNote.trim() || null,
        urgency,
      }));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      const savedUrgency = urgency;
      setItemName("");
      setQuantityNote("");
      setUrgency("NORMAL");
      onSuccess(
        savedUrgency === "URGENT"
          ? "긴급 필요 물품을 등록했어요 (#오픈-마감 알림 전송)."
          : "필요 물품을 등록했어요.",
      );
      onClose();
    });
  }

  return (
    <div
      className="sheet-overlay z-50 flex items-end justify-center bg-black/70 p-0 md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-supply-title"
    >
      <div className="sheet-scroll max-h-[88%] w-full max-w-[460px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-0 shadow-2xl md:rounded-[17px]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              <PackagePlus className="h-3 w-3 text-accent-amber" aria-hidden="true" />
              3초 필요 물품 등록
            </span>
            <h2
              id="quick-supply-title"
              className="mt-2 text-xl font-extrabold tracking-tight text-ink-primary"
            >
              필요 물품 등록
            </h2>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="닫기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted hover:text-ink-primary"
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

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-ink-primary">
              물품명 <span className="text-status-rose">*</span>
            </span>
            <input
              type="text"
              required
              minLength={1}
              maxLength={60}
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              placeholder="예: 탄산수 1박스, 키친타올, 레몬"
              className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-ink-primary">
              수량 · 규격 메모 (선택)
            </span>
            <input
              type="text"
              maxLength={80}
              value={quantityNote}
              onChange={(e) => setQuantityNote(e.target.value)}
              placeholder="예: 500ml 24입 / 오늘 저녁 영업 전 필요"
              className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
            />
          </label>

          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-ink-primary">긴급도</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setUrgency("NORMAL")}
                className={`min-h-[42px] rounded-[9px] border text-xs font-bold transition-colors ${
                  urgency === "NORMAL"
                    ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                    : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                }`}
              >
                보통
              </button>
              <button
                type="button"
                onClick={() => setUrgency("URGENT")}
                className={`min-h-[42px] rounded-[9px] border text-xs font-bold transition-colors ${
                  urgency === "URGENT"
                    ? "border-[#b56657] bg-[#46332f] text-status-rose"
                    : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                }`}
              >
                긴급 (즉시 알림)
              </button>
            </div>
            {urgency === "URGENT" && (
              <p className="text-[11px] text-status-rose">
                긴급 물품은 등록 즉시 관리자 디스코드 #오픈-마감 채널로 알림이 전송됩니다.
              </p>
            )}
          </div>

          <div className="sheet-actions sheet-actions-end">
            <button
              type="submit"
              disabled={isPending || itemName.trim().length === 0}
              className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isPending ? "등록 중…" : "필요 물품 등록"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
