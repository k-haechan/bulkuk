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

/** One attendance row of the business day being closed, as the server reads it. */
export interface BreakMapAttendance {
  attendanceId: string;
  profileId: string;
  staffName: string;
  clockInAt: string | null;
  clockOutAt: string | null;
}

export type ValidateBreakMinutesMapResult =
  | { ok: true; map: Record<string, number> }
  | { ok: false; code: "INVALID_BREAK_MINUTES"; message: string };

/** PostgreSQL `integer` upper bound. A larger value fails the RPC's cast before its own check. */
const PG_INTEGER_MAX = 2_147_483_647;
const MINUTE_MS = 60_000;

/**
 * Checks the `breakMinutesMap` of `closeStoreAction` before it reaches `close_store`
 * (GitHub Issue #47).
 *
 * The RPC casts every value to `integer` before it checks the range, so `30.5` or `"abc"`
 * fails with a cast error and the screen can only show a generic message. This runs first
 * and names the staff member. The range rule is the RPC's: 0 or more, and no longer than
 * that attendance's work time. A row without a clock-out (the manager clocking out with the
 * close) has no work time yet, so only the RPC can check its upper bound.
 *
 * `attendances` is `null` when the server could not read the day's attendance. Then only
 * the integer and sign rules apply, and the RPC still enforces the rest.
 */
export function validateBreakMinutesMap(
  raw: unknown,
  attendances: readonly BreakMapAttendance[] | null,
): ValidateBreakMinutesMapResult {
  if (raw === null || raw === undefined) return { ok: true, map: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_BREAK_MINUTES",
      message: "휴게시간 입력 형식이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.",
    };
  }

  const byKey = new Map<string, BreakMapAttendance>();
  for (const att of attendances ?? []) {
    // The RPC looks a row up by attendance id first, then by profile id.
    byKey.set(att.profileId, att);
  }
  for (const att of attendances ?? []) {
    byKey.set(att.attendanceId, att);
  }

  const map: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const att = byKey.get(key) ?? null;
    const subject = att ? `${att.staffName}님의 휴게시간` : "휴게시간";

    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > PG_INTEGER_MAX
    ) {
      return {
        ok: false,
        code: "INVALID_BREAK_MINUTES",
        message: `${subject}은 0 이상의 정수(분)로 입력해 주세요.`,
      };
    }

    if (att?.clockInAt && att.clockOutAt) {
      const workedMs =
        new Date(att.clockOutAt).getTime() - new Date(att.clockInAt).getTime();
      if (!Number.isNaN(workedMs) && value * MINUTE_MS > workedMs) {
        return {
          ok: false,
          code: "INVALID_BREAK_MINUTES",
          message: `${subject}(${value}분)은 근무시간(${Math.floor(workedMs / MINUTE_MS)}분)을 넘을 수 없습니다.`,
        };
      }
    }

    map[key] = value;
  }

  return { ok: true, map };
}
