import type { PayType } from "@/types/auth";

/** Effective-dated pay form and default break of one staff member (no amounts). */
export interface StaffBreakDefault {
  profileId: string;
  effectiveFrom: string;
  payType: PayType;
  defaultBreakMinutes: number;
}

export interface BreakMinutesRow {
  staffName: string;
  profileId: string;
  attendanceId: string | null;
  payType: PayType;
  clockInAt: string | null;
  clockOutAt: string | null;
}

export type BuildBreakMinutesMapResult =
  | { ok: true; map: Record<string, number> }
  | { ok: false; staffName: string };

interface BuildBreakMinutesMapInput {
  rows: readonly BreakMinutesRow[];
  /** Only the values the user typed, keyed by `breakInputKey`. */
  breakInputs: Readonly<Record<string, string>>;
  /** The actor's profile id when they clock out together with the close. */
  selfCoveredProfileId: string | null;
}

export function breakInputKey(
  row: Pick<BreakMinutesRow, "attendanceId" | "profileId">,
): string {
  return row.attendanceId ?? row.profileId;
}

/**
 * Builds the `p_break_minutes_map` payload for `close_store`.
 *
 * Only rows the user actually edited are sent. For every other hourly row the
 * server keeps the recorded break or falls back to the pay term's default, so a
 * prefill the page could not load can never overwrite the real default with 0.
 */
export function buildBreakMinutesMap({
  rows,
  breakInputs,
  selfCoveredProfileId,
}: BuildBreakMinutesMapInput): BuildBreakMinutesMapResult {
  const map: Record<string, number> = {};

  for (const row of rows) {
    if (row.payType !== "HOURLY") continue;

    const isCompleted = Boolean(row.clockInAt && row.clockOutAt);
    const isSelfCovered =
      selfCoveredProfileId !== null && row.profileId === selfCoveredProfileId;
    if (!isCompleted && !isSelfCovered) continue;

    const key = breakInputKey(row);
    const raw = breakInputs[key];
    if (raw === undefined) continue;

    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
      return { ok: false, staffName: row.staffName };
    }
    map[key] = parsed;
  }

  return { ok: true, map };
}

/** Latest term effective on or before the business date, or null when none applies. */
export function resolveEffectiveBreakDefault(
  defaults: readonly StaffBreakDefault[],
  profileId: string,
  businessDate: string,
): StaffBreakDefault | null {
  let effective: StaffBreakDefault | null = null;

  for (const term of defaults) {
    if (term.profileId !== profileId) continue;
    if (term.effectiveFrom > businessDate) continue;
    if (effective === null || term.effectiveFrom > effective.effectiveFrom) {
      effective = term;
    }
  }

  return effective;
}
