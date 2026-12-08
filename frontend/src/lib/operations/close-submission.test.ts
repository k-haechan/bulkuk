import { describe, expect, it, vi } from "vitest";
import type { BrowserGpsFix, BrowserGpsResult } from "@/lib/gps/browser";
import {
  buildClosePayload,
  evaluateCloseReadiness,
  findSelfOpenRow,
  prepareCloseSubmission,
  type CloseAttendanceRow,
  type CloseSubmissionInput,
} from "./close-submission";
import {
  EMPTY_CLOSE_WIZARD_DRAFT,
  parseCloseWizardDraft,
  serializeCloseWizardDraft,
  type CloseWizardDraft,
} from "./close-wizard-draft";

const GOOD_FIX: BrowserGpsFix = {
  latitude: 37.5085,
  longitude: 127.1095,
  accuracy: 5,
};

function row(overrides: Partial<CloseAttendanceRow> = {}): CloseAttendanceRow {
  return {
    staffName: "크루1",
    profileId: "crew-1",
    attendanceId: "att-1",
    payType: "HOURLY",
    clockInAt: "2026-12-09T08:00:00.000Z",
    clockOutAt: "2026-12-09T16:00:00.000Z",
    shiftId: null,
    isAbsent: false,
    ...overrides,
  };
}

/** The manager's own attendance that is still open. */
function selfOpenRow(): CloseAttendanceRow {
  return row({
    staffName: "매니저",
    profileId: "mgr-1",
    attendanceId: "att-mgr",
    clockOutAt: null,
  });
}

function draft(overrides: Partial<CloseWizardDraft> = {}): CloseWizardDraft {
  return { ...EMPTY_CLOSE_WIZARD_DRAFT, ...overrides };
}

/** A draft that satisfies every close condition of `input()`. */
function readyDraft(overrides: Partial<CloseWizardDraft> = {}): CloseWizardDraft {
  return draft({
    step: 2,
    attendanceConfirmed: true,
    checkedManualIds: ["manual-1"],
    handoverMemo: "냉장고 온도 확인",
    ...overrides,
  });
}

function input(overrides: Partial<CloseSubmissionInput> = {}): CloseSubmissionInput {
  return {
    operationId: "op-1",
    actorProfileId: "mgr-1",
    actorRole: "MANAGER",
    isPayrollLocked: false,
    workerRows: [row()],
    closeManuals: [
      { id: "manual-1", isRequired: true },
      { id: "manual-2", isRequired: false },
    ],
    draft: readyDraft(),
    ...overrides,
  };
}

describe("findSelfOpenRow", () => {
  it("finds the manager's own open attendance", () => {
    expect(findSelfOpenRow([row(), selfOpenRow()], "mgr-1", "MANAGER")).toEqual(
      selfOpenRow(),
    );
  });

  it("is null for an owner, who never clocks out with the close", () => {
    const ownRow = { ...selfOpenRow(), profileId: "owner-1" };

    expect(findSelfOpenRow([ownRow], "owner-1", "OWNER")).toBeNull();
  });

  it("is null once the manager has clocked out", () => {
    const closed = { ...selfOpenRow(), clockOutAt: "2026-12-09T16:00:00.000Z" };

    expect(findSelfOpenRow([closed], "mgr-1", "MANAGER")).toBeNull();
  });
});

describe("evaluateCloseReadiness", () => {
  it("allows the close when attendance, required manuals and handover are done", () => {
    expect(evaluateCloseReadiness(input())).toEqual({
      isSelfCovered: false,
      unresolvedCount: 0,
      missingRequiredManualCount: 0,
      canProceedToStep2: true,
      canSubmitClose: true,
    });
  });

  it("counts an open attendance and a scheduled no-show as unresolved", () => {
    const readiness = evaluateCloseReadiness(
      input({
        workerRows: [
          row({ profileId: "crew-2", attendanceId: "att-2", clockOutAt: null }),
          row({
            profileId: "crew-3",
            attendanceId: null,
            clockInAt: null,
            clockOutAt: null,
            shiftId: "shift-3",
          }),
          row({
            profileId: "crew-4",
            attendanceId: null,
            clockInAt: null,
            clockOutAt: null,
            shiftId: "shift-4",
            isAbsent: true,
          }),
        ],
      }),
    );

    expect(readiness.unresolvedCount).toBe(2);
    expect(readiness.canProceedToStep2).toBe(false);
    expect(readiness.canSubmitClose).toBe(false);
  });

  it("does not count the manager's open attendance while it is closed together with the store", () => {
    const readiness = evaluateCloseReadiness(
      input({ workerRows: [row(), selfOpenRow()] }),
    );

    expect(readiness.isSelfCovered).toBe(true);
    expect(readiness.unresolvedCount).toBe(0);
  });

  it("counts the manager's open attendance again when the self clock-out is switched off", () => {
    const readiness = evaluateCloseReadiness(
      input({
        workerRows: [row(), selfOpenRow()],
        draft: readyDraft({ clockOutSelf: false }),
      }),
    );

    expect(readiness.isSelfCovered).toBe(false);
    expect(readiness.unresolvedCount).toBe(1);
    expect(readiness.canSubmitClose).toBe(false);
  });

  it("blocks STEP 2 for a payroll-locked month and without the attendance confirmation", () => {
    expect(
      evaluateCloseReadiness(input({ isPayrollLocked: true })).canProceedToStep2,
    ).toBe(false);
    expect(
      evaluateCloseReadiness(
        input({ draft: readyDraft({ attendanceConfirmed: false }) }),
      ).canProceedToStep2,
    ).toBe(false);
  });

  it("requires every required manual but not the reference ones", () => {
    const readiness = evaluateCloseReadiness(
      input({ draft: readyDraft({ checkedManualIds: ["manual-2"] }) }),
    );

    expect(readiness.missingRequiredManualCount).toBe(1);
    expect(readiness.canProceedToStep2).toBe(true);
    expect(readiness.canSubmitClose).toBe(false);
  });

  it("requires a handover memo unless 'nothing to hand over' is checked", () => {
    expect(
      evaluateCloseReadiness(input({ draft: readyDraft({ handoverMemo: "  " }) }))
        .canSubmitClose,
    ).toBe(false);
    expect(
      evaluateCloseReadiness(
        input({ draft: readyDraft({ handoverMemo: "", noHandoverIssue: true }) }),
      ).canSubmitClose,
    ).toBe(true);
  });
});

describe("buildClosePayload", () => {
  it("builds the close arguments from the draft", () => {
    const result = buildClosePayload(input(), null);

    expect(result).toEqual({
      ok: true,
      payload: {
        operationId: "op-1",
        attendanceConfirmed: true,
        breakMinutesMap: {},
        checklist: [
          { manual_id: "manual-1", checked: true },
          { manual_id: "manual-2", checked: false },
        ],
        closingHandoverMemo: "냉장고 온도 확인",
        noHandoverIssue: false,
        clockOutSelf: false,
        selfGps: null,
      },
    });
  });

  it("sends no break for a restored draft whose breaks were never edited (H-1)", () => {
    // Arrange: the draft went through session storage and came back
    const restored = parseCloseWizardDraft(
      serializeCloseWizardDraft(readyDraft()),
    );

    // Act
    const result = buildClosePayload(input({ draft: restored }), null);

    // Assert: the server keeps the recorded break or the pay term's default
    expect(result).toMatchObject({ ok: true, payload: { breakMinutesMap: {} } });
  });

  it("sends only the edited break of a restored draft", () => {
    const restored = parseCloseWizardDraft(
      serializeCloseWizardDraft(readyDraft({ breakInputs: { "att-2": "45" } })),
    );

    const result = buildClosePayload(
      input({
        workerRows: [row(), row({ profileId: "crew-2", attendanceId: "att-2" })],
        draft: restored,
      }),
      null,
    );

    expect(result).toMatchObject({
      ok: true,
      payload: { breakMinutesMap: { "att-2": 45 } },
    });
  });

  it("names the staff member whose edited break is not a non-negative integer", () => {
    const result = buildClosePayload(
      input({ draft: readyDraft({ breakInputs: { "att-1": "" } }) }),
      null,
    );

    expect(result).toEqual({
      ok: false,
      reason: "INVALID_BREAK",
      staffName: "크루1",
    });
  });

  it("refuses when the close conditions do not hold", () => {
    const result = buildClosePayload(
      input({ draft: readyDraft({ checkedManualIds: [] }) }),
      null,
    );

    expect(result).toEqual({ ok: false, reason: "NOT_READY" });
  });

  it("sends the memo as null when 'nothing to hand over' is checked", () => {
    const result = buildClosePayload(
      input({ draft: readyDraft({ noHandoverIssue: true }) }),
      null,
    );

    expect(result).toMatchObject({
      ok: true,
      payload: { closingHandoverMemo: null, noHandoverIssue: true },
    });
  });

  it("sends the self clock-out with its location and the manager's edited break", () => {
    const result = buildClosePayload(
      input({
        workerRows: [row(), selfOpenRow()],
        draft: readyDraft({ breakInputs: { "att-mgr": "30" } }),
      }),
      GOOD_FIX,
    );

    expect(result).toMatchObject({
      ok: true,
      payload: {
        clockOutSelf: true,
        selfGps: { latitude: 37.5085, longitude: 127.1095 },
        breakMinutesMap: { "att-mgr": 30 },
      },
    });
  });

  it("never sends a self clock-out without a location", () => {
    const result = buildClosePayload(
      input({ workerRows: [row(), selfOpenRow()] }),
      null,
    );

    expect(result).toEqual({ ok: false, reason: "NOT_READY" });
  });
});

describe("prepareCloseSubmission", () => {
  /** A GPS measurement the test finishes by hand, like a slow real fix. */
  function deferredGps() {
    let finish: (result: BrowserGpsResult) => void = () => {};
    const promise = new Promise<BrowserGpsResult>((resolve) => {
      finish = resolve;
    });
    return { measureGps: vi.fn(() => promise), finish };
  }

  it("submits what is on screen after the GPS wait, not what was there at the tap (M-8)", async () => {
    // Arrange: manager closes alone, so the location is measured first
    const screen = {
      current: input({ workerRows: [row(), selfOpenRow()] }),
    };
    const gps = deferredGps();

    // Act: tap, then keep editing while the location is being measured
    const pending = prepareCloseSubmission({
      readInput: () => screen.current,
      measureGps: gps.measureGps,
      acceptedFix: null,
    });
    screen.current = input({
      workerRows: [row(), selfOpenRow()],
      draft: readyDraft({
        handoverMemo: "냉장고 온도 확인 + 생맥주 통 교체 필요",
        checkedManualIds: ["manual-1", "manual-2"],
        breakInputs: { "att-1": "45" },
      }),
    });
    gps.finish({ ok: true, fix: GOOD_FIX });
    const outcome = await pending;

    // Assert
    expect(outcome).toMatchObject({
      kind: "ready",
      payload: {
        closingHandoverMemo: "냉장고 온도 확인 + 생맥주 통 교체 필요",
        checklist: [
          { manual_id: "manual-1", checked: true },
          { manual_id: "manual-2", checked: true },
        ],
        breakMinutesMap: { "att-1": 45 },
        clockOutSelf: true,
        selfGps: { latitude: 37.5085, longitude: 127.1095 },
      },
    });
  });

  it("does not submit when an edit during the GPS wait breaks a close condition", async () => {
    const screen = {
      current: input({ workerRows: [row(), selfOpenRow()] }),
    };
    const gps = deferredGps();

    const pending = prepareCloseSubmission({
      readInput: () => screen.current,
      measureGps: gps.measureGps,
      acceptedFix: null,
    });
    // The required manual is unchecked while the location is being measured
    screen.current = input({
      workerRows: [row(), selfOpenRow()],
      draft: readyDraft({ checkedManualIds: [] }),
    });
    gps.finish({ ok: true, fix: GOOD_FIX });

    expect(await pending).toEqual({ kind: "not_ready" });
  });

  it("does not submit when the self clock-out is switched off during the GPS wait", async () => {
    const screen = {
      current: input({ workerRows: [row(), selfOpenRow()] }),
    };
    const gps = deferredGps();

    const pending = prepareCloseSubmission({
      readInput: () => screen.current,
      measureGps: gps.measureGps,
      acceptedFix: null,
    });
    screen.current = input({
      workerRows: [row(), selfOpenRow()],
      draft: readyDraft({ clockOutSelf: false }),
    });
    gps.finish({ ok: true, fix: GOOD_FIX });

    // The manager's own attendance is an unresolved row again
    expect(await pending).toEqual({ kind: "not_ready" });
  });

  it("reports an invalid break typed during the GPS wait", async () => {
    const screen = {
      current: input({ workerRows: [row(), selfOpenRow()] }),
    };
    const gps = deferredGps();

    const pending = prepareCloseSubmission({
      readInput: () => screen.current,
      measureGps: gps.measureGps,
      acceptedFix: null,
    });
    screen.current = input({
      workerRows: [row(), selfOpenRow()],
      draft: readyDraft({ breakInputs: { "att-1": "-5" } }),
    });
    gps.finish({ ok: true, fix: GOOD_FIX });

    expect(await pending).toEqual({ kind: "invalid_break", staffName: "크루1" });
  });

  it("does not measure the location when nobody clocks out with the close", async () => {
    const measureGps = vi.fn();

    const outcome = await prepareCloseSubmission({
      readInput: () => input(),
      measureGps,
      acceptedFix: null,
    });

    expect(measureGps).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      kind: "ready",
      payload: { clockOutSelf: false, selfGps: null },
    });
  });

  it("does not measure or submit when the close conditions do not hold at the tap", async () => {
    const measureGps = vi.fn();

    const outcome = await prepareCloseSubmission({
      readInput: () =>
        input({
          workerRows: [row(), selfOpenRow()],
          draft: readyDraft({ attendanceConfirmed: false }),
        }),
      measureGps,
      acceptedFix: null,
    });

    expect(measureGps).not.toHaveBeenCalled();
    expect(outcome).toEqual({ kind: "not_ready" });
  });

  it("returns the measurement error without submitting", async () => {
    const outcome = await prepareCloseSubmission({
      readInput: () => input({ workerRows: [row(), selfOpenRow()] }),
      measureGps: async () => ({
        ok: false,
        code: "TIMEOUT",
        message: "위치 확인 시간이 초과되었습니다.",
      }),
      acceptedFix: null,
    });

    expect(outcome).toEqual({
      kind: "gps_failed",
      message: "위치 확인 시간이 초과되었습니다.",
    });
  });

  it("asks before using a low-accuracy fix", async () => {
    const lowFix: BrowserGpsFix = { ...GOOD_FIX, accuracy: 80 };

    const outcome = await prepareCloseSubmission({
      readInput: () => input({ workerRows: [row(), selfOpenRow()] }),
      measureGps: async () => ({ ok: true, fix: lowFix }),
      acceptedFix: null,
    });

    expect(outcome).toEqual({ kind: "low_accuracy", fix: lowFix });
  });

  it("submits a low-accuracy fix the user accepted without measuring again", async () => {
    const lowFix: BrowserGpsFix = { ...GOOD_FIX, accuracy: 80 };
    const measureGps = vi.fn();

    const outcome = await prepareCloseSubmission({
      readInput: () => input({ workerRows: [row(), selfOpenRow()] }),
      measureGps,
      acceptedFix: lowFix,
    });

    expect(measureGps).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      kind: "ready",
      payload: {
        clockOutSelf: true,
        selfGps: { latitude: 37.5085, longitude: 127.1095 },
      },
    });
  });
});
