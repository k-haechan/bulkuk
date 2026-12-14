"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, UserX, X } from "lucide-react";
import { markShiftAbsentAction } from "@/app/actions/operations";
import { runAction } from "@/lib/actions/run-action";
import { formatBusinessDateKr } from "@/lib/time/format";

export interface MarkAbsentTarget {
  shiftId: string;
  staffName: string;
  businessDate: string;
  scheduledLabel: string;
}

interface MarkAbsentSheetProps {
  target: MarkAbsentTarget | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const ABSENT_CHIPS = [
  "당일 병가 · 휴무",
  "일정 취소 (영업 한산)",
  "대타 미배정 결근",
  "개인 사유 미출근",
];

export function MarkAbsentSheet({
  target,
  onClose,
  onSuccess,
}: MarkAbsentSheetProps) {
  const [note, setNote] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!target) return null;

  function handleClose() {
    if (isPending) return;
    setNote("");
    setErrorMsg(null);
    onClose();
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!target || isPending) return;
    const trimmed = note.trim();
    if (!trimmed) {
      setErrorMsg("미근무 사유를 입력해 주세요.");
      return;
    }
    setErrorMsg(null);

    startTransition(async () => {
      const res = await runAction(() => markShiftAbsentAction({
        shiftId: target.shiftId,
        absentNote: trimmed,
      }));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setNote("");
      onSuccess(`${target.staffName}님의 근무 일정을 미근무 처리했어요.`);
      onClose();
    });
  }

  return (
    <div
      className="sheet-overlay z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mark-absent-title"
    >
      <div className="sheet-scroll max-h-[88%] w-full max-w-[460px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-0 shadow-2xl md:rounded-[17px]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#46332f] px-2 py-0.5 text-[11px] font-semibold text-status-rose">
              <UserX className="h-3 w-3" aria-hidden="true" />
              미출근 예정자 · 미근무(결근/취소) 처리
            </span>
            <h2
              id="mark-absent-title"
              className="mt-2 text-lg font-extrabold tracking-tight text-ink-primary"
            >
              {target.staffName} · {formatBusinessDateKr(target.businessDate)}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              예정 근무: {target.scheduledLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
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

          <div className="space-y-2">
            <span className="text-xs font-semibold text-ink-primary">
              미근무 사유 <span className="text-status-rose">*</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {ABSENT_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setNote(chip)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    note === chip
                      ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                      : "border-[#454a40] bg-[#1a1d19] text-ink-muted hover:text-ink-primary"
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
            <input
              type="text"
              required
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="미근무(결근 또는 일정 취소) 사유를 입력해 주세요"
              className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
            />
          </div>

          <div className="sheet-actions sheet-actions-end">
            <button
              type="submit"
              disabled={isPending || note.trim().length === 0}
              className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isPending ? "처리 중…" : "미근무 처리 완료하기"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
