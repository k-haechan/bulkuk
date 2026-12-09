import {
  HIGH_ACCURACY_GPS_THRESHOLD_M,
  type BrowserGpsFix,
  type BrowserGpsResult,
} from "@/lib/gps/browser";
import {
  buildBreakMinutesMap,
  type BreakMinutesRow,
} from "@/lib/operations/break-minutes";
import type {
  AwayCloseFailure,
  CloseWizardDraft,
} from "@/lib/operations/close-wizard-draft";
import type { UserRole } from "@/types/auth";

export interface CloseAttendanceRow extends BreakMinutesRow {
  shiftId: string | null;
  isAbsent: boolean;
}

/** Everything the close depends on, as it is on screen right now. */
export interface CloseSubmissionInput {
  operationId: string;
  actorProfileId: string;
  actorRole: UserRole;
  isPayrollLocked: boolean;
  workerRows: readonly CloseAttendanceRow[];
  closeManuals: readonly { id: string; isRequired: boolean }[];
  draft: CloseWizardDraft;
}

export interface CloseReadiness {
  /** The manager clocks out together with the close. */
  isSelfCovered: boolean;
  unresolvedCount: number;
  missingRequiredManualCount: number;
  canProceedToStep2: boolean;
  canSubmitClose: boolean;
}

/** Arguments of `closeStoreAction`. */
export interface CloseStorePayload {
  operationId: string;
  attendanceConfirmed: boolean;
  breakMinutesMap: Record<string, number>;
  checklist: { manual_id: string; checked: boolean }[];
  closingHandoverMemo: string | null;
  noHandoverIssue: boolean;
  clockOutSelf: boolean;
  selfGps: { latitude: number; longitude: number } | null;
}

/** The manager's own attendance that is still open, if any. */
export function findSelfOpenRow<Row extends CloseAttendanceRow>(
  workerRows: readonly Row[],
  actorProfileId: string,
  actorRole: UserRole,
): Row | null {
  if (actorRole !== "MANAGER") return null;
  return (
    workerRows.find(
      (row) =>
        row.profileId === actorProfileId &&
        Boolean(row.clockInAt) &&
        !row.clockOutAt,
    ) ?? null
  );
}

export function evaluateCloseReadiness(input: CloseSubmissionInput): CloseReadiness {
  const selfOpenRow = findSelfOpenRow(
    input.workerRows,
    input.actorProfileId,
    input.actorRole,
  );
  const isSelfCovered = input.draft.clockOutSelf && selfOpenRow !== null;

  let unresolvedCount = 0;
  for (const row of input.workerRows) {
    const isCoveredSelfRow =
      isSelfCovered && row.profileId === input.actorProfileId;
    if (row.clockInAt && !row.clockOutAt && !isCoveredSelfRow) {
      unresolvedCount += 1; // 퇴근 미체크
    } else if (!row.clockInAt && row.shiftId && !row.isAbsent) {
      unresolvedCount += 1; // 미출근 예정자
    }
  }

  const checked = new Set(input.draft.checkedManualIds);
  const missingRequiredManualCount = input.closeManuals.filter(
    (manual) => manual.isRequired && !checked.has(manual.id),
  ).length;

  const canProceedToStep2 =
    !input.isPayrollLocked &&
    unresolvedCount === 0 &&
    input.draft.attendanceConfirmed;

  const canSubmitClose =
    canProceedToStep2 &&
    missingRequiredManualCount === 0 &&
    (input.draft.noHandoverIssue || input.draft.handoverMemo.trim().length > 0);

  return {
    isSelfCovered,
    unresolvedCount,
    missingRequiredManualCount,
    canProceedToStep2,
    canSubmitClose,
  };
}

export type BuildClosePayloadResult =
  | { ok: true; payload: CloseStorePayload }
  | { ok: false; reason: "NOT_READY" }
  | { ok: false; reason: "INVALID_BREAK"; staffName: string };

export function buildClosePayload(
  input: CloseSubmissionInput,
  selfFix: BrowserGpsFix | null,
): BuildClosePayloadResult {
  const readiness = evaluateCloseReadiness(input);
  if (!readiness.canSubmitClose) return { ok: false, reason: "NOT_READY" };
  // A self clock-out is never sent without the location it is verified with.
  if (readiness.isSelfCovered && selfFix === null) {
    return { ok: false, reason: "NOT_READY" };
  }

  // Only rows the user edited are sent; the server keeps the recorded break
  // or the pay term's default for the rest, so an unloaded prefill cannot
  // overwrite the real default with 0.
  const breakResult = buildBreakMinutesMap({
    rows: input.workerRows,
    breakInputs: input.draft.breakInputs,
    selfCoveredProfileId: readiness.isSelfCovered ? input.actorProfileId : null,
  });
  if (!breakResult.ok) {
    return {
      ok: false,
      reason: "INVALID_BREAK",
      staffName: breakResult.staffName,
    };
  }

  const checked = new Set(input.draft.checkedManualIds);
  const { noHandoverIssue } = input.draft;

  return {
    ok: true,
    payload: {
      operationId: input.operationId,
      attendanceConfirmed: input.draft.attendanceConfirmed,
      breakMinutesMap: breakResult.map,
      checklist: input.closeManuals.map((manual) => ({
        manual_id: manual.id,
        checked: checked.has(manual.id),
      })),
      closingHandoverMemo: noHandoverIssue
        ? null
        : input.draft.handoverMemo.trim(),
      noHandoverIssue,
      clockOutSelf: readiness.isSelfCovered,
      selfGps:
        readiness.isSelfCovered && selfFix !== null
          ? { latitude: selfFix.latitude, longitude: selfFix.longitude }
          : null,
    },
  };
}

export type CloseSubmissionOutcome =
  | { kind: "ready"; payload: CloseStorePayload }
  | { kind: "not_ready" }
  | { kind: "invalid_break"; staffName: string }
  | { kind: "gps_failed"; message: string }
  | { kind: "low_accuracy"; fix: BrowserGpsFix };

interface PrepareCloseSubmissionInput {
  /** Reads the screen as it is at the moment of the call. */
  readInput: () => CloseSubmissionInput;
  measureGps: () => Promise<BrowserGpsResult>;
  /** A low-accuracy fix the user chose to submit anyway. */
  acceptedFix: BrowserGpsFix | null;
}

/**
 * Turns a tap on the final close button into the payload to send.
 *
 * Measuring the location takes up to several seconds and the form stays
 * editable meanwhile. The payload is therefore built from a second
 * `readInput()` taken after the measurement, never from what was on screen when
 * the button was tapped, and the close conditions are checked again on it
 * (GitHub Issue #33 · M-8).
 */
export async function prepareCloseSubmission({
  readInput,
  measureGps,
  acceptedFix,
}: PrepareCloseSubmissionInput): Promise<CloseSubmissionOutcome> {
  const tapped = evaluateCloseReadiness(readInput());
  if (!tapped.canSubmitClose) return { kind: "not_ready" };

  let selfFix = acceptedFix;
  if (tapped.isSelfCovered && selfFix === null) {
    const measured = await measureGps();
    if (!measured.ok) return { kind: "gps_failed", message: measured.message };
    if (measured.fix.accuracy > HIGH_ACCURACY_GPS_THRESHOLD_M) {
      return { kind: "low_accuracy", fix: measured.fix };
    }
    selfFix = measured.fix;
  }

  const built = buildClosePayload(readInput(), selfFix);
  if (built.ok) return { kind: "ready", payload: built.payload };
  if (built.reason === "INVALID_BREAK") {
    return { kind: "invalid_break", staffName: built.staffName };
  }
  return { kind: "not_ready" };
}

// ---------------------------------------------------------------------------
// A whole close attempt, from the tap to its result
// ---------------------------------------------------------------------------

export const CLOSE_NOT_READY_MESSAGE =
  "마감 조건이 바뀌었어요. 출퇴근 확인·필수 매뉴얼·전달사항을 확인한 뒤 다시 시도해 주세요.";

export const CLOSE_UNEXPECTED_FAILURE_MESSAGE =
  "마감을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.";

/** How a close attempt ended without closing the store. */
export type CloseAttemptFailure =
  /** The fix is too coarse to use without asking the user. */
  | { kind: "low_accuracy"; fix: BrowserGpsFix }
  | { kind: "failed"; message: string; backToStep1: boolean };

export type CloseAttemptResult = { kind: "closed" } | CloseAttemptFailure;

/** The part of the `closeStoreAction` result the wizard acts on. */
export type CloseSubmitResult = { ok: true } | { ok: false; message: string };

function failed(message: string, backToStep1 = false): CloseAttemptFailure {
  return { kind: "failed", message, backToStep1 };
}

interface AttemptCloseInput extends PrepareCloseSubmissionInput {
  submit: (payload: CloseStorePayload) => Promise<CloseSubmitResult>;
  /** Called once the payload is built and about to be sent. */
  onSubmitting?: () => void;
}

/** Prepares the payload, sends it, and reports how it ended. */
export async function attemptClose({
  submit,
  onSubmitting,
  ...prepare
}: AttemptCloseInput): Promise<CloseAttemptResult> {
  const outcome = await prepareCloseSubmission(prepare);
  switch (outcome.kind) {
    case "low_accuracy":
      return { kind: "low_accuracy", fix: outcome.fix };
    case "gps_failed":
      return failed(outcome.message);
    case "invalid_break":
      // The value to fix is in STEP 1.
      return failed(
        `${outcome.staffName}님의 휴게시간(분)은 0 이상의 정수로 입력해 주세요.`,
        true,
      );
    case "not_ready":
      return failed(CLOSE_NOT_READY_MESSAGE);
    case "ready": {
      onSubmitting?.();
      const result = await submit(outcome.payload);
      return result.ok ? { kind: "closed" } : failed(result.message);
    }
  }
}

/**
 * What to keep for a user who was not on the screen when the attempt failed.
 * A low-accuracy fix is a question for the user, so it is never submitted
 * behind their back: it is kept as a failure like the others.
 */
export function describeAwayCloseFailure(
  failure: CloseAttemptFailure,
): AwayCloseFailure {
  if (failure.kind === "low_accuracy") {
    return {
      reason: `동시 퇴근 GPS 정확도가 낮아(±${Math.round(failure.fix.accuracy)}m) 자동으로 마감하지 않았습니다.`,
      backToStep1: false,
    };
  }
  return { reason: failure.message, backToStep1: failure.backToStep1 };
}

interface RunCloseAttemptInput extends PrepareCloseSubmissionInput {
  submit: (payload: CloseStorePayload) => Promise<CloseSubmitResult>;
  /**
   * The wizard that started the attempt. `show` is only called while
   * `isOnScreen()` holds, so nothing touches an unmounted component.
   */
  screen: {
    isOnScreen: () => boolean;
    show: (failure: CloseAttemptFailure) => void;
  };
  /** Outlives the wizard: the draft store and the router. */
  store: {
    setPhase: (phase: "measuring" | "submitting" | null) => void;
    /** Removes the draft for good and leaves the closed screen. */
    finishClosed: () => void;
    recordAwayFailure: (failure: AwayCloseFailure) => void;
    /** A wizard for this draft is on screen (the user came back to it). */
    isWizardOpen: () => boolean;
    /** Takes the user to the wizard, which shows the recorded failure. */
    openWizard: () => void;
  };
}

/**
 * Runs a close attempt to its end, whether or not the user stays on the screen.
 *
 * The tap on the final button is the decision to close: opening another screen
 * while the location is measured or the request is sent does not cancel it.
 *
 * A failure is reported as visibly as a success. A success takes the user to
 * the operations screen; a failure the user was not there to see is kept in the
 * draft and the user is taken back to the wizard, which shows it. Staying where
 * they are with no reaction would read as "closed" (GitHub Issue #33 · M-8).
 */
export async function runCloseAttempt({
  screen,
  store,
  ...attempt
}: RunCloseAttemptInput): Promise<void> {
  const tapped = evaluateCloseReadiness(attempt.readInput());
  const measures = tapped.isSelfCovered && attempt.acceptedFix === null;
  store.setPhase(measures ? "measuring" : "submitting");

  let result: CloseAttemptResult;
  try {
    result = await attemptClose({
      ...attempt,
      onSubmitting: () => store.setPhase("submitting"),
    });
  } catch {
    result = failed(CLOSE_UNEXPECTED_FAILURE_MESSAGE);
  }

  if (result.kind === "closed") {
    store.finishClosed();
    return;
  }

  store.setPhase(null);
  if (screen.isOnScreen()) {
    screen.show(result);
    return;
  }
  // Recorded before moving: if the move fails, the wizard still shows the
  // failure the next time it is opened.
  store.recordAwayFailure(describeAwayCloseFailure(result));
  // A wizard that is already open shows it by itself; moving again would only
  // add a history entry.
  if (!store.isWizardOpen()) store.openWizard();
}
