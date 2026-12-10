/**
 * 근무 시간 슬라이더가 쓰는 시간 모델 (GitHub Issue #80).
 *
 * 시각을 "영업일 0시(KST)부터 지난 분"으로 다룬다. 17:00은 1020, 다음 날 01:00은 1500이다.
 * 자정을 넘겼는지가 숫자 크기에 들어 있어 `자정 경과` 체크가 필요 없다.
 */

const KST_OFFSET_MIN = 9 * 60;
const DAY_MIN = 24 * 60;
const MINUTE_MS = 60 * 1000;

/** 손잡이가 움직이는 단위이자 출근·퇴근 사이의 최소 간격. */
export const SHIFT_TIME_STEP_MIN = 30;

/** 기본 축: 낮 12:00 ~ 익일 06:00. */
const DEFAULT_AXIS_MIN = 12 * 60;
const DEFAULT_AXIS_MAX = 30 * 60;

/** 기본 근무 시간이 들어갈 수 있는 영업일 창: 06:00 ~ 익일 06:00 (DB CHECK와 같은 값). */
const BUSINESS_WINDOW_MIN = 6 * 60;
const BUSINESS_WINDOW_MAX = 30 * 60;

export interface MinuteRange {
  startMin: number;
  endMin: number;
}

export interface SliderAxis {
  minMin: number;
  maxMin: number;
}

export interface ShiftTimeDefaults {
  weekday: MinuteRange;
  /** 토·일. */
  weekend: MinuteRange;
}

/** 매장 설정을 읽지 못했을 때 쓰는 값. 마이그레이션의 컬럼 기본값과 같다. */
export const FALLBACK_SHIFT_TIME_DEFAULTS: ShiftTimeDefaults = {
  weekday: { startMin: 17 * 60, endMin: 23 * 60 },
  weekend: { startMin: 17 * 60, endMin: 25 * 60 },
};

function businessDateStartMs(businessDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDate);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Date.UTC는 13월·40일도 넘겨 계산하므로 되돌려 같은 날짜인지 확인한다.
  if (new Date(ms).toISOString().slice(0, 10) !== businessDate) return null;
  return ms - KST_OFFSET_MIN * MINUTE_MS;
}

export function isoToBusinessMinutes(
  iso: string,
  businessDate: string,
): number | null {
  const startMs = businessDateStartMs(businessDate);
  const ms = Date.parse(iso);
  if (startMs === null || Number.isNaN(ms)) return null;
  return Math.round((ms - startMs) / MINUTE_MS);
}

export function businessMinutesToIso(
  businessDate: string,
  minutes: number,
): string | null {
  const startMs = businessDateStartMs(businessDate);
  if (startMs === null || !Number.isFinite(minutes)) return null;
  return new Date(startMs + minutes * MINUTE_MS).toISOString();
}

export function formatBusinessMinutes(minutes: number): string {
  const dayOffset = Math.floor(minutes / DAY_MIN);
  const inDay = minutes - dayOffset * DAY_MIN;
  const hhmm = `${String(Math.floor(inDay / 60)).padStart(2, "0")}:${String(inDay % 60).padStart(2, "0")}`;
  if (dayOffset < 0) return `전일 ${hhmm}`;
  if (dayOffset > 0) return `익일 ${hhmm}`;
  return hhmm;
}

export function formatMinuteRange(range: MinuteRange): string {
  return `${formatBusinessMinutes(range.startMin)} ~ ${formatBusinessMinutes(range.endMin)}`;
}

/** 기본 축에 담기지 않는 기존 일정은 정시 단위로 축을 넓혀 담는다. */
export function resolveSliderAxis(range: MinuteRange): SliderAxis {
  return {
    minMin: Math.min(DEFAULT_AXIS_MIN, Math.floor(range.startMin / 60) * 60),
    maxMin: Math.max(DEFAULT_AXIS_MAX, Math.ceil(range.endMin / 60) * 60),
  };
}

/**
 * 손잡이 하나를 옮긴 결과. 옮긴 손잡이만 30분 단위로 맞추고 반대쪽은 건드리지 않는다
 * (23:10 같은 기존 값이 저절로 바뀌지 않게 한다).
 */
export function moveRangeThumb(
  range: MinuteRange,
  thumb: "start" | "end",
  rawMinutes: number,
  axis: SliderAxis,
): MinuteRange {
  const step = SHIFT_TIME_STEP_MIN;
  const snapped = Math.round(rawMinutes / step) * step;
  if (thumb === "start") {
    const latest = Math.floor((range.endMin - step) / step) * step;
    return {
      startMin: Math.max(axis.minMin, Math.min(snapped, latest)),
      endMin: range.endMin,
    };
  }
  const earliest = Math.ceil((range.startMin + step) / step) * step;
  return {
    startMin: range.startMin,
    endMin: Math.min(axis.maxMin, Math.max(snapped, earliest)),
  };
}

/** 토·일이면 주말. 클라이언트 시간대와 무관하게 날짜 문자열만으로 계산한다. */
export function isWeekendBusinessDate(businessDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDate);
  if (!match) return false;
  const day = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  ).getUTCDay();
  return day === 0 || day === 6;
}

export function defaultRangeForDate(
  businessDate: string,
  defaults: ShiftTimeDefaults,
): MinuteRange {
  return isWeekendBusinessDate(businessDate) ? defaults.weekend : defaults.weekday;
}

/** 기본 근무 시간으로 저장할 수 있는 구간인지. `stores`의 CHECK 제약과 같은 규칙이다. */
export function isValidDefaultRange(range: MinuteRange): boolean {
  const { startMin, endMin } = range;
  return (
    Number.isInteger(startMin) &&
    Number.isInteger(endMin) &&
    startMin % SHIFT_TIME_STEP_MIN === 0 &&
    endMin % SHIFT_TIME_STEP_MIN === 0 &&
    startMin >= BUSINESS_WINDOW_MIN &&
    endMin <= BUSINESS_WINDOW_MAX &&
    startMin < endMin
  );
}

/** `stores`에서 기본 근무 시간으로 읽는 열. */
export const SHIFT_TIME_DEFAULT_COLUMNS =
  "weekday_shift_start_min, weekday_shift_end_min, weekend_shift_start_min, weekend_shift_end_min";

export interface ShiftTimeDefaultsRow {
  weekday_shift_start_min: number;
  weekday_shift_end_min: number;
  weekend_shift_start_min: number;
  weekend_shift_end_min: number;
}

/** 행을 읽지 못했거나 값이 잘못됐으면 그 구간만 코드 기본값으로 대신한다. */
export function toShiftTimeDefaults(
  row: ShiftTimeDefaultsRow | null | undefined,
): ShiftTimeDefaults {
  if (!row) return FALLBACK_SHIFT_TIME_DEFAULTS;
  const weekday = {
    startMin: row.weekday_shift_start_min,
    endMin: row.weekday_shift_end_min,
  };
  const weekend = {
    startMin: row.weekend_shift_start_min,
    endMin: row.weekend_shift_end_min,
  };
  return {
    weekday: isValidDefaultRange(weekday)
      ? weekday
      : FALLBACK_SHIFT_TIME_DEFAULTS.weekday,
    weekend: isValidDefaultRange(weekend)
      ? weekend
      : FALLBACK_SHIFT_TIME_DEFAULTS.weekend,
  };
}
