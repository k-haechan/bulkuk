"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  closeWizardDraftKey,
  isCloseWizardOpen,
  parseCloseWizardDraft,
  readCloseSubmissionPhase,
  readCloseWizardDraftRaw,
  readCloseWizardDraftViewRaw,
  registerOpenCloseWizard,
  releaseClosedCloseWizardDraft,
  removeStaleCloseWizardDrafts,
  sealClosedCloseWizardDraft,
  serializeCloseWizardDraft,
  subscribeCloseWizardDraft,
  writeCloseSubmissionPhase,
  writeCloseWizardDraftRaw,
  type CloseSubmissionPhase,
  type CloseWizardDraft,
} from "@/lib/operations/close-wizard-draft";

interface CloseWizardDraftApi {
  /**
   * The draft to show in this render: the stored one, or the one that was sent
   * once the operation is closed.
   */
  draft: CloseWizardDraft;
  /**
   * Applies a change on top of the stored draft (not the rendered one), so
   * consecutive updates compose and an async handler never writes stale input.
   */
  updateDraft: (change: (draft: CloseWizardDraft) => CloseWizardDraft) => void;
  /** The stored draft right now, for code that runs after an `await`. */
  readLatestDraft: () => CloseWizardDraft;
  /** Progress of the close attempt for this draft, as of this render. */
  submissionPhase: CloseSubmissionPhase | null;
  /** The progress right now, to refuse a second attempt on a double tap. */
  readSubmissionPhase: () => CloseSubmissionPhase | null;
  setSubmissionPhase: (phase: "measuring" | "submitting" | null) => void;
  /** The operation is closed: removes the draft and locks what is shown. */
  sealClosedDraft: () => void;
  /** Whether a wizard for this draft is on screen right now (this or a later one). */
  isWizardOpen: () => boolean;
}

function getServerSnapshot(): null {
  return null;
}

/**
 * Close wizard input and close progress, per actor and operation, that outlive
 * the wizard's unmount. Every function returned here only touches the store, so
 * a close attempt may keep calling them after the user has left the screen.
 */
export function useCloseWizardDraft(
  actorProfileId: string,
  operationId: string,
): CloseWizardDraftApi {
  const storageKey = closeWizardDraftKey(actorProfileId, operationId);

  // The snapshot is the raw storage string, so React compares it by value.
  const raw = useSyncExternalStore(
    subscribeCloseWizardDraft,
    () => readCloseWizardDraftViewRaw(storageKey),
    getServerSnapshot,
  );
  const submissionPhase = useSyncExternalStore(
    subscribeCloseWizardDraft,
    () => readCloseSubmissionPhase(storageKey),
    getServerSnapshot,
  );

  const draft = useMemo(() => parseCloseWizardDraft(raw), [raw]);

  useEffect(() => {
    removeStaleCloseWizardDrafts(storageKey);
    releaseClosedCloseWizardDraft(storageKey);
    return registerOpenCloseWizard(storageKey);
  }, [storageKey]);

  const readLatestDraft = useCallback(
    () => parseCloseWizardDraft(readCloseWizardDraftRaw(storageKey)),
    [storageKey],
  );

  const updateDraft = useCallback(
    (change: (draft: CloseWizardDraft) => CloseWizardDraft) => {
      // Nothing is written behind a closed operation: its draft must stay gone.
      if (readCloseSubmissionPhase(storageKey) === "closed") return;
      writeCloseWizardDraftRaw(
        storageKey,
        serializeCloseWizardDraft(change(readLatestDraft())),
      );
    },
    [readLatestDraft, storageKey],
  );

  const readSubmissionPhase = useCallback(
    () => readCloseSubmissionPhase(storageKey),
    [storageKey],
  );

  const setSubmissionPhase = useCallback(
    (phase: "measuring" | "submitting" | null) => {
      writeCloseSubmissionPhase(storageKey, phase);
    },
    [storageKey],
  );

  const sealClosedDraft = useCallback(() => {
    sealClosedCloseWizardDraft(storageKey);
  }, [storageKey]);

  const isWizardOpen = useCallback(
    () => isCloseWizardOpen(storageKey),
    [storageKey],
  );

  return {
    draft,
    updateDraft,
    readLatestDraft,
    submissionPhase,
    readSubmissionPhase,
    setSubmissionPhase,
    sealClosedDraft,
    isWizardOpen,
  };
}
