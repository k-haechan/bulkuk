"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  LocateFixed,
  Lock,
  Moon,
  PackagePlus,
} from "lucide-react";
import { closeStoreAction } from "@/app/actions/operations";
import { runAction } from "@/lib/actions/run-action";
import {
  AdjustAttendanceSheet,
  type AdjustAttendanceTarget,
} from "@/components/operations/AdjustAttendanceSheet";
import {
  MarkAbsentSheet,
  type MarkAbsentTarget,
} from "@/components/operations/MarkAbsentSheet";
import type { OperationManualItem } from "@/components/operations/OperationsClient";
import { QuickSupplySheet } from "@/components/supplies/QuickSupplySheet";
import type { UserRole } from "@/types/auth";
import { measureHighAccuracyGps, type BrowserGpsFix } from "@/lib/gps/browser";
import { breakInputKey } from "@/lib/operations/break-minutes";
import {
  evaluateCloseReadiness,
  findSelfOpenRow,
  runCloseAttempt,
  type CloseAttemptFailure,
  type CloseSubmissionInput,
} from "@/lib/operations/close-submission";
import {
  HANDOVER_MEMO_MAX_LENGTH,
  clearAwayCloseFailure,
  clearDraftBreakInputs,
  formatAwayCloseFailure,
  pruneCloseWizardDraft,
  recordAwayCloseFailure,
  setDraftBreakInput,
  setDraftManualChecked,
} from "@/lib/operations/close-wizard-draft";
import { useCloseWizardDraft } from "@/lib/operations/use-close-wizard-draft";
import type { ShiftTimeDefaults } from "@/lib/shifts/time-range";
import { formatBusinessDateKr, formatKstTime } from "@/lib/time/format";

export interface CloseWorkerRow {
  key: string;
  profileId: string;
  staffName: string;
  role: UserRole;
  payType: "HOURLY" | "MONTHLY";
  defaultBreakMinutes: number;
  attendanceId: string | null;
  clockInAt: string | null;
  clockOutAt: string | null;
  attendanceStatus: "NORMAL" | "ADJUSTED" | null;
  breakMinutes: number | null;
  shiftId: string | null;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  isAbsent: boolean;
  absentNote: string | null;
}

interface CloseWizardClientProps {
  actorProfileId: string;
  actorRole: UserRole;
  storeName: string;
  allowedRadiusM: number;
  operationId: string;
  businessDate: string;
  openedAt: string;
  openedByName: string;
  isPayrollLocked: boolean;
  /** 근태 보정 창에 채워 둘 매장 기본 근무 시간(#47). */
  shiftTimeDefaults: ShiftTimeDefaults;
  workerRows: CloseWorkerRow[];
  closeManuals: OperationManualItem[];
  pendingSuppliesCount: number;
  urgentSuppliesCount: number;
}

export function CloseWizardClient({
  actorProfileId,
  actorRole,
  storeName,
  allowedRadiusM,
  operationId,
  businessDate,
  openedAt,
  openedByName,
  isPayrollLocked,
  shiftTimeDefaults,
  workerRows,
  closeManuals,
  pendingSuppliesCount,
  urgentSuppliesCount,
}: CloseWizardClientProps) {
  const router = useRouter();
  // Where this wizard is shown (/operations/close): a close attempt that fails
  // after the screen was left brings the user back here.
  const wizardPath = usePathname();

  // Every input of the wizard lives in a per-operation session draft, so it
  // survives leaving the screen (supply list, bottom tabs) and coming back. The
  // progress of the close attempt lives next to it for the same reason: the
  // attempt goes on after the screen is left.
  const {
    draft: storedDraft,
    updateDraft,
    readLatestDraft,
    submissionPhase,
    readSubmissionPhase,
    setSubmissionPhase,
    sealClosedDraft,
    isWizardOpen,
  } = useCloseWizardDraft(actorProfileId, operationId);

  const draftScope = useMemo(
    () => ({
      breakKeys: workerRows.map((row) => breakInputKey(row)),
      manualIds: closeManuals.map((manual) => manual.id),
    }),
    [closeManuals, workerRows],
  );
  const draft = useMemo(
    () => pruneCloseWizardDraft(storedDraft, draftScope),
    [draftScope, storedDraft],
  );

  const screen = useMemo(
    () => ({
      operationId,
      actorProfileId,
      actorRole,
      isPayrollLocked,
      workerRows,
      closeManuals,
      draftScope,
    }),
    [
      actorProfileId,
      actorRole,
      closeManuals,
      draftScope,
      isPayrollLocked,
      operationId,
      workerRows,
    ],
  );
  const readiness = useMemo(
    () => evaluateCloseReadiness({ ...screen, draft }),
    [draft, screen],
  );

  // The final submit reads the screen again after the GPS measurement; the ref
  // gives that code the props of the latest render instead of the tapped one.
  // Once the screen is left it keeps the last props, which is all there is to
  // know about the attendance and manuals; the inputs come from the draft store.
  const screenRef = useRef(screen);
  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  const selfOpenRow = useMemo(
    () => findSelfOpenRow(workerRows, actorProfileId, actorRole),
    [actorProfileId, actorRole, workerRows],
  );

  const {
    clockOutSelf,
    breakInputs,
    attendanceConfirmed,
    handoverMemo,
    noHandoverIssue,
  } = draft;
  const checkedManualIds = useMemo(
    () => new Set(draft.checkedManualIds),
    [draft.checkedManualIds],
  );
  const { isSelfCovered, unresolvedCount, canProceedToStep2, canSubmitClose } =
    readiness;
  const missingRequiredCloseCount = readiness.missingRequiredManualCount;

  // A restored STEP 2 is only shown while STEP 1 still holds.
  const step: 1 | 2 = draft.step === 2 && canProceedToStep2 ? 2 : 1;

  useEffect(() => {
    // Without this, resolving the last blocker in STEP 1 would jump the screen
    // to a STEP 2 that was stored before the blocker appeared.
    if (storedDraft.step === 2 && !canProceedToStep2) {
      updateDraft((current) => ({ ...current, step: 1 }));
    }
  }, [canProceedToStep2, storedDraft.step, updateDraft]);

  const [expandedManualIds, setExpandedManualIds] = useState<
    Record<string, boolean>
  >({});

  // Modals & status
  const [adjustTarget, setAdjustTarget] =
    useState<AdjustAttendanceTarget | null>(null);
  const [absentTarget, setAbsentTarget] = useState<MarkAbsentTarget | null>(
    null,
  );
  const [showSupplySheet, setShowSupplySheet] = useState(false);
  // A fix too coarse to use without asking; the user decides in the panel.
  const [lowAccuracyFix, setLowAccuracyFix] = useState<BrowserGpsFix | null>(
    null,
  );
  const [toast, setToast] = useState<string | null>(null);
  // A new object per error, so the same message shown twice scrolls twice.
  const [error, setError] = useState<{ message: string } | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(false);

  // "closed" keeps the screen locked while it is being left for /operations.
  const isSubmitting =
    submissionPhase === "submitting" || submissionPhase === "closed";
  const isMeasuringGps = submissionPhase === "measuring";

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // A close attempt that failed after the screen was left waits in the draft,
  // and the user is brought back here to see it. It is shown once: moved into
  // this screen's error and removed from the draft, so it does not come back on
  // the next visit or reload.
  const { awayFailure } = storedDraft;
  const [shownAwayFailure, setShownAwayFailure] = useState<string | null>(null);
  if (awayFailure !== shownAwayFailure) {
    // Adjusting state while rendering: the draft is an external store, and the
    // error has to be on screen in the same paint that restores STEP 2.
    setShownAwayFailure(awayFailure);
    if (awayFailure !== null) {
      setError({ message: formatAwayCloseFailure(awayFailure) });
    }
  }
  useEffect(() => {
    if (awayFailure !== null) updateDraft(clearAwayCloseFailure);
  }, [awayFailure, updateDraft]);

  useEffect(() => {
    if (!error) return;
    // The alert sits next to what was tapped; long lists still need the scroll.
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    errorRef.current?.scrollIntoView({
      block: "center",
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [error]);

  const sortedWorkers = useMemo(() => {
    function getPriority(row: CloseWorkerRow): number {
      const isCoveredSelfRow = isSelfCovered && row.profileId === actorProfileId;
      const isUnclosed = Boolean(row.clockInAt) && !row.clockOutAt;
      if (isUnclosed && !isCoveredSelfRow) return 0; // 퇴근 미체크
      if (!row.clockInAt && row.shiftId && !row.isAbsent) return 1; // 미출근 예정자
      if (isUnclosed && isCoveredSelfRow) return 2; // 매니저 본인 동시 퇴근 예정
      if (row.clockInAt && row.clockOutAt) return 3; // 완료 근태
      return 4; // 미근무 처리됨
    }
    return [...workerRows].sort((a, b) => getPriority(a) - getPriority(b));
  }, [actorProfileId, isSelfCovered, workerRows]);

  const requiredCloseManuals = closeManuals.filter((m) => m.isRequired);

  /** Moving between steps by hand also dismisses the error of the last attempt. */
  function setStep(next: 1 | 2) {
    setError(null);
    updateDraft((current) => ({ ...current, step: next }));
  }

  function getBreakValue(row: CloseWorkerRow): string {
    const edited = breakInputs[breakInputKey(row)];
    if (edited !== undefined) return edited;
    return String(row.breakMinutes ?? row.defaultBreakMinutes ?? 0);
  }

  function setBreakValue(row: CloseWorkerRow, value: string) {
    updateDraft((current) =>
      setDraftBreakInput(current, breakInputKey(row), value),
    );
  }

  function showToastAndRefresh(message: string) {
    setToast(message);
    router.refresh();
  }

  /** The screen as it is now: latest props and the latest stored draft. */
  function readSubmissionInput(): CloseSubmissionInput {
    const { draftScope: scope, ...latest } = screenRef.current;
    return { ...latest, draft: pruneCloseWizardDraft(readLatestDraft(), scope) };
  }

  function showCloseFailure(failure: CloseAttemptFailure) {
    if (failure.kind === "low_accuracy") {
      setLowAccuracyFix(failure.fix);
      return;
    }
    if (failure.backToStep1) {
      // The alert is rendered and scrolled to in STEP 1, where the value is.
      updateDraft((current) => ({ ...current, step: 1 }));
    }
    setError({ message: failure.message });
  }

  function handleFinalCloseClick(acceptedFix: BrowserGpsFix | null) {
    // Read from the store, not from this render: neither a double tap nor a
    // wizard opened again while an attempt is running starts a second one.
    if (readSubmissionPhase() !== null) return;
    setError(null);
    setLowAccuracyFix(null);
    updateDraft(clearAwayCloseFailure);

    // The tap is the decision to close: the attempt runs to its end even when
    // the screen is left meanwhile. From here on only `screen.show` touches
    // this component, and only while it is mounted; the rest goes through the
    // draft store and the router, which outlive it.
    void runCloseAttempt({
      // Edits made while the location is measured are part of the payload:
      // the screen is read again after the measurement.
      readInput: readSubmissionInput,
      measureGps: () => measureHighAccuracyGps(8000),
      acceptedFix,
      submit: (payload) => runAction(() => closeStoreAction(payload)),
      screen: {
        isOnScreen: () => isMountedRef.current,
        show: showCloseFailure,
      },
      store: {
        setPhase: setSubmissionPhase,
        finishClosed: () => {
          // The operation is closed: its draft must not come back.
          sealClosedDraft();
          router.push("/operations");
          router.refresh();
        },
        recordAwayFailure: (failure) =>
          updateDraft((current) => recordAwayCloseFailure(current, failure)),
        isWizardOpen,
        // push, not replace: back returns to the screen the user was taken from.
        openWizard: () => router.push(wizardPath),
      },
    });
  }

  const errorAlert = error ? (
    <div
      ref={errorRef}
      role="alert"
      className="flex items-start gap-2 rounded-[11px] border border-[#6b433b] bg-[#2e201d] p-3.5 text-xs leading-relaxed text-status-rose"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{error.message}</span>
    </div>
  ) : null;

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5 pb-12">
      {/* Top Bar */}
      <header className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/operations"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-ink-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            오픈·마감으로 돌아가기
          </Link>
          <span className="rounded-md bg-[#33362f] px-2.5 py-1 text-[11px] font-semibold text-ink-muted tabular-nums">
            {formatBusinessDateKr(businessDate)} · {formatKstTime(openedAt)} 오픈 (
            {openedByName})
          </span>
        </div>

        <div>
          <p className="text-xs font-semibold text-accent-amber">{storeName}</p>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-ink-primary">
            관리자 일일 마감
          </h1>
        </div>

        {/* 2-Step Wizard Bar */}
        <div className="grid grid-cols-2 gap-2 rounded-[13px] border border-border-line bg-bg-surface p-1.5">
          <button
            type="button"
            disabled={isSubmitting || isMeasuringGps}
            onClick={() => setStep(1)}
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-[9px] px-3 text-xs font-extrabold transition-colors disabled:cursor-not-allowed ${
              step === 1
                ? "bg-accent-amber text-accent-amber-ink"
                : "text-ink-primary hover:bg-bg-elevated"
            }`}
          >
            <span>STEP 1 · 출퇴근 확인</span>
            {unresolvedCount > 0 ? (
              <span className="rounded-full bg-[#46332f] px-1.5 py-0.5 text-[10px] text-status-rose tabular-nums">
                미해결 {unresolvedCount}
              </span>
            ) : attendanceConfirmed ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : null}
          </button>

          <button
            type="button"
            disabled={!canProceedToStep2}
            onClick={() => canProceedToStep2 && setStep(2)}
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-[9px] px-3 text-xs font-extrabold transition-colors ${
              step === 2
                ? "bg-accent-amber text-accent-amber-ink"
                : canProceedToStep2
                  ? "text-ink-primary hover:bg-bg-elevated"
                  : "cursor-not-allowed text-ink-muted opacity-50"
            }`}
          >
            {!canProceedToStep2 && <Lock className="h-3.5 w-3.5" />}
            <span>STEP 2 · 매뉴얼 · 전달</span>
          </button>
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-[11px] border border-[#3d6347] bg-[#1e2d22] px-4 py-3 text-xs font-semibold text-status-green"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-ink-muted hover:text-ink-primary"
          >
            닫기
          </button>
        </div>
      )}

      {/* Payroll Locked Warning */}
      {isPayrollLocked && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[12px] border border-[#6b433b] bg-[#2e201d] p-4 text-xs leading-relaxed text-status-rose"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-bold">급여 확정 월 잠금 (409 PAYROLL_LOCKED)</p>
            <p className="mt-1 text-ink-muted">
              {businessDate.slice(0, 7)} 정산월은 이미 급여가 확정되어 근태 보정,
              미근무 처리 및 마감을 변경할 수 없습니다.
            </p>
          </div>
        </div>
      )}

      {/* Error (STEP 2 shows it next to the submit button instead) */}
      {step === 1 && errorAlert}

      {/* ================= STEP 1: ATTENDANCE VERIFICATION ================= */}
      {step === 1 && (
        <section className="space-y-4">
          {/* MANAGER Solo-Close Self Clock-Out Card */}
          {selfOpenRow && (
            <div className="rounded-[14px] border border-[#6b5732] bg-[#272219] p-4">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  disabled={isPayrollLocked}
                  checked={clockOutSelf}
                  onChange={(e) => {
                    const { checked } = e.target;
                    updateDraft((current) => ({
                      ...current,
                      clockOutSelf: checked,
                    }));
                  }}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded accent-accent-amber"
                />
                <div className="space-y-1">
                  <p className="text-sm font-extrabold text-[#ffd283]">
                    마감 완료 시 내 퇴근 동시 체크 (GPS {allowedRadiusM}m 검증 ·
                    NORMAL)
                  </p>
                  <p className="text-xs leading-relaxed text-ink-muted">
                    매니저 단독 마감 시 본인 출근({formatKstTime(selfOpenRow.clockInAt ?? "")}
                    )을 강제 보정하지 않고 최종 마감 제출 시점에 GPS 검증과 함께
                    정상 퇴근으로 동시 처리합니다.
                  </p>
                </div>
              </label>

              {clockOutSelf && selfOpenRow.payType === "HOURLY" && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#4b3e26] pt-3">
                  <span className="text-xs font-semibold text-ink-primary">
                    내 실제 휴게시간 (분 · 시급제)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {[0, 30, 60].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBreakValue(selfOpenRow, String(preset))}
                        className={`rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums ${
                          Number(getBreakValue(selfOpenRow)) === preset
                            ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                            : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                        }`}
                      >
                        {preset}분
                      </button>
                    ))}
                    <input
                      type="number"
                      min={0}
                      max={720}
                      value={getBreakValue(selfOpenRow)}
                      onChange={(e) => setBreakValue(selfOpenRow, e.target.value)}
                      aria-label="내 휴게시간(분)"
                      className="h-8 w-16 rounded-md border border-[#454a40] bg-[#1a1d19] px-2 text-right text-xs tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Worker Rows Card */}
          <div className="rounded-[15px] border border-border-line bg-bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-ink-primary">
                  당일 근무자 출퇴근 · 휴게시간 확인
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  사장님(OWNER) 계정은 자동 제외되며, 미해결 건이 최상단에 표시됩니다.
                </p>
              </div>
              {unresolvedCount > 0 ? (
                <span className="rounded-md bg-[#46332f] px-2.5 py-1 text-xs font-bold text-status-rose tabular-nums">
                  미해결 {unresolvedCount}건 남음
                </span>
              ) : (
                <span className="rounded-md bg-[#2e4033] px-2.5 py-1 text-xs font-bold text-status-green">
                  미해결 0건
                </span>
              )}
            </div>

            {sortedWorkers.length === 0 ? (
              <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-4 text-xs text-ink-muted">
                이 영업일에 기록된 직원 근무 일정 또는 출퇴근 내역이 없습니다.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {sortedWorkers.map((row) => {
                  const isCoveredSelfRow =
                    isSelfCovered && row.profileId === actorProfileId;
                  const isUnclosed = Boolean(row.clockInAt) && !row.clockOutAt;
                  const isMissingShift =
                    !row.clockInAt && Boolean(row.shiftId) && !row.isAbsent;
                  const isCompleted = Boolean(row.clockInAt && row.clockOutAt);

                  return (
                    <li
                      key={row.key}
                      className={`rounded-[12px] border p-4 ${
                        isUnclosed && !isCoveredSelfRow
                          ? "border-[#6b433b] bg-[#2a1f1d]"
                          : isMissingShift
                            ? "border-[#6b5732] bg-[#292318]"
                            : "border-border-line bg-bg-elevated"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-ink-primary">
                              {row.staffName}
                            </span>
                            <span className="rounded bg-[#33362f] px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                              {row.payType === "MONTHLY" ? "월급제" : "시급제"}
                            </span>
                            {isUnclosed && !isCoveredSelfRow && (
                              <span className="rounded bg-[#46332f] px-2 py-0.5 text-[11px] font-bold text-status-rose">
                                퇴근 미체크
                              </span>
                            )}
                            {isUnclosed && isCoveredSelfRow && (
                              <span className="rounded bg-[#3c3324] px-2 py-0.5 text-[11px] font-bold text-[#ffd283]">
                                마감 시 동시 퇴근 예정
                              </span>
                            )}
                            {isMissingShift && (
                              <span className="rounded bg-[#473b25] px-2 py-0.5 text-[11px] font-bold text-status-gold">
                                미출근 예정자
                              </span>
                            )}
                            {isCompleted && (
                              <span className="rounded bg-[#2e4033] px-2 py-0.5 text-[11px] font-bold text-status-green">
                                {row.attendanceStatus === "ADJUSTED"
                                  ? "보정 완료"
                                  : "정상 퇴근"}
                              </span>
                            )}
                            {row.isAbsent && (
                              <span className="rounded bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
                                미근무 처리됨
                              </span>
                            )}
                          </div>

                          <p className="mt-1 text-xs tabular-nums text-ink-muted">
                            {row.clockInAt
                              ? `출근 ${formatKstTime(row.clockInAt)} · 퇴근 ${
                                  row.clockOutAt
                                    ? formatKstTime(row.clockOutAt)
                                    : isCoveredSelfRow
                                      ? "마감 시 자동 기록"
                                      : "미체크"
                                }`
                              : row.scheduledStartAt && row.scheduledEndAt
                                ? `예정 근무 ${formatKstTime(row.scheduledStartAt)} – ${formatKstTime(row.scheduledEndAt)}`
                                : "근무 기록"}
                            {row.isAbsent && row.absentNote
                              ? ` · 사유: ${row.absentNote}`
                              : ""}
                          </p>
                        </div>

                        {/* Row Action Buttons */}
                        <div className="flex flex-wrap items-center gap-2">
                          {isUnclosed && !isCoveredSelfRow && (
                            <button
                              type="button"
                              disabled={isPayrollLocked}
                              onClick={() =>
                                setAdjustTarget({
                                  targetProfileId: row.profileId,
                                  targetName: row.staffName,
                                  businessDate,
                                  payType: row.payType,
                                  defaultBreakMinutes: row.defaultBreakMinutes,
                                  existingClockInAt: row.clockInAt,
                                  existingClockOutAt: null,
                                  existingBreakMinutes: row.breakMinutes,
                                  mode: "CLOCK_OUT_ONLY",
                                })
                              }
                              className="min-h-[36px] rounded-[8px] bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink disabled:opacity-45"
                            >
                              퇴근 시간 직접 기입
                            </button>
                          )}

                          {isMissingShift && row.shiftId && (
                            <>
                              <button
                                type="button"
                                disabled={isPayrollLocked}
                                onClick={() =>
                                  setAdjustTarget({
                                    targetProfileId: row.profileId,
                                    targetName: row.staffName,
                                    businessDate,
                                    payType: row.payType,
                                    defaultBreakMinutes: row.defaultBreakMinutes,
                                    existingClockInAt: row.scheduledStartAt,
                                    existingClockOutAt: row.scheduledEndAt,
                                    existingBreakMinutes: row.defaultBreakMinutes,
                                    mode: "FULL_ENTRY",
                                  })
                                }
                                className="min-h-[36px] rounded-[8px] bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink disabled:opacity-45"
                              >
                                출·퇴근 직접 기입
                              </button>
                              <button
                                type="button"
                                disabled={isPayrollLocked}
                                onClick={() =>
                                  setAbsentTarget({
                                    shiftId: row.shiftId!,
                                    staffName: row.staffName,
                                    businessDate,
                                    scheduledLabel:
                                      row.scheduledStartAt && row.scheduledEndAt
                                        ? `${formatKstTime(row.scheduledStartAt)} – ${formatKstTime(row.scheduledEndAt)}`
                                        : businessDate,
                                  })
                                }
                                className="min-h-[36px] rounded-[8px] border border-[#6b433b] bg-[#362320] px-3 text-xs font-bold text-status-rose disabled:opacity-45"
                              >
                                미근무(결근/취소) 처리
                              </button>
                            </>
                          )}

                          {isCompleted && !isPayrollLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                setAdjustTarget({
                                  targetProfileId: row.profileId,
                                  targetName: row.staffName,
                                  businessDate,
                                  payType: row.payType,
                                  defaultBreakMinutes: row.defaultBreakMinutes,
                                  existingClockInAt: row.clockInAt,
                                  existingClockOutAt: row.clockOutAt,
                                  existingBreakMinutes: row.breakMinutes,
                                  mode: "COMPLETED_CORRECTION",
                                })
                              }
                              className="min-h-[32px] rounded-[7px] border border-[#454a40] bg-[#2a2e27] px-2.5 text-[11px] font-semibold text-ink-muted hover:text-ink-primary"
                            >
                              시각 보정
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Inline Break Minutes for Completed HOURLY Rows */}
                      {isCompleted && row.payType === "HOURLY" && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-line pt-3">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
                            <Clock className="h-3.5 w-3.5 text-accent-amber" />
                            실제 휴게시간 (기본 {row.defaultBreakMinutes}분 프리필)
                          </span>
                          <div className="flex items-center gap-1.5">
                            {[0, 30, 60].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                disabled={isPayrollLocked}
                                onClick={() => setBreakValue(row, String(preset))}
                                className={`rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums ${
                                  Number(getBreakValue(row)) === preset
                                    ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                                    : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                                }`}
                              >
                                {preset}분
                              </button>
                            ))}
                            <input
                              type="number"
                              min={0}
                              max={720}
                              step={1}
                              disabled={isPayrollLocked}
                              value={getBreakValue(row)}
                              onChange={(e) => setBreakValue(row, e.target.value)}
                              aria-label={`${row.staffName} 휴게시간(분)`}
                              className="h-8 w-16 rounded-md border border-[#454a40] bg-[#1a1d19] px-2 text-right text-xs tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none disabled:opacity-50"
                            />
                            <span className="text-[11px] text-ink-muted">분</span>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* STEP 1 Confirmation Checkbox */}
            <label
              className={`mt-5 flex cursor-pointer items-center gap-3 rounded-[11px] border p-3.5 ${
                unresolvedCount > 0 || isPayrollLocked
                  ? "cursor-not-allowed border-border-line bg-[#1a1d19] opacity-55"
                  : "border-[#454a40] bg-[#1a1d19]"
              }`}
            >
              <input
                type="checkbox"
                disabled={unresolvedCount > 0 || isPayrollLocked}
                checked={attendanceConfirmed}
                onChange={(e) => {
                  const { checked } = e.target;
                  updateDraft((current) => ({
                    ...current,
                    attendanceConfirmed: checked,
                  }));
                }}
                className="h-5 w-5 shrink-0 rounded accent-accent-amber"
              />
              <span className="text-sm font-bold text-ink-primary">
                당일 출퇴근 및 시급제 실제 휴게시간 확인을 완료했습니다
              </span>
            </label>

            <div className="mt-4">
              <button
                type="button"
                disabled={!canProceedToStep2}
                onClick={() => setStep(2)}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span>다음 단계 (STEP 2 · 매뉴얼 · 전달)</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* ================= STEP 2: CLOSE MANUALS & HANDOVER ================= */}
      {step === 2 && (
        <section className="space-y-4">
          {/* Pending Supplies Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border-line bg-bg-surface px-4 py-3.5">
            <div>
              <p className="text-xs font-bold text-ink-primary">
                매장 필요 물품 현황 · 미처리{" "}
                <span className="text-accent-amber tabular-nums">
                  {pendingSuppliesCount}건
                </span>
                {urgentSuppliesCount > 0 && (
                  <span className="ml-1.5 rounded bg-[#46332f] px-1.5 py-0.5 text-[11px] text-status-rose tabular-nums">
                    긴급 {urgentSuppliesCount}건
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                마감 중 부족한 소모품이나 재료가 보이면 바로 등록해 주세요.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSupplySheet(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                물품 등록
              </button>
              <Link
                href="/store/supplies"
                className="inline-flex min-h-[36px] items-center rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-semibold text-ink-primary"
              >
                목록
              </Link>
            </div>
          </div>

          {/* Close Manual Checklist */}
          <div className="rounded-[15px] border border-border-line bg-bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-accent-amber" />
                <h2 className="text-base font-extrabold text-ink-primary">
                  마감 매뉴얼 체크리스트
                </h2>
              </div>
              {requiredCloseManuals.length === 0 ? (
                <span className="rounded-md bg-[#2e4033] px-2.5 py-0.5 text-xs font-bold text-status-green">
                  필수 항목 없음
                </span>
              ) : missingRequiredCloseCount > 0 ? (
                <span className="rounded-md bg-[#473b25] px-2.5 py-0.5 text-xs font-bold text-status-gold tabular-nums">
                  필수 {missingRequiredCloseCount}건 남음
                </span>
              ) : (
                <span className="rounded-md bg-[#2e4033] px-2.5 py-0.5 text-xs font-bold text-status-green">
                  필수 전체 완료
                </span>
              )}
            </div>

            {closeManuals.length === 0 ? (
              <p className="mt-3 text-xs text-ink-muted">
                등록된 마감 매뉴얼이 없습니다.
              </p>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {closeManuals.map((manual) => {
                  const checked = checkedManualIds.has(manual.id);
                  const expanded = Boolean(expandedManualIds[manual.id]);
                  return (
                    <li
                      key={manual.id}
                      className={`rounded-[11px] border p-3 ${
                        checked
                          ? "border-[#3c5743] bg-[#1c261f]"
                          : "border-border-line bg-bg-elevated"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          id={`close-manual-${manual.id}`}
                          checked={checked}
                          disabled={isSubmitting}
                          onChange={(e) => {
                            const isChecked = e.target.checked;
                            updateDraft((current) =>
                              setDraftManualChecked(
                                current,
                                manual.id,
                                isChecked,
                              ),
                            );
                          }}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded accent-accent-amber"
                        />
                        <div className="min-w-0 flex-1">
                          <label
                            htmlFor={`close-manual-${manual.id}`}
                            className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-bold text-ink-primary"
                          >
                            <span>{manual.title}</span>
                            {manual.isRequired ? (
                              <span className="rounded bg-[#46332f] px-1.5 py-0.5 text-[10px] font-bold text-status-rose">
                                필수
                              </span>
                            ) : (
                              <span className="rounded bg-[#33362f] px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                                참고
                              </span>
                            )}
                          </label>
                          {expanded && manual.content && (
                            <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-ink-muted">
                              {manual.content}
                            </p>
                          )}
                        </div>
                        {manual.content && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedManualIds((prev) => ({
                                ...prev,
                                [manual.id]: !prev[manual.id],
                              }))
                            }
                            aria-label="세부 가이드 열기/닫기"
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-[#33362f] hover:text-ink-primary"
                          >
                            {expanded ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Closing Handover Memo */}
          <div className="rounded-[15px] border border-border-line bg-bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-ink-primary">
                내일 오픈 전달사항
              </h2>
              <span className="text-xs tabular-nums text-ink-muted">
                {handoverMemo.length} /{" "}
                {HANDOVER_MEMO_MAX_LENGTH.toLocaleString("ko-KR")}자
              </span>
            </div>

            <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-ink-primary">
              <input
                type="checkbox"
                checked={noHandoverIssue}
                disabled={isSubmitting}
                onChange={(e) => {
                  const { checked } = e.target;
                  updateDraft((current) => ({
                    ...current,
                    noHandoverIssue: checked,
                  }));
                }}
                className="h-4 w-4 rounded accent-accent-amber"
              />
              전달할 특이사항 없음
            </label>

            <textarea
              rows={4}
              maxLength={HANDOVER_MEMO_MAX_LENGTH}
              disabled={noHandoverIssue || isSubmitting}
              value={handoverMemo}
              onChange={(e) => {
                const { value } = e.target;
                updateDraft((current) => ({ ...current, handoverMemo: value }));
              }}
              placeholder="내일 오픈 담당자에게 전달할 재고·설비·예약·청소 특이사항을 적어 주세요."
              className="mt-3 w-full rounded-[10px] border border-[#454a40] bg-[#1a1d19] p-3.5 text-sm leading-relaxed text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none disabled:cursor-not-allowed disabled:opacity-45"
            />

            {/* Low accuracy warning for MANAGER solo close */}
            {lowAccuracyFix && (
              <div
                role="alert"
                className="mt-4 space-y-3 rounded-[11px] border border-[#6b5732] bg-[#2c2519] p-3.5"
              >
                <p className="text-xs font-bold text-status-gold">
                  동시 퇴근 GPS 정확도 낮음 (±{Math.round(lowAccuracyFix.accuracy)}m)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleFinalCloseClick(null)}
                    className="min-h-[40px] rounded-[9px] bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink disabled:opacity-45"
                  >
                    다시 측정
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleFinalCloseClick(lowAccuracyFix)}
                    className="min-h-[40px] rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-semibold text-ink-primary disabled:opacity-45"
                  >
                    현재 값으로 마감 시도
                  </button>
                </div>
              </div>
            )}

            {/* Shown where the submit was tapped, not at the top of the screen */}
            {errorAlert && <div className="mt-4">{errorAlert}</div>}

            <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <button
                type="button"
                disabled={isSubmitting || isMeasuringGps}
                onClick={() => setStep(1)}
                className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[10px] border border-[#454a40] bg-[#2a2e27] px-4 text-sm font-bold text-ink-primary hover:bg-[#333830]"
              >
                <ArrowLeft className="h-4 w-4" />
                이전 단계 (STEP 1)
              </button>

              <button
                type="button"
                disabled={!canSubmitClose || isSubmitting || isMeasuringGps}
                onClick={() => handleFinalCloseClick(null)}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45 sm:col-span-2"
              >
                {isMeasuringGps ? (
                  <>
                    <LocateFixed className="h-4 w-4 animate-pulse" />
                    동시 퇴근 GPS 확인 중…
                  </>
                ) : isSubmitting ? (
                  <>
                    <Moon className="h-4 w-4 animate-pulse" />
                    일일 마감 저장 중…
                  </>
                ) : (
                  <>
                    <Moon className="h-4 w-4" />
                    {isSelfCovered
                      ? "일일 마감 + 내 퇴근 완료하기"
                      : "일일 마감 완료하기"}
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Modals */}
      <AdjustAttendanceSheet
        target={adjustTarget}
        shiftTimeDefaults={shiftTimeDefaults}
        onClose={() => setAdjustTarget(null)}
        onSuccess={(message) => {
          if (adjustTarget) {
            // The sheet saved the break itself: drop the inline edit so the row
            // shows the saved value and the close does not send the old one.
            const { targetProfileId } = adjustTarget;
            const matched = workerRows.find(
              (r) => r.profileId === targetProfileId,
            );
            const editedKeys = matched?.attendanceId
              ? [targetProfileId, matched.attendanceId]
              : [targetProfileId];
            updateDraft((current) => clearDraftBreakInputs(current, editedKeys));
          }
          showToastAndRefresh(message);
        }}
      />

      <MarkAbsentSheet
        target={absentTarget}
        onClose={() => setAbsentTarget(null)}
        onSuccess={showToastAndRefresh}
      />

      <QuickSupplySheet
        open={showSupplySheet}
        onClose={() => setShowSupplySheet(false)}
        onSuccess={showToastAndRefresh}
      />
    </div>
  );
}
