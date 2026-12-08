"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  adjustmentDraftKey,
  parseAdjustmentDraft,
  pruneAdjustmentDraft,
  readAdjustmentDraftRaw,
  serializeAdjustmentDraft,
  setAdjustmentDraftEntry,
  subscribeAdjustmentDraft,
  writeAdjustmentDraftRaw,
  type PayrollAdjustmentDraft,
  type PayrollAdjustmentDraftEntry,
} from "@/lib/admin/payroll-adjustment-draft";

interface PayrollAdjustmentDraftApi {
  /** Draft limited to the current payroll targets of the month. */
  adjustments: PayrollAdjustmentDraft;
  saveAdjustment: (profileId: string, entry: PayrollAdjustmentDraftEntry) => void;
  clearAdjustments: () => void;
}

function getServerSnapshot(): string | null {
  return null;
}

/**
 * Payroll adjustment draft, per owner and month, that outlives the payroll
 * tab's unmount. The snapshot is the raw storage string, so React compares it
 * by value.
 */
export function usePayrollAdjustmentDraft(
  ownerProfileId: string,
  yearMonth: string,
  profileIds: readonly string[],
): PayrollAdjustmentDraftApi {
  const storageKey = adjustmentDraftKey(ownerProfileId, yearMonth);

  const raw = useSyncExternalStore(
    subscribeAdjustmentDraft,
    () => readAdjustmentDraftRaw(storageKey),
    getServerSnapshot,
  );

  const adjustments = useMemo(
    () => pruneAdjustmentDraft(parseAdjustmentDraft(raw), profileIds),
    [raw, profileIds],
  );

  const saveAdjustment = useCallback(
    (profileId: string, entry: PayrollAdjustmentDraftEntry) => {
      writeAdjustmentDraftRaw(
        storageKey,
        serializeAdjustmentDraft(
          setAdjustmentDraftEntry(adjustments, profileId, entry),
        ),
      );
    },
    [adjustments, storageKey],
  );

  const clearAdjustments = useCallback(() => {
    writeAdjustmentDraftRaw(storageKey, null);
  }, [storageKey]);

  return { adjustments, saveAdjustment, clearAdjustments };
}
