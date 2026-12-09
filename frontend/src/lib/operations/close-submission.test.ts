import { describe, expect, it, vi } from "vitest";
import type { BrowserGpsFix, BrowserGpsResult } from "@/lib/gps/browser";
import {
  CLOSE_NOT_READY_MESSAGE,
  CLOSE_UNEXPECTED_FAILURE_MESSAGE,
  buildClosePayload,
  describeAwayCloseFailure,
  evaluateCloseReadiness,
  findSelfOpenRow,
  prepareCloseSubmission,
  runCloseAttempt,
  type CloseAttemptFailure,
  type CloseAttendanceRow,
  type CloseStorePayload,
  type CloseSubmissionInput,
  type CloseSubmitResult,
} from "./close-submission";
import {
  EMPTY_CLOSE_WIZARD_DRAFT,
  formatAwayCloseFailure,
  parseCloseWizardDraft,
  recordAwayCloseFailure,
  serializeCloseWizardDraft,
  type AwayCloseFailure,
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

describe("describeAwayCloseFailure", () => {
  it("keeps a low-accuracy fix as a failure instead of a question nobody can answer", () => {
    const failure = describeAwayCloseFailure({
      kind: "low_accuracy",
      fix: { latitude: 37.5, longitude: 127.1, accuracy: 79.6 },
    });

    expect(failure.backToStep1).toBe(false);
    expect(failure.reason).toContain("±80m");
  });

  it("passes the message and the step of any other failure on", () => {
    expect(
      describeAwayCloseFailure({
        kind: "failed",
        message: "로그인이 필요합니다.",
        backToStep1: true,
      }),
    ).toEqual({ reason: "로그인이 필요합니다.", backToStep1: true });
  });
});

describe("runCloseAttempt", () => {
  function deferred<T>() {
    let finish: (value: T) => void = () => {};
    const promise = new Promise<T>((resolve) => {
      finish = resolve;
    });
    return { promise, finish };
  }

  /**
   * A wizard and the store behind it. `storedDraft` plays the draft store: it is
   * the only place the attempt can read the inputs from once the screen is left.
   */
  function wizard(options: { selfCovered?: boolean } = {}) {
    const state = {
      onScreen: true,
      storedDraft: readyDraft(),
      phases: [] as ("measuring" | "submitting" | null)[],
      shown: [] as CloseAttemptFailure[],
      away: [] as AwayCloseFailure[],
      closed: 0,
      /** A wizard for the same draft is on screen (this one or a later one). */
      wizardOpen: true,
      /** What the store was asked to do, in order. */
      calls: [] as string[],
    };
    /** The user opens another screen: the wizard is unmounted. */
    const leave = () => {
      state.onScreen = false;
      state.wizardOpen = false;
    };
    /** The user opens the wizard again: a new one, not the one that was tapped. */
    const comeBack = () => {
      state.wizardOpen = true;
    };
    const workerRows =
      options.selfCovered === false ? [row()] : [row(), selfOpenRow()];
    const gps = deferred<BrowserGpsResult>();
    const request = deferred<CloseSubmitResult>();
    const submit = vi.fn((payload: CloseStorePayload) => {
      void payload;
      return request.promise;
    });
    const measureGps = vi.fn(() => gps.promise);

    const run = (acceptedFix: BrowserGpsFix | null = null) =>
      runCloseAttempt({
        readInput: () => input({ workerRows, draft: state.storedDraft }),
        measureGps,
        acceptedFix,
        submit,
        screen: {
          isOnScreen: () => state.onScreen,
          show: (failure) => state.shown.push(failure),
        },
        store: {
          setPhase: (phase) => state.phases.push(phase),
          finishClosed: () => {
            state.closed += 1;
            state.calls.push("finishClosed");
          },
          recordAwayFailure: (failure) => {
            state.away.push(failure);
            state.storedDraft = recordAwayCloseFailure(state.storedDraft, failure);
            state.calls.push("recordAwayFailure");
          },
          isWizardOpen: () => state.wizardOpen,
          openWizard: () => {
            state.calls.push("openWizard");
          },
        },
      });

    return { state, gps, request, submit, measureGps, run, leave, comeBack };
  }

  it("closes after the screen was left during the GPS wait, with the latest stored input", async () => {
    // Arrange
    const { state, gps, request, submit, run } = wizard();

    // Act: tap, edit, leave the screen, then the fix arrives
    const attempt = run();
    state.storedDraft = readyDraft({ handoverMemo: "측정 중 고친 메모" });
    state.onScreen = false;
    state.wizardOpen = false;
    gps.finish({ ok: true, fix: GOOD_FIX });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    request.finish({ ok: true });
    await attempt;

    // Assert
    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      closingHandoverMemo: "측정 중 고친 메모",
      clockOutSelf: true,
      selfGps: { latitude: GOOD_FIX.latitude, longitude: GOOD_FIX.longitude },
    });
    expect(state.closed).toBe(1);
    expect(state.phases).toEqual(["measuring", "submitting"]);
    expect(state.shown).toEqual([]);
    expect(state.away).toEqual([]);
    expect(state.calls).toEqual(["finishClosed"]);
  });

  it("keeps the server's refusal and brings back a user who left during the GPS wait", async () => {
    const { state, gps, request, submit, run } = wizard();

    const attempt = run();
    state.onScreen = false;
    state.wizardOpen = false;
    gps.finish({ ok: true, fix: GOOD_FIX });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    request.finish({ ok: false, message: "퇴근 미체크 근태가 남아 있습니다." });
    await attempt;

    expect(state.closed).toBe(0);
    expect(state.shown).toEqual([]);
    expect(state.away).toEqual([
      { reason: "퇴근 미체크 근태가 남아 있습니다.", backToStep1: false },
    ]);
    // The attempt is over: the wizard can be submitted again on return.
    expect(state.phases).toEqual(["measuring", "submitting", null]);
    // Recorded first, so the wizard the user is taken to has it to show.
    expect(state.calls).toEqual(["recordAwayFailure", "openWizard"]);
    // The input the user left behind is still there, next to the reason.
    expect(state.storedDraft).toEqual(
      readyDraft({ awayFailure: "퇴근 미체크 근태가 남아 있습니다." }),
    );
  });

  it("brings back a user who left while the request was being sent", async () => {
    const { state, request, submit, run } = wizard({ selfCovered: false });

    const attempt = run();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    state.onScreen = false;
    state.wizardOpen = false;
    request.finish({ ok: false, message: "로그인이 필요합니다." });
    await attempt;

    expect(state.shown).toEqual([]);
    expect(state.away).toEqual([
      { reason: "로그인이 필요합니다.", backToStep1: false },
    ]);
    expect(state.phases).toEqual(["submitting", "submitting", null]);
    expect(state.calls).toEqual(["recordAwayFailure", "openWizard"]);
  });

  it("never submits a low-accuracy fix behind the back of a user who left", async () => {
    const { state, gps, submit, run } = wizard();

    const attempt = run();
    state.onScreen = false;
    state.wizardOpen = false;
    gps.finish({ ok: true, fix: { ...GOOD_FIX, accuracy: 80 } });
    await attempt;

    expect(submit).not.toHaveBeenCalled();
    expect(state.closed).toBe(0);
    expect(state.shown).toEqual([]);
    expect(state.away).toHaveLength(1);
    expect(state.away[0]?.reason).toContain("±80m");
    expect(state.phases).toEqual(["measuring", null]);
    // Asked on the wizard instead: the user is taken there.
    expect(state.calls).toEqual(["recordAwayFailure", "openWizard"]);
  });

  it("keeps a failed measurement for a user who left", async () => {
    const { state, gps, submit, run } = wizard();

    const attempt = run();
    state.onScreen = false;
    state.wizardOpen = false;
    gps.finish({
      ok: false,
      code: "TIMEOUT",
      message: "GPS 측정 시간이 초과되었습니다(8초).",
    });
    await attempt;

    expect(submit).not.toHaveBeenCalled();
    expect(state.away).toEqual([
      { reason: "GPS 측정 시간이 초과되었습니다(8초).", backToStep1: false },
    ]);
    expect(state.calls).toEqual(["recordAwayFailure", "openWizard"]);
  });

  it("keeps a broken close condition for a user who left, and sends them to STEP 1 for a bad break", async () => {
    const notReady = wizard();
    const notReadyAttempt = notReady.run();
    notReady.state.storedDraft = readyDraft({ handoverMemo: "" });
    notReady.state.onScreen = false;
    notReady.state.wizardOpen = false;
    notReady.gps.finish({ ok: true, fix: GOOD_FIX });
    await notReadyAttempt;

    const badBreak = wizard();
    const badBreakAttempt = badBreak.run();
    badBreak.state.storedDraft = readyDraft({ breakInputs: { "att-1": "" } });
    badBreak.state.onScreen = false;
    badBreak.state.wizardOpen = false;
    badBreak.gps.finish({ ok: true, fix: GOOD_FIX });
    await badBreakAttempt;

    expect(notReady.submit).not.toHaveBeenCalled();
    expect(notReady.state.away).toEqual([
      { reason: CLOSE_NOT_READY_MESSAGE, backToStep1: false },
    ]);
    expect(badBreak.submit).not.toHaveBeenCalled();
    expect(badBreak.state.away).toHaveLength(1);
    expect(badBreak.state.away[0]?.backToStep1).toBe(true);
    expect(badBreak.state.storedDraft.step).toBe(1);
    expect(notReady.state.calls).toEqual(["recordAwayFailure", "openWizard"]);
    expect(badBreak.state.calls).toEqual(["recordAwayFailure", "openWizard"]);
  });

  it("keeps an unexpected error of the request for a user who left", async () => {
    const { state, gps, submit, run } = wizard();
    submit.mockImplementationOnce(() => Promise.reject(new Error("boom")));

    const attempt = run();
    state.onScreen = false;
    state.wizardOpen = false;
    gps.finish({ ok: true, fix: GOOD_FIX });
    await attempt;

    expect(state.away).toEqual([
      { reason: CLOSE_UNEXPECTED_FAILURE_MESSAGE, backToStep1: false },
    ]);
    expect(state.phases).toEqual(["measuring", "submitting", null]);
    expect(state.calls).toEqual(["recordAwayFailure", "openWizard"]);
  });

  it("shows the failure on the screen, and keeps nothing, while the user stays", async () => {
    // Arrange: one wizard per kind of failure
    const refused = wizard();
    const lowAccuracy = wizard();

    // Act
    const refusedAttempt = refused.run();
    refused.gps.finish({ ok: true, fix: GOOD_FIX });
    await vi.waitFor(() => expect(refused.submit).toHaveBeenCalledTimes(1));
    refused.request.finish({ ok: false, message: "로그인이 필요합니다." });
    await refusedAttempt;

    const lowAttempt = lowAccuracy.run();
    const coarse = { ...GOOD_FIX, accuracy: 80 };
    lowAccuracy.gps.finish({ ok: true, fix: coarse });
    await lowAttempt;

    // Assert
    expect(refused.state.shown).toEqual([
      { kind: "failed", message: "로그인이 필요합니다.", backToStep1: false },
    ]);
    expect(refused.state.away).toEqual([]);
    expect(refused.state.storedDraft.awayFailure).toBeNull();
    expect(lowAccuracy.state.shown).toEqual([{ kind: "low_accuracy", fix: coarse }]);
    expect(lowAccuracy.state.away).toEqual([]);
    expect(lowAccuracy.submit).not.toHaveBeenCalled();
    // Nothing is recorded and nobody is moved: the screen shows it itself.
    expect(refused.state.calls).toEqual([]);
    expect(lowAccuracy.state.calls).toEqual([]);
  });

  it("does not move a user who is already back on the wizard when the attempt fails", async () => {
    // Arrange: the user left during the GPS wait and opened the wizard again
    const { state, gps, request, submit, run, leave, comeBack } = wizard();
    const attempt = run();
    leave();
    comeBack();

    // Act
    gps.finish({ ok: true, fix: GOOD_FIX });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    request.finish({ ok: false, message: "퇴근 미체크 근태가 남아 있습니다." });
    await attempt;

    // Assert: the open wizard reads the failure from the draft; no second move,
    // and the unmounted wizard that was tapped is not touched
    expect(state.calls).toEqual(["recordAwayFailure"]);
    expect(state.storedDraft.awayFailure).toBe("퇴근 미체크 근태가 남아 있습니다.");
    expect(state.shown).toEqual([]);
    expect(state.phases).toEqual(["measuring", "submitting", null]);
  });

  it("closes without measuring when the user accepted a low-accuracy fix", async () => {
    const { state, request, submit, measureGps, run } = wizard();
    const coarse = { ...GOOD_FIX, accuracy: 80 };

    const attempt = run(coarse);
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    request.finish({ ok: true });
    await attempt;

    expect(measureGps).not.toHaveBeenCalled();
    expect(state.closed).toBe(1);
    expect(state.phases).toEqual(["submitting", "submitting"]);
  });

  it("shows the kept failure, with the restored STEP 2, when the wizard is opened again", async () => {
    // Arrange: the attempt fails behind a user who left
    const { state, gps, request, submit, run } = wizard();
    const attempt = run();
    state.onScreen = false;
    state.wizardOpen = false;
    gps.finish({ ok: true, fix: GOOD_FIX });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    request.finish({ ok: false, message: "퇴근 미체크 근태가 남아 있습니다." });
    await attempt;

    // Act: the draft goes through storage and is read by the next wizard
    const restored = parseCloseWizardDraft(
      serializeCloseWizardDraft(state.storedDraft),
    );

    // Assert
    expect(restored.step).toBe(2);
    expect(restored.handoverMemo).toBe("냉장고 온도 확인");
    expect(restored.awayFailure).not.toBeNull();
    expect(formatAwayCloseFailure(restored.awayFailure ?? "")).toBe(
      "화면을 벗어난 사이 마감이 완료되지 않았습니다. 다시 마감해 주세요. 사유: 퇴근 미체크 근태가 남아 있습니다.",
    );
  });
});
