import { formatKstTime } from "@/lib/time/format";

/**
 * 근무표 주간 캘린더가 날짜마다 보여 줄 내용을 정한다 (GitHub Issue #74).
 *
 * 지난 영업일은 예정이 아니라 실제 출퇴근 기록을, 오늘과 앞날은 예정 시각을 보여 준다.
 * 오픈 기록이 없는 지난 날은 "미마감"과 구분해 "오픈 없음"으로 적는다.
 * "오늘"은 클라이언트 시계가 아니라 서버가 계산한 영업일(`todayBusinessDate`)을 받는다.
 */

export interface DayOperation {
  businessDate: string;
  status: "OPENED" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
}

export type DayStatus =
  | "CLOSED"
  | "UNCLOSED"
  | "NO_OPEN"
  | "OPEN"
  | "TODAY"
  | "UPCOMING"
  | "UNKNOWN";

export const DAY_STATUS_LABEL: Record<DayStatus, string> = {
  CLOSED: "마감",
  UNCLOSED: "미마감",
  NO_OPEN: "오픈 없음",
  OPEN: "영업 중",
  TODAY: "오늘",
  UPCOMING: "예정",
  UNKNOWN: "",
};

interface ResolveDayStatusParams {
  businessDate: string;
  todayBusinessDate: string;
  operation: DayOperation | null;
  /** false: 영업일 상태 조회가 실패했다. 행이 없다는 사실을 믿을 수 없다. */
  operationsLoaded: boolean;
}

/**
 * 영업일 행이 없는 지난 날을 `오픈 없음`으로 봐도 되는지.
 * 서버 전용 조회는 모든 역할에 마감한 날까지 돌려주지만, RLS 세션 조회로 대체되면
 * 크루는 마감한 영업일을 받지 못한다. 그때는 행이 없다고 오픈 기록이 없다고 말할 수 없다.
 */
export function isOperationHistoryComplete(
  result: { ok: true; source: "lookup" | "session" } | { ok: false },
  isAdmin: boolean,
): boolean {
  if (!result.ok) return false;
  return result.source === "lookup" || isAdmin;
}

export function resolveDayStatus({
  businessDate,
  todayBusinessDate,
  operation,
  operationsLoaded,
}: ResolveDayStatusParams): DayStatus {
  if (operation?.status === "CLOSED") return "CLOSED";
  if (operation?.status === "OPENED") {
    return businessDate < todayBusinessDate ? "UNCLOSED" : "OPEN";
  }
  if (businessDate > todayBusinessDate) return "UPCOMING";
  if (!operationsLoaded) return "UNKNOWN";
  return businessDate === todayBusinessDate ? "TODAY" : "NO_OPEN";
}

/** 끝난 영업일: 지난 날짜이거나 이미 마감한 오늘. 이런 날은 예정 대신 기록을 보여 준다. */
export function isDayOver(
  businessDate: string,
  todayBusinessDate: string,
  dayStatus: DayStatus,
): boolean {
  return businessDate < todayBusinessDate || dayStatus === "CLOSED";
}

export interface DayShiftInput {
  id: string;
  profileId: string;
  staffName: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  isAbsent: boolean;
}

export interface DayAttendanceInput {
  profileId: string;
  staffName: string;
  businessDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  isAdjusted: boolean;
  breakMinutes: number | null;
  /** 오픈 없이 지난 근태를 관리자가 미근무로 확인했다(`no_open_resolution = 'VOID'`). */
  isVoid: boolean;
}

/** `attendance_logs`에서 주간 캘린더가 읽는 열. 좌표·거리·보정 사유는 읽지 않는다. */
export interface WeekAttendanceRow {
  profile_id: string;
  business_date: string;
  clock_in_at: string | null;
  clock_out_at: string | null;
  break_minutes: number | null;
  status: "NORMAL" | "ADJUSTED";
  no_open_resolution: string | null;
}

/** 조회한 출퇴근 기록 중 이번 주 영업일의 행만 캘린더 입력으로 바꾼다. */
export function toWeekAttendances(
  rows: WeekAttendanceRow[],
  weekDates: string[],
  nameOf: (profileId: string) => string | undefined,
): DayAttendanceInput[] {
  const weekDateSet = new Set(weekDates);
  return rows
    .filter((row) => weekDateSet.has(row.business_date))
    .map((row) => ({
      profileId: row.profile_id,
      staffName: nameOf(row.profile_id) ?? "직원",
      businessDate: row.business_date,
      clockInAt: row.clock_in_at,
      clockOutAt: row.clock_out_at,
      isAdjusted: row.status === "ADJUSTED",
      breakMinutes: row.break_minutes,
      isVoid: row.no_open_resolution === "VOID",
    }));
}

export type DayEntryKind =
  | "WORKED"
  | "WORKING"
  | "MISSING_CLOCK_OUT"
  | "NO_RECORD"
  | "ABSENT"
  | "SCHEDULED";

export interface DayEntry {
  key: string;
  profileId: string;
  staffName: string;
  kind: DayEntryKind;
  shiftId: string | null;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  clockInAt: string | null;
  clockOutAt: string | null;
  isAdjusted: boolean;
  breakMinutes: number | null;
  /** 캘린더 칸에 프로필 옆에 적는 한 줄. */
  label: string;
}

export function formatKstRange(startIso: string, endIso: string): string {
  return `${formatKstTime(startIso)}~${formatKstTime(endIso)}`;
}

interface BuildDayEntriesParams {
  businessDate: string;
  todayBusinessDate: string;
  dayStatus: DayStatus;
  shifts: DayShiftInput[];
  attendances: DayAttendanceInput[];
  /** 출퇴근 기록 조회에 실패했으면 `false`. 기록이 없다고 단정하지 않고 예정 시각만 보여 준다. */
  attendancesLoaded?: boolean;
}

export function buildDayEntries({
  businessDate,
  todayBusinessDate,
  dayStatus,
  shifts,
  attendances,
  attendancesLoaded = true,
}: BuildDayEntriesParams): DayEntry[] {
  const over = isDayOver(businessDate, todayBusinessDate, dayStatus);
  const isToday = businessDate === todayBusinessDate;

  const attendanceByProfile = new Map<string, DayAttendanceInput>();
  for (const att of attendances) {
    if (att.businessDate === businessDate) {
      attendanceByProfile.set(att.profileId, att);
    }
  }

  function describe(
    shift: DayShiftInput | null,
    att: DayAttendanceInput | null,
  ): Pick<DayEntry, "kind" | "label"> {
    if (att?.isVoid) return { kind: "ABSENT", label: "미근무" };
    if (att?.clockInAt) {
      if (att.clockOutAt) {
        return {
          kind: "WORKED",
          label: formatKstRange(att.clockInAt, att.clockOutAt),
        };
      }
      const clockIn = formatKstTime(att.clockInAt);
      // 마감한 오늘은 끝난 영업일이다. 마감은 사장의 미퇴근을 막지 않는다.
      return over
        ? { kind: "MISSING_CLOCK_OUT", label: `${clockIn}~퇴근 미체크` }
        : { kind: "WORKING", label: `${clockIn}~근무 중` };
    }
    if (shift?.isAbsent) return { kind: "ABSENT", label: "미근무" };
    if (!shift || (over && attendancesLoaded)) {
      return { kind: "NO_RECORD", label: "출근 기록 없음" };
    }
    const range = formatKstRange(shift.scheduledStartAt, shift.scheduledEndAt);
    return {
      kind: "SCHEDULED",
      label: isToday || over ? `예정 ${range}` : range,
    };
  }

  function toEntry(
    shift: DayShiftInput | null,
    att: DayAttendanceInput | null,
  ): DayEntry {
    const person = shift ?? att;
    return {
      key: shift ? `shift:${shift.id}` : `attendance:${att?.profileId ?? ""}`,
      profileId: person?.profileId ?? "",
      staffName: person?.staffName ?? "",
      shiftId: shift?.id ?? null,
      scheduledStartAt: shift?.scheduledStartAt ?? null,
      scheduledEndAt: shift?.scheduledEndAt ?? null,
      clockInAt: att?.clockInAt ?? null,
      clockOutAt: att?.clockOutAt ?? null,
      isAdjusted: att?.isAdjusted ?? false,
      breakMinutes: att?.breakMinutes ?? null,
      ...describe(shift, att),
    };
  }

  const entries: DayEntry[] = [];
  const scheduledProfiles = new Set<string>();
  for (const shift of shifts) {
    scheduledProfiles.add(shift.profileId);
    entries.push(toEntry(shift, attendanceByProfile.get(shift.profileId) ?? null));
  }

  const unscheduled = [...attendanceByProfile.values()]
    .filter((att) => !scheduledProfiles.has(att.profileId))
    .sort((a, b) => (a.clockInAt ?? "").localeCompare(b.clockInAt ?? ""));
  for (const att of unscheduled) {
    entries.push(toEntry(null, att));
  }

  return entries;
}

const HOUR_MS = 60 * 60 * 1000;
const KST_OFFSET_HOURS = 9;

export interface TimelineRange {
  startMs: number;
  endMs: number;
}

/** 주어진 시각을 모두 감싸는 정시 단위 범위. KST는 UTC와 정시 차이라 UTC 정시로 자른다. */
export function computeTimelineRange(
  points: (string | null | undefined)[],
): TimelineRange | null {
  const times = points
    .filter((p): p is string => typeof p === "string")
    .map((p) => Date.parse(p))
    .filter((ms) => !Number.isNaN(ms));
  if (times.length === 0) return null;

  const startMs = Math.floor(Math.min(...times) / HOUR_MS) * HOUR_MS;
  const endMs = Math.max(
    Math.ceil(Math.max(...times) / HOUR_MS) * HOUR_MS,
    startMs + HOUR_MS,
  );
  return { startMs, endMs };
}

export interface TimelineBar {
  leftPct: number;
  widthPct: number;
}

/** `endIso`가 없으면(근무 중·영업 중) 범위 끝까지 그린다. */
export function timelineBar(
  range: TimelineRange,
  startIso: string,
  endIso: string | null,
): TimelineBar {
  const span = range.endMs - range.startMs;
  const clamp = (ms: number) => Math.min(Math.max(ms, range.startMs), range.endMs);
  const start = clamp(Date.parse(startIso));
  const end = endIso ? clamp(Date.parse(endIso)) : range.endMs;
  const leftPct = ((start - range.startMs) / span) * 100;
  return { leftPct, widthPct: Math.max(((end - start) / span) * 100, 0) };
}

const MAX_TIMELINE_TICKS = 12;

export function timelineHourTicks(
  range: TimelineRange,
): { label: string; leftPct: number }[] {
  const span = range.endMs - range.startMs;
  // 하루 영업은 12시간 안쪽이라 1시간 간격이다. 퇴근 체크가 며칠 뒤에 찍힌 기록처럼
  // 범위가 길면 눈금이 겹치지 않게 간격을 넓힌다.
  const stepMs = Math.ceil(span / HOUR_MS / MAX_TIMELINE_TICKS) * HOUR_MS;
  const ticks: { label: string; leftPct: number }[] = [];
  for (let ms = range.startMs; ms < range.endMs; ms += stepMs) {
    const kstHour = (new Date(ms).getUTCHours() + KST_OFFSET_HOURS) % 24;
    ticks.push({
      label: String(kstHour).padStart(2, "0"),
      leftPct: ((ms - range.startMs) / span) * 100,
    });
  }
  return ticks;
}
