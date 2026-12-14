"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, Clock, X } from "lucide-react";
import { adjustAttendanceAction } from "@/app/actions/operations";
import { runAction } from "@/lib/actions/run-action";
import {
  resolveDefaultClockIn,
  resolveDefaultClockOut,
} from "@/lib/operations/adjust-defaults";
import type { ShiftTimeDefaults } from "@/lib/shifts/time-range";
import { buildKstTimestamp, formatBusinessDateKr } from "@/lib/time/format";

export interface AdjustAttendanceTarget {
  targetProfileId: string;
  targetName: string;
  businessDate: string;
  payType: "HOURLY" | "MONTHLY";
  defaultBreakMinutes: number;
  existingClockInAt: string | null;
  existingClockOutAt: string | null;
  existingBreakMinutes: number | null;
  /**
   * `COMPLETED_CORRECTION`은 출퇴근이 모두 기록된 근태를 고친다. `FULL_ENTRY`는 근태 기록이
   * 없어 근무 예정 시각을 채워 둔 경우라 휴게만 바꿔도 새 기록을 만든다.
   * `VOID_RECOVERY`는 오픈 없는 날 미근무로 확인한 기록을 실제 근무로 되돌린다(#64).
   */
  mode:
    | "CLOCK_OUT_ONLY"
    | "FULL_ENTRY"
    | "COMPLETED_CORRECTION"
    | "NO_OPEN_RESOLUTION"
    | "VOID_RECOVERY";
  /** `VOID_RECOVERY`에서 보여 줄, 미근무로 확인할 때 남긴 사유. */
  voidReason?: string | null;
}

interface AdjustAttendanceSheetProps {
  target: AdjustAttendanceTarget | null;
  /** 기록도 근무 예정 시각도 없을 때 채워 둘 매장 기본 근무 시간(#47). */
  shiftTimeDefaults: ShiftTimeDefaults;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const REASON_CHIPS = [
  "퇴근 체크 누락",
  "GPS 실내 오류",
  "기기 배터리 방전",
  "현장 확인 후 보정",
];

const VOID_REASON_CHIPS = [
  "매장 휴무 · 미근무 오작동",
  "출근 취소 · 실제 미근무",
];

const RECOVERY_REASON_CHIPS = [
  "미근무 처리 착오",
  "실제 근무 확인",
  "현장 확인 후 보정",
];

export function AdjustAttendanceSheet({
  target,
  shiftTimeDefaults,
  onClose,
  onSuccess,
}: AdjustAttendanceSheetProps) {
  if (!target) return null;

  return (
    <AdjustAttendanceSheetInner
      key={`${target.targetProfileId}-${target.businessDate}-${target.mode}`}
      target={target}
      shiftTimeDefaults={shiftTimeDefaults}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

function AdjustAttendanceSheetInner({
  target,
  shiftTimeDefaults,
  onClose,
  onSuccess,
}: {
  target: AdjustAttendanceTarget;
  shiftTimeDefaults: ShiftTimeDefaults;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  // 채워 둘 시각의 우선순위: 실제 기록 > 근무 예정 시각 > 매장 기본 근무 시간(#47).
  // 시트를 열 때 한 번만 정한다. 열려 있는 동안 값이 바뀌면 "휴게만 고쳤는지" 판단이 흔들린다.
  const [initialIn] = useState(() =>
    resolveDefaultClockIn({
      businessDate: target.businessDate,
      existingClockInAt: target.existingClockInAt,
      shiftTimeDefaults,
    }),
  );
  // 채워 둘 퇴근 시각이 아직 오지 않은 시각이면 서버가 거부하므로 현재 시각으로 바꾼다.
  const [initialOut] = useState(() =>
    resolveDefaultClockOut({
      businessDate: target.businessDate,
      existingClockOutAt: target.existingClockOutAt,
      // 예정 시각을 채운 `FULL_ENTRY`의 값은 기록된 출근이 아니지만, 그때는 퇴근 예정 시각도
      // 함께 넘어와 이 값을 쓰지 않는다.
      existingClockInAt: target.existingClockInAt,
      shiftTimeDefaults,
      now: new Date(),
    }),
  );

  const [resolution, setResolution] = useState<"WORKED" | "VOID">("WORKED");
  const [clockInHhmm, setClockInHhmm] = useState(initialIn.hhmm);
  const [clockInNextDay, setClockInNextDay] = useState(initialIn.nextDay);
  const [clockOutHhmm, setClockOutHhmm] = useState(initialOut.hhmm);
  const [clockOutNextDay, setClockOutNextDay] = useState(initialOut.nextDay);
  const initialBreakMinutes =
    target.existingBreakMinutes ?? target.defaultBreakMinutes ?? 0;
  const [breakMinutes, setBreakMinutes] = useState<string>(
    String(initialBreakMinutes),
  );
  const [reason, setReason] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const isRecovery = target.mode === "VOID_RECOVERY";
  // 복구도 오픈 없는 날 확인과 같은 서버 경로를 쓰며, 결과는 항상 실제 근무(WORKED)다.
  const isNoOpen = target.mode === "NO_OPEN_RESOLUTION" || isRecovery;
  const needsTimes = !isNoOpen || resolution === "WORKED";
  const showBreakInput = target.payType === "HOURLY" && needsTimes;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setErrorMsg("보정 사유를 입력해 주세요.");
      return;
    }

    let clockInIso: string | null = null;
    let clockOutIso: string | null = null;
    let parsedBreak: number | null = null;

    if (needsTimes) {
      clockInIso =
        target.mode === "CLOCK_OUT_ONLY" && target.existingClockInAt
          ? target.existingClockInAt
          : buildKstTimestamp(target.businessDate, clockInHhmm, clockInNextDay);
      clockOutIso = buildKstTimestamp(
        target.businessDate,
        clockOutHhmm,
        clockOutNextDay,
      );

      if (!clockInIso || !clockOutIso) {
        setErrorMsg("출근 및 퇴근 시각(HH:MM)을 올바르게 입력해 주세요.");
        return;
      }

      if (new Date(clockOutIso).getTime() <= new Date(clockInIso).getTime()) {
        setErrorMsg(
          "퇴근 시각은 출근 시각보다 늦어야 합니다. 자정 이후 퇴근이라면 '익일(새벽)'을 체크해 주세요.",
        );
        return;
      }

      if (showBreakInput) {
        const num = Number(breakMinutes);
        if (!Number.isInteger(num) || num < 0) {
          setErrorMsg("휴게시간은 0 이상의 정수로 입력해 주세요.");
          return;
        }
        const diffMinutes = Math.floor(
          (new Date(clockOutIso).getTime() - new Date(clockInIso).getTime()) /
            60000,
        );
        if (num > diffMinutes) {
          setErrorMsg("휴게시간은 총 근무시간을 넘을 수 없습니다.");
          return;
        }
        parsedBreak = num;
      }
    }

    // 완료 근태에서 출퇴근 입력은 그대로 두고 휴게만 바꾸면 휴게만 고친다. 서버는 기록된
    // 출퇴근 시각과 상태를 그대로 두고 보정자·시각·사유만 남긴다. (ADR-0012 결정 6 · #64)
    const isBreakOnly =
      target.mode === "COMPLETED_CORRECTION" &&
      parsedBreak !== null &&
      parsedBreak !== initialBreakMinutes &&
      clockInHhmm === initialIn.hhmm &&
      clockInNextDay === initialIn.nextDay &&
      clockOutHhmm === initialOut.hhmm &&
      clockOutNextDay === initialOut.nextDay;
    const input: Parameters<typeof adjustAttendanceAction>[0] = isBreakOnly
      ? {
          targetProfileId: target.targetProfileId,
          businessDate: target.businessDate,
          breakMinutes: parsedBreak,
          reason: trimmedReason,
          breakOnly: true,
        }
      : {
          targetProfileId: target.targetProfileId,
          businessDate: target.businessDate,
          clockInAt: clockInIso,
          clockOutAt: clockOutIso,
          breakMinutes: showBreakInput ? parsedBreak : null,
          reason: trimmedReason,
          noOpenResolution: isNoOpen ? resolution : null,
        };

    startTransition(async () => {
      const res = await runAction(() => adjustAttendanceAction(input));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      onSuccess(
        isRecovery
          ? `${target.targetName}님의 미근무 기록을 실제 근무로 복구했어요.`
          : isNoOpen && resolution === "VOID"
            ? `${target.targetName}님의 미연결 출근 기록을 미근무(무효) 처리했어요.`
            : `${target.targetName}님의 출퇴근 기록을 보정했어요.`,
      );
      onClose();
    });
  }

  return (
    <div
      className="sheet-overlay z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adjust-attendance-title"
    >
      <div className="sheet-scroll max-h-[88%] w-full max-w-[480px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-0 shadow-2xl md:rounded-[17px]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              <Clock className="h-3 w-3 text-accent-amber" aria-hidden="true" />
              관리자 근태 보정 · 감사 로그 기록
            </span>
            <h2
              id="adjust-attendance-title"
              className="mt-2 text-lg font-extrabold tracking-tight text-ink-primary"
            >
              {target.targetName} · {formatBusinessDateKr(target.businessDate)}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => !isPending && onClose()}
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
              className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs leading-relaxed text-status-rose"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isRecovery && (
            <div className="space-y-1 rounded-[10px] border border-[#6b5732] bg-[#2b2519] p-3 text-xs leading-relaxed text-ink-muted">
              <p className="font-bold text-status-gold">
                미근무로 확인한 기록을 실제 근무로 복구합니다
              </p>
              <p>
                실제 출퇴근 시각을 확인해 저장하면 이 영업일 근무가 급여에
                반영됩니다.
              </p>
              {target.voidReason && (
                <p className="break-words">미근무 확인 사유: {target.voidReason}</p>
              )}
            </div>
          )}

          {isNoOpen && !isRecovery && (
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-ink-primary">
                오픈 없이 지난 출근 기록 처리
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setResolution("WORKED")}
                  className={`min-h-[42px] rounded-[9px] border text-xs font-bold transition-colors ${
                    resolution === "WORKED"
                      ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                      : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                  }`}
                >
                  실제 근무 확정
                </button>
                <button
                  type="button"
                  onClick={() => setResolution("VOID")}
                  className={`min-h-[42px] rounded-[9px] border text-xs font-bold transition-colors ${
                    resolution === "VOID"
                      ? "border-[#b56657] bg-[#46332f] text-status-rose"
                      : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                  }`}
                >
                  미근무 · 무효 처리
                </button>
              </div>
            </div>
          )}

          {needsTimes && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 rounded-[11px] border border-border-line bg-bg-surface p-3">
                <label className="block text-xs font-semibold text-ink-primary">
                  출근 시각 (KST)
                </label>
                {target.mode === "CLOCK_OUT_ONLY" && target.existingClockInAt ? (
                  <p className="pt-1 text-base font-bold tabular-nums text-ink-primary">
                    {initialIn.hhmm}{" "}
                    <span className="text-xs font-normal text-ink-muted">
                      (기존 출근 유지)
                    </span>
                  </p>
                ) : (
                  <>
                    <input
                      type="time"
                      required
                      value={clockInHhmm}
                      onChange={(e) => setClockInHhmm(e.target.value)}
                      className="min-h-[42px] w-full rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
                    />
                    <label className="mt-1.5 flex items-center gap-2 text-[11px] text-ink-muted">
                      <input
                        type="checkbox"
                        checked={clockInNextDay}
                        onChange={(e) => setClockInNextDay(e.target.checked)}
                        className="h-4 w-4 rounded accent-accent-amber"
                      />
                      익일(새벽 00:00~05:59)
                    </label>
                  </>
                )}
              </div>

              <div className="space-y-1.5 rounded-[11px] border border-border-line bg-bg-surface p-3">
                <label className="block text-xs font-semibold text-ink-primary">
                  퇴근 시각 (KST) <span className="text-status-rose">*</span>
                </label>
                <input
                  type="time"
                  required
                  value={clockOutHhmm}
                  onChange={(e) => setClockOutHhmm(e.target.value)}
                  className="min-h-[42px] w-full rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
                />
                <label className="mt-1.5 flex items-center gap-2 text-[11px] text-ink-muted">
                  <input
                    type="checkbox"
                    checked={clockOutNextDay}
                    onChange={(e) => setClockOutNextDay(e.target.checked)}
                    className="h-4 w-4 rounded accent-accent-amber"
                  />
                  익일(새벽 마감)
                </label>
              </div>
            </div>
          )}

          {showBreakInput && (
            <div className="space-y-2 rounded-[11px] border border-border-line bg-bg-surface p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-primary">
                  실제 휴게시간 (분 · 시급제)
                </span>
                <div className="flex gap-1.5">
                  {[0, 30, 60].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setBreakMinutes(String(preset))}
                      className={`rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums ${
                        Number(breakMinutes) === preset
                          ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                          : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                      }`}
                    >
                      {preset}분
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                min={0}
                max={720}
                step={1}
                required
                value={breakMinutes}
                onChange={(e) => setBreakMinutes(e.target.value)}
                className="min-h-[42px] w-full rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
              />
            </div>
          )}

          <div className="space-y-2">
            <span className="text-xs font-semibold text-ink-primary">
              보정 사유 <span className="text-status-rose">*</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(isRecovery
                ? RECOVERY_REASON_CHIPS
                : isNoOpen && resolution === "VOID"
                  ? VOID_REASON_CHIPS
                  : REASON_CHIPS
              ).map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setReason(chip)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    reason === chip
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
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                isRecovery
                  ? "예: 미근무로 잘못 처리해 실제 근무로 복구"
                  : "예: 퇴근 체크 누락으로 현장 확인 후 직접 기입"
              }
              className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
            />
          </div>

          <div className="sheet-actions sheet-actions-end">
            <button
              type="submit"
              disabled={isPending || reason.trim().length === 0}
              className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isPending
                ? "저장 중…"
                : isRecovery
                  ? "실제 근무로 복구하기"
                  : isNoOpen && resolution === "VOID"
                    ? "미근무(무효)로 확정하기"
                    : "보정 기록 저장하기"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
