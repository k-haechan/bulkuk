"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  closeWizardDraftKey,
  parseCloseWizardDraft,
  readCloseWizardDraftRaw,
  removeStaleCloseWizardDrafts,
  serializeCloseWizardDraft,
  subscribeCloseWizardDraft,
  writeCloseWizardDraftRaw,
  type CloseWizardDraft,
} from "@/lib/operations/close-wizard-draft";

interface CloseWizardDraftApi {
  /** The stored draft as of this render. */
  draft: CloseWizardDraft;
  /**
   * Applies a change on top of the stored draft (not the rendered one), so
   * consecutive updates compose and an async handler never writes stale input.
   */
  updateDraft: (change: (draft: CloseWizardDraft) => CloseWizardDraft) => void;
  /** The stored draft right now, for code that runs after an `await`. */
  readLatestDraft: () => CloseWizardDraft;
  clearDraft: () => void;
}

function getServerSnapshot(): string | null {
  return null;
}

/**
 * Close wizard input, per actor and operation, that outlives the wizard's
 * unmount. The snapshot is the raw storage string, so React compares it by value.
 */
export function useCloseWizardDraft(
  actorProfileId: string,
  operationId: string,
): CloseWizardDraftApi {
  const storageKey = closeWizardDraftKey(actorProfileId, operationId);

  const raw = useSyncExternalStore(
    subscribeCloseWizardDraft,
    () => readCloseWizardDraftRaw(storageKey),
    getServerSnapshot,
  );

  const draft = useMemo(() => parseCloseWizardDraft(raw), [raw]);

  useEffect(() => {
    removeStaleCloseWizardDrafts(storageKey);
  }, [storageKey]);

  const readLatestDraft = useCallback(
    () => parseCloseWizardDraft(readCloseWizardDraftRaw(storageKey)),
    [storageKey],
  );

  const updateDraft = useCallback(
    (change: (draft: CloseWizardDraft) => CloseWizardDraft) => {
      writeCloseWizardDraftRaw(
        storageKey,
        serializeCloseWizardDraft(change(readLatestDraft())),
      );
    },
    [readLatestDraft, storageKey],
  );

  const clearDraft = useCallback(() => {
    writeCloseWizardDraftRaw(storageKey, null);
  }, [storageKey]);

  return { draft, updateDraft, readLatestDraft, clearDraft };
}
