import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_CLOSE_WIZARD_DRAFT,
  HANDOVER_MEMO_MAX_LENGTH,
  clearDraftBreakInputs,
  closeWizardDraftKey,
  parseCloseWizardDraft,
  pruneCloseWizardDraft,
  readCloseWizardDraftRaw,
  removeStaleCloseWizardDrafts,
  serializeCloseWizardDraft,
  setDraftBreakInput,
  setDraftManualChecked,
  staleCloseWizardDraftKeys,
  subscribeCloseWizardDraft,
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
