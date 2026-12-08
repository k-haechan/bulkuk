/**
 * Unsubmitted close wizard input, kept per actor and operation.
 *
 * The wizard used to hold everything in component state, so opening the supply
 * list or a bottom tab from STEP 2 dropped the attendance confirmation, the
 * edited breaks, the manual checks and the handover memo (GitHub Issue #33 ·
 * M-8). The draft now lives in `sessionStorage`: it survives leaving the screen,
 * is gone when the browser tab closes, and never leaves the device.
 */

export const HANDOVER_MEMO_MAX_LENGTH = 1000;

export interface CloseWizardDraft {
  step: 1 | 2;
  /** The manager's "clock out together with the close" toggle (default on). */
  clockOutSelf: boolean;
  /**
   * Only the break values the user typed, as typed, keyed by `breakInputKey`.
   * Prefilled values are never stored: a restored draft must not turn a prefill
   * into an edit, or the close would overwrite the server's break default
   * (GitHub Issue #33 · H-1).
   */
  breakInputs: Record<string, string>;
  attendanceConfirmed: boolean;
  checkedManualIds: string[];
  handoverMemo: string;
  noHandoverIssue: boolean;
}

export const EMPTY_CLOSE_WIZARD_DRAFT: CloseWizardDraft = {
  step: 1,
  clockOutSelf: true,
  breakInputs: {},
  attendanceConfirmed: false,
  checkedManualIds: [],
  handoverMemo: "",
  noHandoverIssue: false,
};

const STORAGE_KEY_PREFIX = "bulkuk:close-wizard-draft:";

/**
 * The key carries the operation, so a draft never follows the user into another
 * business day, and the actor, so a different account that signs in on the same
 * browser tab never inherits it.
 */
export function closeWizardDraftKey(
  actorProfileId: string,
  operationId: string,
): string {
  return `${STORAGE_KEY_PREFIX}${actorProfileId}:${operationId}`;
}

/** Drafts of other operations or accounts: dead once the current one is open. */
export function staleCloseWizardDraftKeys(
  storageKeys: readonly string[],
  currentKey: string,
): string[] {
  return storageKeys.filter(
    (key) => key.startsWith(STORAGE_KEY_PREFIX) && key !== currentKey,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Tolerant parse: storage content is untrusted and may be stale or corrupted. */
export function parseCloseWizardDraft(raw: string | null): CloseWizardDraft {
  if (!raw) return EMPTY_CLOSE_WIZARD_DRAFT;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_CLOSE_WIZARD_DRAFT;
  }
  if (!isRecord(parsed)) return EMPTY_CLOSE_WIZARD_DRAFT;

  const breakInputs: Record<string, string> = {};
  if (isRecord(parsed.breakInputs)) {
    for (const [key, value] of Object.entries(parsed.breakInputs)) {
      // Anything that is not a typed string is dropped rather than coerced.
      if (typeof value === "string") breakInputs[key] = value;
    }
  }

  const checkedManualIds = Array.isArray(parsed.checkedManualIds)
    ? [
        ...new Set(
          parsed.checkedManualIds.filter(
            (id): id is string => typeof id === "string",
          ),
        ),
      ]
    : [];

  return {
    step: parsed.step === 2 ? 2 : 1,
    clockOutSelf:
      typeof parsed.clockOutSelf === "boolean"
        ? parsed.clockOutSelf
        : EMPTY_CLOSE_WIZARD_DRAFT.clockOutSelf,
    breakInputs,
    attendanceConfirmed: parsed.attendanceConfirmed === true,
    checkedManualIds,
    handoverMemo:
      typeof parsed.handoverMemo === "string"
        ? parsed.handoverMemo.slice(0, HANDOVER_MEMO_MAX_LENGTH)
        : "",
    noHandoverIssue: parsed.noHandoverIssue === true,
  };
}

function isEmptyDraft(draft: CloseWizardDraft): boolean {
  return (
    draft.step === EMPTY_CLOSE_WIZARD_DRAFT.step &&
    draft.clockOutSelf === EMPTY_CLOSE_WIZARD_DRAFT.clockOutSelf &&
    Object.keys(draft.breakInputs).length === 0 &&
    !draft.attendanceConfirmed &&
    draft.checkedManualIds.length === 0 &&
    draft.handoverMemo === "" &&
    !draft.noHandoverIssue
  );
}

/** Returns null for an untouched draft so the storage entry is removed. */
export function serializeCloseWizardDraft(draft: CloseWizardDraft): string | null {
  return isEmptyDraft(draft) ? null : JSON.stringify(draft);
}

export interface CloseWizardDraftScope {
  /** `breakInputKey` of every worker row currently on screen. */
  breakKeys: readonly string[];
  /** Ids of the close manuals currently on screen. */
  manualIds: readonly string[];
}

/**
 * Drops what no longer matches the screen: break edits of rows that are gone
 * and checks of manuals that were deleted since the draft was written.
 */
export function pruneCloseWizardDraft(
  draft: CloseWizardDraft,
  scope: CloseWizardDraftScope,
): CloseWizardDraft {
  const breakKeys = new Set(scope.breakKeys);
  const manualIds = new Set(scope.manualIds);
  return {
    ...draft,
    breakInputs: Object.fromEntries(
      Object.entries(draft.breakInputs).filter(([key]) => breakKeys.has(key)),
    ),
    checkedManualIds: draft.checkedManualIds.filter((id) => manualIds.has(id)),
  };
}

export function setDraftBreakInput(
  draft: CloseWizardDraft,
  key: string,
  value: string,
): CloseWizardDraft {
  return { ...draft, breakInputs: { ...draft.breakInputs, [key]: value } };
}

/** Back to "not edited": the row shows the server value again. */
export function clearDraftBreakInputs(
  draft: CloseWizardDraft,
  keys: readonly string[],
): CloseWizardDraft {
  const removed = new Set(keys);
  return {
    ...draft,
    breakInputs: Object.fromEntries(
      Object.entries(draft.breakInputs).filter(([key]) => !removed.has(key)),
    ),
  };
}

export function setDraftManualChecked(
  draft: CloseWizardDraft,
  manualId: string,
  checked: boolean,
): CloseWizardDraft {
  const rest = draft.checkedManualIds.filter((id) => id !== manualId);
  return {
    ...draft,
    checkedManualIds: checked ? [...rest, manualId] : rest,
  };
}

// ---------------------------------------------------------------------------
// External store (for `useSyncExternalStore`)
// ---------------------------------------------------------------------------
// The in-memory copy is authoritative once a key has been read or written, so
// the draft still survives leaving the screen when sessionStorage is unavailable
// (private mode, storage disabled) and a failed removal cannot resurrect it.

const memory = new Map<string, string | null>();
const listeners = new Set<() => void>();

export function subscribeCloseWizardDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readCloseWizardDraftRaw(key: string): string | null {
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

export function writeCloseWizardDraftRaw(key: string, raw: string | null): void {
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

/** Removes the drafts of other operations and accounts left in this tab. */
export function removeStaleCloseWizardDrafts(currentKey: string): void {
  for (const key of memory.keys()) {
    if (key !== currentKey) memory.delete(key);
  }
  try {
    const storage = window.sessionStorage;
    const storageKeys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null) storageKeys.push(key);
    }
    for (const key of staleCloseWizardDraftKeys(storageKeys, currentKey)) {
      storage.removeItem(key);
    }
  } catch {
    // Storage unavailable: nothing was persisted, so nothing is left behind.
  }
}
