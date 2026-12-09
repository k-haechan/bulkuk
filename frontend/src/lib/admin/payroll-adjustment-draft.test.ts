import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adjustmentDraftKey,
  clearAllAdjustmentDrafts,
  formatAdjustmentSummary,
  parseAdjustmentDraft,
  pruneAdjustmentDraft,
  readAdjustmentDraftRaw,
  serializeAdjustmentDraft,
  setAdjustmentDraftEntry,
  subscribeAdjustmentDraft,
  summarizeAdjustments,
  writeAdjustmentDraftRaw,
  type PayrollAdjustmentDraft,
} from "./payroll-adjustment-draft";

const DRAFT: PayrollAdjustmentDraft = {
  "profile-1": { adjustment_amount: 50000, adjustment_note: "만근 인센티브" },
  "profile-2": { adjustment_amount: -20000, adjustment_note: null },
};

function stubSessionStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage = {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      data.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      data.delete(key);
    }),
    get length() {
      return data.size;
    },
    key: vi.fn((index: number) => [...data.keys()][index] ?? null),
  };
  vi.stubGlobal("window", { sessionStorage: storage });
  return { storage, data };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("adjustmentDraftKey", () => {
  it("scopes the draft to one payroll month", () => {
    expect(adjustmentDraftKey("owner-1", "2026-11")).not.toBe(
      adjustmentDraftKey("owner-1", "2026-12"),
    );
  });

  it("scopes the draft to the owner who typed it", () => {
    // A second account signing in on the same tab must not inherit amounts.
    expect(adjustmentDraftKey("owner-1", "2026-11")).not.toBe(
      adjustmentDraftKey("owner-2", "2026-11"),
    );
  });
});

describe("parseAdjustmentDraft / serializeAdjustmentDraft", () => {
  it("round-trips a draft", () => {
    expect(parseAdjustmentDraft(serializeAdjustmentDraft(DRAFT))).toEqual(DRAFT);
  });

  it("serializes an empty draft as null so the storage entry is removed", () => {
    expect(serializeAdjustmentDraft({})).toBeNull();
  });

  it.each([null, "", "not json", "[]", "42", '"text"', "null"])(
    "returns an empty draft for unusable storage content (%j)",
    (raw) => {
      expect(parseAdjustmentDraft(raw)).toEqual({});
    },
  );

  it("drops malformed entries and keeps the valid ones", () => {
    const raw = JSON.stringify({
      good: { adjustment_amount: 1000, adjustment_note: null },
      fractional: { adjustment_amount: 10.5, adjustment_note: null },
      notNumber: { adjustment_amount: "1000", adjustment_note: null },
      badNote: { adjustment_amount: 1000, adjustment_note: 7 },
      notObject: 5,
    });

    expect(parseAdjustmentDraft(raw)).toEqual({
      good: { adjustment_amount: 1000, adjustment_note: null },
    });
  });
});

describe("setAdjustmentDraftEntry", () => {
  it("returns a new draft without mutating the previous one", () => {
    const next = setAdjustmentDraftEntry(DRAFT, "profile-3", {
      adjustment_amount: 1000,
      adjustment_note: null,
    });

    expect(next).not.toBe(DRAFT);
    expect(DRAFT["profile-3"]).toBeUndefined();
    expect(next["profile-3"]).toEqual({
      adjustment_amount: 1000,
      adjustment_note: null,
    });
  });

  it("removes the entry when the amount is 0 and there is no note", () => {
    const next = setAdjustmentDraftEntry(DRAFT, "profile-1", {
      adjustment_amount: 0,
      adjustment_note: null,
    });

    expect(next).toEqual({ "profile-2": DRAFT["profile-2"] });
  });
});

describe("pruneAdjustmentDraft", () => {
  it("keeps only the profiles that are payroll targets of the month", () => {
    expect(pruneAdjustmentDraft(DRAFT, ["profile-2", "profile-9"])).toEqual({
      "profile-2": DRAFT["profile-2"],
    });
  });
});

describe("summarizeAdjustments / formatAdjustmentSummary", () => {
  it("counts non-zero adjustments and sums them", () => {
    const summary = summarizeAdjustments({
      ...DRAFT,
      "profile-3": { adjustment_amount: 0, adjustment_note: "메모만" },
    });

    expect(summary).toEqual({ count: 2, total: 30000 });
  });

  it("formats a signed total", () => {
    expect(formatAdjustmentSummary({ count: 2, total: 30000 })).toBe(
      "조정 2명 · 합계 +30,000원",
    );
    expect(formatAdjustmentSummary({ count: 1, total: -20000 })).toBe(
      "조정 1명 · 합계 -20,000원",
    );
    expect(formatAdjustmentSummary({ count: 2, total: 0 })).toBe(
      "조정 2명 · 합계 0원",
    );
  });

  it("says so explicitly when there is no adjustment", () => {
    expect(formatAdjustmentSummary({ count: 0, total: 0 })).toBe("조정 없음");
  });
});

describe("adjustment draft store", () => {
  it("persists a draft to sessionStorage and notifies subscribers", () => {
    // Arrange
    const { data } = stubSessionStorage();
    const key = adjustmentDraftKey("owner-1", "2031-01");
    const listener = vi.fn();
    const unsubscribe = subscribeAdjustmentDraft(listener);

    // Act
    writeAdjustmentDraftRaw(key, serializeAdjustmentDraft(DRAFT));

    // Assert
    expect(listener).toHaveBeenCalledTimes(1);
    expect(parseAdjustmentDraft(data.get(key) ?? null)).toEqual(DRAFT);
    expect(parseAdjustmentDraft(readAdjustmentDraftRaw(key))).toEqual(DRAFT);

    unsubscribe();
    writeAdjustmentDraftRaw(key, null);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("restores a draft that an earlier mount of the tab left in sessionStorage", () => {
    const key = adjustmentDraftKey("owner-1", "2031-02");
    stubSessionStorage({ [key]: JSON.stringify(DRAFT) });

    expect(parseAdjustmentDraft(readAdjustmentDraftRaw(key))).toEqual(DRAFT);
  });

  it("removes the storage entry when the draft is cleared", () => {
    const key = adjustmentDraftKey("owner-1", "2031-03");
    const { data } = stubSessionStorage({ [key]: JSON.stringify(DRAFT) });

    writeAdjustmentDraftRaw(key, null);

    expect(data.has(key)).toBe(false);
    expect(readAdjustmentDraftRaw(key)).toBeNull();
  });

  it("keeps the draft in memory when sessionStorage is unavailable", () => {
    const key = adjustmentDraftKey("owner-1", "2031-04");
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new Error("SecurityError");
      },
    });

    writeAdjustmentDraftRaw(key, serializeAdjustmentDraft(DRAFT));

    expect(parseAdjustmentDraft(readAdjustmentDraftRaw(key))).toEqual(DRAFT);
  });

  it("clears every owner's drafts on sign-out and leaves other storage alone", () => {
    const mine = adjustmentDraftKey("owner-1", "2031-05");
    const other = adjustmentDraftKey("owner-2", "2031-06");
    const { data } = stubSessionStorage({
      [mine]: JSON.stringify(DRAFT),
      [other]: JSON.stringify(DRAFT),
      "unrelated-key": "keep",
    });
    readAdjustmentDraftRaw(mine);
    const listener = vi.fn();
    const unsubscribe = subscribeAdjustmentDraft(listener);

    clearAllAdjustmentDrafts();

    expect(data.has(mine)).toBe(false);
    expect(data.has(other)).toBe(false);
    expect(data.get("unrelated-key")).toBe("keep");
    expect(readAdjustmentDraftRaw(mine)).toBeNull();
    expect(readAdjustmentDraftRaw(other)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("clears the in-memory draft when sessionStorage is unavailable", () => {
    const key = adjustmentDraftKey("owner-1", "2031-07");
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new Error("SecurityError");
      },
    });
    writeAdjustmentDraftRaw(key, serializeAdjustmentDraft(DRAFT));

    clearAllAdjustmentDrafts();

    expect(readAdjustmentDraftRaw(key)).toBeNull();
  });
});
