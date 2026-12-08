import {
  HIGH_ACCURACY_GPS_THRESHOLD_M,
  type BrowserGpsFix,
  type BrowserGpsResult,
} from "@/lib/gps/browser";
import {
  buildBreakMinutesMap,
  type BreakMinutesRow,
} from "@/lib/operations/break-minutes";
import type { CloseWizardDraft } from "@/lib/operations/close-wizard-draft";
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
