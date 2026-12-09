import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_CLOSE_WIZARD_DRAFT,
  HANDOVER_MEMO_MAX_LENGTH,
  clearAwayCloseFailure,
  clearDraftBreakInputs,
  closeWizardDraftKey,
  formatAwayCloseFailure,
  isCloseWizardOpen,
  parseCloseWizardDraft,
  pruneCloseWizardDraft,
  readCloseSubmissionPhase,
  readCloseWizardDraftRaw,
  readCloseWizardDraftViewRaw,
  recordAwayCloseFailure,
  registerOpenCloseWizard,
  releaseClosedCloseWizardDraft,
  removeStaleCloseWizardDrafts,
  sealClosedCloseWizardDraft,
  serializeCloseWizardDraft,
  setDraftBreakInput,
  setDraftManualChecked,
  staleCloseWizardDraftKeys,
  subscribeCloseWizardDraft,
  writeCloseSubmissionPhase,
  writeCloseWizardDraftRaw,
  type CloseWizardDraft,
} from "./close-wizard-draft";

function draft(overrides: Partial<CloseWizardDraft> = {}): CloseWizardDraft {
  return { ...EMPTY_CLOSE_WIZARD_DRAFT, ...overrides };
}

function fakeSessionStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    storage: {
      get length() {
        return data.size;
      },
      key: (index: number) => [...data.keys()][index] ?? null,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("closeWizardDraftKey", () => {
  it("separates drafts by operation so another business day starts empty", () => {
    expect(closeWizardDraftKey("mgr-1", "op-A")).not.toBe(
      closeWizardDraftKey("mgr-1", "op-B"),
    );
  });

  it("separates drafts by actor so another account on the same tab starts empty", () => {
    expect(closeWizardDraftKey("mgr-1", "op-A")).not.toBe(
      closeWizardDraftKey("owner-1", "op-A"),
    );
  });
});

describe("staleCloseWizardDraftKeys", () => {
  it("returns the close drafts of other operations and leaves unrelated keys alone", () => {
    const current = closeWizardDraftKey("mgr-1", "op-B");
    const previous = closeWizardDraftKey("mgr-1", "op-A");

    const stale = staleCloseWizardDraftKeys(
      [previous, current, "bulkuk:payroll-adjust-draft:owner-1:2026-12"],
      current,
    );

    expect(stale).toEqual([previous]);
  });
});

describe("parseCloseWizardDraft", () => {
  it("round-trips a filled draft", () => {
    const filled = draft({
      step: 2,
      clockOutSelf: false,
      breakInputs: { "att-1": "45", "att-2": "" },
      attendanceConfirmed: true,
      checkedManualIds: ["manual-1", "manual-3"],
      handoverMemo: "냉장고 온도 확인",
      noHandoverIssue: false,
    });

    expect(parseCloseWizardDraft(serializeCloseWizardDraft(filled))).toEqual(
      filled,
    );
  });

  it("returns the empty draft for missing, corrupted or non-object content", () => {
    expect(parseCloseWizardDraft(null)).toEqual(EMPTY_CLOSE_WIZARD_DRAFT);
    expect(parseCloseWizardDraft("{not json")).toEqual(EMPTY_CLOSE_WIZARD_DRAFT);
    expect(parseCloseWizardDraft("[1,2]")).toEqual(EMPTY_CLOSE_WIZARD_DRAFT);
    expect(parseCloseWizardDraft('"text"')).toEqual(EMPTY_CLOSE_WIZARD_DRAFT);
  });

  it("drops break values that are not typed strings instead of coercing them (H-1)", () => {
    // A number here would look like a user edit and be sent to the server.
    const raw = JSON.stringify({
      breakInputs: { "att-1": 0, "att-2": "30", "att-3": null },
    });

    expect(parseCloseWizardDraft(raw).breakInputs).toEqual({ "att-2": "30" });
  });

  it("falls back field by field when a value has the wrong type", () => {
    const raw = JSON.stringify({
      step: 3,
      clockOutSelf: "yes",
      breakInputs: [],
      attendanceConfirmed: "true",
      checkedManualIds: ["manual-1", 7, "manual-1"],
      handoverMemo: 12,
      noHandoverIssue: 1,
    });

    expect(parseCloseWizardDraft(raw)).toEqual(
      draft({ checkedManualIds: ["manual-1"] }),
    );
  });

  it("cuts a stored memo to the input limit", () => {
    const raw = JSON.stringify({
      handoverMemo: "가".repeat(HANDOVER_MEMO_MAX_LENGTH + 50),
    });

    expect(parseCloseWizardDraft(raw).handoverMemo).toHaveLength(
      HANDOVER_MEMO_MAX_LENGTH,
    );
  });
});

describe("serializeCloseWizardDraft", () => {
  it("returns null for an untouched draft so nothing is stored", () => {
    expect(serializeCloseWizardDraft(EMPTY_CLOSE_WIZARD_DRAFT)).toBeNull();
  });

  it("stores a draft whose only change is the self clock-out toggle", () => {
    expect(
      serializeCloseWizardDraft(draft({ clockOutSelf: false })),
    ).not.toBeNull();
  });

  it("keeps an emptied break input, which is an edit and must fail validation later", () => {
    const stored = serializeCloseWizardDraft(
      draft({ breakInputs: { "att-1": "" } }),
    );

    expect(parseCloseWizardDraft(stored).breakInputs).toEqual({ "att-1": "" });
  });
});

describe("pruneCloseWizardDraft", () => {
  it("drops break edits of rows and checks of manuals that are no longer on screen", () => {
    const stored = draft({
      breakInputs: { "att-1": "45", "att-gone": "10" },
      checkedManualIds: ["manual-1", "manual-deleted"],
      handoverMemo: "메모",
    });

    const pruned = pruneCloseWizardDraft(stored, {
      breakKeys: ["att-1", "att-2"],
      manualIds: ["manual-1", "manual-2"],
    });

    expect(pruned).toEqual(
      draft({
        breakInputs: { "att-1": "45" },
        checkedManualIds: ["manual-1"],
        handoverMemo: "메모",
      }),
    );
  });
});

describe("draft updates", () => {
  it("records a break edit without touching other rows", () => {
    const next = setDraftBreakInput(
      draft({ breakInputs: { "att-1": "45" } }),
      "att-2",
      "0",
    );

    expect(next.breakInputs).toEqual({ "att-1": "45", "att-2": "0" });
  });

  it("returns a row to 'not edited' when its break edits are cleared", () => {
    const next = clearDraftBreakInputs(
      draft({ breakInputs: { "att-1": "45", "profile-1": "45", "att-2": "0" } }),
      ["profile-1", "att-1"],
    );

    expect(next.breakInputs).toEqual({ "att-2": "0" });
  });

  it("checks and unchecks a manual without duplicating it", () => {
    const checked = setDraftManualChecked(
      setDraftManualChecked(draft(), "manual-1", true),
      "manual-1",
      true,
    );
    expect(checked.checkedManualIds).toEqual(["manual-1"]);

    const unchecked = setDraftManualChecked(checked, "manual-1", false);
    expect(unchecked.checkedManualIds).toEqual([]);
  });
});

describe("draft store", () => {
  it("restores a draft written before the wizard was unmounted", () => {
    const { storage, data } = fakeSessionStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const key = closeWizardDraftKey("mgr-store-1", "op-store-1");
    const filled = draft({ step: 2, handoverMemo: "생맥주 통 교체 필요" });

    writeCloseWizardDraftRaw(key, serializeCloseWizardDraft(filled));

    expect(data.has(key)).toBe(true);
    expect(parseCloseWizardDraft(readCloseWizardDraftRaw(key))).toEqual(filled);
  });

  it("reads a draft that an earlier page load left in session storage", () => {
    const key = closeWizardDraftKey("mgr-store-2", "op-store-2");
    const filled = draft({ attendanceConfirmed: true });
    const { storage } = fakeSessionStorage({
      [key]: JSON.stringify(filled),
    });
    vi.stubGlobal("window", { sessionStorage: storage });

    expect(parseCloseWizardDraft(readCloseWizardDraftRaw(key))).toEqual(filled);
  });

  it("removes the entry and notifies subscribers when the draft is cleared after the close", () => {
    const { storage, data } = fakeSessionStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const key = closeWizardDraftKey("mgr-store-3", "op-store-3");
    writeCloseWizardDraftRaw(key, serializeCloseWizardDraft(draft({ step: 2 })));
    const listener = vi.fn();
    const unsubscribe = subscribeCloseWizardDraft(listener);

    writeCloseWizardDraftRaw(key, null);
    unsubscribe();

    expect(data.has(key)).toBe(false);
    expect(readCloseWizardDraftRaw(key)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps the draft in memory when session storage is unavailable", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): never {
        throw new Error("storage disabled");
      },
    });
    const key = closeWizardDraftKey("mgr-store-4", "op-store-4");
    const filled = draft({ handoverMemo: "메모" });

    writeCloseWizardDraftRaw(key, serializeCloseWizardDraft(filled));

    expect(parseCloseWizardDraft(readCloseWizardDraftRaw(key))).toEqual(filled);
  });

  it("removes the previous operation's draft once another operation is open", () => {
    const { storage, data } = fakeSessionStorage({
      "bulkuk:payroll-adjust-draft:owner-1:2026-12": "{}",
    });
    vi.stubGlobal("window", { sessionStorage: storage });
    const previous = closeWizardDraftKey("mgr-store-5", "op-previous");
    const current = closeWizardDraftKey("mgr-store-5", "op-current");
    writeCloseWizardDraftRaw(
      previous,
      serializeCloseWizardDraft(draft({ handoverMemo: "어제 메모" })),
    );
    writeCloseWizardDraftRaw(
      current,
      serializeCloseWizardDraft(draft({ handoverMemo: "오늘 메모" })),
    );

    removeStaleCloseWizardDrafts(current);

    expect(readCloseWizardDraftRaw(previous)).toBeNull();
    expect(data.has(previous)).toBe(false);
    expect(parseCloseWizardDraft(readCloseWizardDraftRaw(current)).handoverMemo).toBe(
      "오늘 메모",
    );
    expect(data.has("bulkuk:payroll-adjust-draft:owner-1:2026-12")).toBe(true);
  });
});

describe("away close failure", () => {
  const filled = draft({
    step: 2,
    attendanceConfirmed: true,
    checkedManualIds: ["manual-1"],
    handoverMemo: "생맥주 통 교체 필요",
  });

  it("keeps the failure next to the input the user left behind", () => {
    const recorded = recordAwayCloseFailure(filled, {
      reason: "퇴근 미체크 근태가 남아 있습니다.",
      backToStep1: false,
    });

    expect(recorded).toEqual({
      ...filled,
      awayFailure: "퇴근 미체크 근태가 남아 있습니다.",
    });
  });

  it("comes back in STEP 1 when the value to fix is there", () => {
    const recorded = recordAwayCloseFailure(filled, {
      reason: "크루1님의 휴게시간(분)은 0 이상의 정수로 입력해 주세요.",
      backToStep1: true,
    });

    expect(recorded.step).toBe(1);
    expect(recorded.handoverMemo).toBe("생맥주 통 교체 필요");
  });

  it("survives the trip through storage, also as the only content of a draft", () => {
    const onlyFailure = recordAwayCloseFailure(EMPTY_CLOSE_WIZARD_DRAFT, {
      reason: "로그인이 필요합니다.",
      backToStep1: false,
    });

    const raw = serializeCloseWizardDraft(onlyFailure);

    expect(raw).not.toBeNull();
    expect(parseCloseWizardDraft(raw).awayFailure).toBe("로그인이 필요합니다.");
  });

  it("is absent from a draft stored before the field existed and from bad content", () => {
    const { awayFailure: _omitted, ...legacy } = filled;
    void _omitted;

    expect(parseCloseWizardDraft(JSON.stringify(legacy)).awayFailure).toBeNull();
    expect(
      parseCloseWizardDraft(JSON.stringify({ ...filled, awayFailure: 42 }))
        .awayFailure,
    ).toBeNull();
    expect(
      parseCloseWizardDraft(JSON.stringify({ ...filled, awayFailure: "" }))
        .awayFailure,
    ).toBeNull();
  });

  it("is removed once shown, leaving the input as it was", () => {
    const recorded = recordAwayCloseFailure(filled, {
      reason: "로그인이 필요합니다.",
      backToStep1: false,
    });

    expect(clearAwayCloseFailure(recorded)).toEqual(filled);
    // Nothing to remove: the same draft, so no needless write.
    expect(clearAwayCloseFailure(filled)).toBe(filled);
  });

  it("is not dropped with the break edits and manual checks that left the screen", () => {
    const recorded = recordAwayCloseFailure(filled, {
      reason: "로그인이 필요합니다.",
      backToStep1: false,
    });

    const pruned = pruneCloseWizardDraft(recorded, {
      breakKeys: [],
      manualIds: [],
    });

    expect(pruned.checkedManualIds).toEqual([]);
    expect(pruned.awayFailure).toBe("로그인이 필요합니다.");
  });

  it("tells the user the close did not complete while they were away, and why", () => {
    const message = formatAwayCloseFailure("로그인이 필요합니다.");

    expect(message).toContain("화면을 벗어난 사이 마감이 완료되지 않았습니다.");
    expect(message).toContain("로그인이 필요합니다.");
  });

  it("stays with the operation and actor it belongs to", () => {
    const { storage } = fakeSessionStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const failedKey = closeWizardDraftKey("mgr-away-1", "op-away-1");
    const otherDay = closeWizardDraftKey("mgr-away-1", "op-away-2");
    const otherActor = closeWizardDraftKey("owner-away-1", "op-away-1");

    writeCloseWizardDraftRaw(
      failedKey,
      serializeCloseWizardDraft(
        recordAwayCloseFailure(filled, {
          reason: "로그인이 필요합니다.",
          backToStep1: false,
        }),
      ),
    );

    expect(parseCloseWizardDraft(readCloseWizardDraftRaw(failedKey)).awayFailure).toBe(
      "로그인이 필요합니다.",
    );
    expect(parseCloseWizardDraft(readCloseWizardDraftRaw(otherDay)).awayFailure).toBeNull();
    expect(
      parseCloseWizardDraft(readCloseWizardDraftRaw(otherActor)).awayFailure,
    ).toBeNull();
  });
});

describe("close progress store", () => {
  it("shows a running attempt to a wizard that is opened again, and ends with it", () => {
    const { storage, data } = fakeSessionStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const key = closeWizardDraftKey("mgr-progress-1", "op-progress-1");
    const listener = vi.fn();
    const unsubscribe = subscribeCloseWizardDraft(listener);

    expect(readCloseSubmissionPhase(key)).toBeNull();
    writeCloseSubmissionPhase(key, "measuring");
    expect(readCloseSubmissionPhase(key)).toBe("measuring");
    writeCloseSubmissionPhase(key, "submitting");
    expect(readCloseSubmissionPhase(key)).toBe("submitting");
    writeCloseSubmissionPhase(key, null);
    unsubscribe();

    expect(readCloseSubmissionPhase(key)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(3);
    // Memory only: a reload ends the attempt and must not leave a lock behind.
    expect(data.size).toBe(0);
  });

  it("removes the draft for good once closed, but keeps showing what was sent", () => {
    const { storage, data } = fakeSessionStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const key = closeWizardDraftKey("mgr-progress-2", "op-progress-2");
    const sent = draft({ step: 2, handoverMemo: "보낸 메모" });
    writeCloseWizardDraftRaw(key, serializeCloseWizardDraft(sent));
    writeCloseSubmissionPhase(key, "submitting");

    sealClosedCloseWizardDraft(key);

    expect(readCloseSubmissionPhase(key)).toBe("closed");
    expect(data.has(key)).toBe(false);
    expect(readCloseWizardDraftRaw(key)).toBeNull();
    expect(parseCloseWizardDraft(readCloseWizardDraftViewRaw(key))).toEqual(sent);
  });

  it("starts over when the wizard is opened after the close", () => {
    const { storage } = fakeSessionStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const key = closeWizardDraftKey("mgr-progress-3", "op-progress-3");
    writeCloseWizardDraftRaw(
      key,
      serializeCloseWizardDraft(draft({ step: 2, handoverMemo: "보낸 메모" })),
    );
    sealClosedCloseWizardDraft(key);

    releaseClosedCloseWizardDraft(key);

    expect(readCloseSubmissionPhase(key)).toBeNull();
    expect(readCloseWizardDraftViewRaw(key)).toBeNull();
  });

  it("does not end an attempt that is still running when the wizard is opened again", () => {
    const key = closeWizardDraftKey("mgr-progress-4", "op-progress-4");
    writeCloseSubmissionPhase(key, "measuring");

    releaseClosedCloseWizardDraft(key);

    expect(readCloseSubmissionPhase(key)).toBe("measuring");
    writeCloseSubmissionPhase(key, null);
  });

  it("forgets the closed screen of another operation, not an attempt still running for it", () => {
    const { storage } = fakeSessionStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const closed = closeWizardDraftKey("mgr-progress-5", "op-closed");
    const running = closeWizardDraftKey("mgr-progress-5", "op-running");
    const current = closeWizardDraftKey("mgr-progress-5", "op-current");
    sealClosedCloseWizardDraft(closed);
    writeCloseSubmissionPhase(running, "submitting");

    removeStaleCloseWizardDrafts(current);

    expect(readCloseSubmissionPhase(closed)).toBeNull();
    expect(readCloseSubmissionPhase(running)).toBe("submitting");
    writeCloseSubmissionPhase(running, null);
  });
});

describe("wizards on screen", () => {
  it("knows whether a wizard for the draft is on screen", () => {
    const key = closeWizardDraftKey("mgr-open-1", "op-open-1");

    expect(isCloseWizardOpen(key)).toBe(false);
    const unregister = registerOpenCloseWizard(key);
    expect(isCloseWizardOpen(key)).toBe(true);
    unregister();

    expect(isCloseWizardOpen(key)).toBe(false);
  });

  it("stays open while a later wizard is on screen after the first one is gone", () => {
    const key = closeWizardDraftKey("mgr-open-2", "op-open-2");
    const unregisterFirst = registerOpenCloseWizard(key);
    const unregisterSecond = registerOpenCloseWizard(key);

    unregisterFirst();
    // Unmount effects may run twice in development: counted once.
    unregisterFirst();

    expect(isCloseWizardOpen(key)).toBe(true);
    unregisterSecond();
    expect(isCloseWizardOpen(key)).toBe(false);
  });

  it("does not count the wizard of another operation or actor", () => {
    const key = closeWizardDraftKey("mgr-open-3", "op-open-3");
    const unregister = registerOpenCloseWizard(
      closeWizardDraftKey("mgr-open-3", "op-open-other"),
    );

    expect(isCloseWizardOpen(key)).toBe(false);
    unregister();
  });
});
