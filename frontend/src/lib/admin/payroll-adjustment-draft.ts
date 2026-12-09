/**
 * Unconfirmed month-end payroll adjustments, kept per payroll month.
 *
 * The adjustments used to live in the payroll tab's component state, so leaving
 * the tab dropped them and a later confirm wrote the immutable snapshot without
 * them (GitHub Issue #33 · H-3). The draft now lives in `sessionStorage`: it
 * survives tab switches and leaving the page to fix an attendance issue, is
 * gone when the browser tab closes, and never leaves the device.
 */

export interface PayrollAdjustmentDraftEntry {
  adjustment_amount: number;
  adjustment_note: string | null;
}

export type PayrollAdjustmentDraft = Record<string, PayrollAdjustmentDraftEntry>;

export interface PayrollAdjustmentSummary {
  /** Employees with a non-zero adjustment. */
  count: number;
  total: number;
}

const STORAGE_KEY_PREFIX = "bulkuk:payroll-adjust-draft:";

/**
 * The key carries the owner's profile id as well as the month, so a different
 * account that signs in on the same browser tab never inherits typed amounts.
 */
export function adjustmentDraftKey(
  ownerProfileId: string,
  yearMonth: string,
): string {
  return `${STORAGE_KEY_PREFIX}${ownerProfileId}:${yearMonth}`;
}

function isDraftEntry(value: unknown): value is PayrollAdjustmentDraftEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.adjustment_amount === "number" &&
    Number.isInteger(entry.adjustment_amount) &&
    (entry.adjustment_note === null || typeof entry.adjustment_note === "string")
  );
}

/** Tolerant parse: storage content is untrusted and may be stale or corrupted. */
export function parseAdjustmentDraft(raw: string | null): PayrollAdjustmentDraft {
  if (!raw) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {};
  }

  const draft: PayrollAdjustmentDraft = {};
  for (const [profileId, value] of Object.entries(parsed)) {
    if (!isDraftEntry(value)) continue;
    draft[profileId] = {
      adjustment_amount: value.adjustment_amount,
      adjustment_note: value.adjustment_note,
    };
  }
  return draft;
}

/** Returns null for an empty draft so the storage entry is removed. */
export function serializeAdjustmentDraft(
  draft: PayrollAdjustmentDraft,
): string | null {
  return Object.keys(draft).length === 0 ? null : JSON.stringify(draft);
}

export function setAdjustmentDraftEntry(
  draft: PayrollAdjustmentDraft,
  profileId: string,
  entry: PayrollAdjustmentDraftEntry,
): PayrollAdjustmentDraft {
  const rest = Object.fromEntries(
    Object.entries(draft).filter(([id]) => id !== profileId),
  );
  if (entry.adjustment_amount === 0 && !entry.adjustment_note) {
    return rest;
  }
  return { ...rest, [profileId]: entry };
}

/** Keeps only the profiles that are payroll targets of the month. */
export function pruneAdjustmentDraft(
  draft: PayrollAdjustmentDraft,
  profileIds: readonly string[],
): PayrollAdjustmentDraft {
  const allowed = new Set(profileIds);
  return Object.fromEntries(
    Object.entries(draft).filter(([id]) => allowed.has(id)),
  );
}

export function summarizeAdjustments(
  draft: PayrollAdjustmentDraft,
): PayrollAdjustmentSummary {
  const amounts = Object.values(draft)
    .map((entry) => entry.adjustment_amount)
    .filter((amount) => amount !== 0);
  return {
    count: amounts.length,
    total: amounts.reduce((sum, amount) => sum + amount, 0),
  };
}

export function formatAdjustmentSummary(
  summary: PayrollAdjustmentSummary,
): string {
  if (summary.count === 0) return "조정 없음";
  const sign = summary.total > 0 ? "+" : "";
  return `조정 ${summary.count}명 · 합계 ${sign}${summary.total.toLocaleString("ko-KR")}원`;
}

// ---------------------------------------------------------------------------
// External store (for `useSyncExternalStore`)
// ---------------------------------------------------------------------------
// The in-memory copy is authoritative once a key has been read or written, so
// the draft still survives tab switches when sessionStorage is unavailable
// (private mode, storage disabled) and a failed removal cannot resurrect it.

const memory = new Map<string, string | null>();
const listeners = new Set<() => void>();

export function subscribeAdjustmentDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readAdjustmentDraftRaw(key: string): string | null {
  const cached = memory.get(key);
  if (cached !== undefined) return cached;

  let stored: string | null = null;
  try {
    stored = window.sessionStorage.getItem(key);
  } catch {
    stored = null;
  }
  memory.set(key, stored);
  return stored;
}

export function writeAdjustmentDraftRaw(key: string, raw: string | null): void {
  memory.set(key, raw);
  try {
    if (raw === null) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, raw);
    }
  } catch {
    // Storage unavailable: the in-memory copy above keeps the draft for this page load.
  }
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Drops every payroll adjustment draft in this browser tab, for every owner and month.
 * Called after a successful sign-out so the amounts and reasons typed on a shared
 * device are not left readable in that tab for the next person.
 */
export function clearAllAdjustmentDrafts(): void {
  const keys = new Set<string>(memory.keys());
  try {
    const storage = window.sessionStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(STORAGE_KEY_PREFIX)) keys.add(key);
    }
    for (const key of keys) {
      storage.removeItem(key);
    }
  } catch {
    // Storage unavailable: only the in-memory copies below exist.
  }
  // Null (not delete) so a removal that failed above cannot be read back from storage.
  for (const key of keys) {
    memory.set(key, null);
  }
  for (const listener of listeners) {
    listener();
  }
}
