import {
  defaultRangeForDate,
  type ShiftTimeDefaults,
} from "@/lib/shifts/time-range";
import { buildKstTimestamp, extractKstTimeParts } from "@/lib/time/format";

export interface ClockFieldDefault {
  /** KST `HH:MM` */
  hhmm: string;
  /** 영업일 달력 날짜의 다음 날(자정 이후 새벽)인지 */
  nextDay: boolean;
}

/**
 * 매장 기본 퇴근 시각이 이미 기록된 출근 시각보다 늦지 않을 때 대신 쓰는 값: 영업일 다음 날
 * 01:00 (KST). 기본 근무 시간보다 늦게 출근한 날에 `퇴근 <= 출근`인 값을 채우지 않기 위해서다.
 */
const LATE_CLOCK_IN_CLOCK_OUT: ClockFieldDefault = { hhmm: "01:00", nextDay: true };

const DAY_MIN = 24 * 60;
const MINUTE_MS = 60_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function nextCalendarDate(businessDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDate);
  if (!match) return null;
  const next = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1),
  );
  return next.toISOString().slice(0, 10);
}

/** 영업일 00:00 KST부터 센 분(1440 이상이면 익일)을 입력란 값으로 바꾼다. */
function businessMinutesToClockField(minutes: number): ClockFieldDefault {
  const inDay = ((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return {
    hhmm: `${String(Math.floor(inDay / 60)).padStart(2, "0")}:${String(inDay % 60).padStart(2, "0")}`,
    nextDay: minutes >= DAY_MIN,
  };
}

function clockFieldToMs(businessDate: string, field: ClockFieldDefault): number | null {
  const iso = buildKstTimestamp(businessDate, field.hhmm, field.nextDay);
  return iso ? new Date(iso).getTime() : null;
}

/**
 * 근태 보정 시트가 출근 시각 입력란에 채워 둘 기본값을 정한다 (GitHub Issue #47, ADR-0021).
 *
 * 넘겨받은 시각(기존 출근 기록 또는 근무 예정 시작 시각)이 있으면 그 값을, 없으면 그
 * 영업일(평일·주말)의 매장 기본 출근 시각을 쓴다. 근무 일정 등록 화면과 같은 설정이다.
 */
export function resolveDefaultClockIn(input: {
  businessDate: string;
  existingClockInAt: string | null;
  shiftTimeDefaults: ShiftTimeDefaults;
}): ClockFieldDefault {
  const { businessDate, existingClockInAt, shiftTimeDefaults } = input;
  if (existingClockInAt) return extractKstTimeParts(existingClockInAt, businessDate);
  return businessMinutesToClockField(
    defaultRangeForDate(businessDate, shiftTimeDefaults).startMin,
  );
}

/**
 * 근태 보정 시트가 퇴근 시각 입력란에 채워 둘 기본값을 정한다.
 *
 * 넘겨받은 시각(기존 퇴근 기록 또는 근무 예정 종료 시각)이 있으면 그 값을, 없으면 그
 * 영업일(평일·주말)의 매장 기본 퇴근 시각을 쓴다(GitHub Issue #47, ADR-0021). 매장 기본
 * 퇴근 시각이 이미 기록된 출근 시각보다 늦지 않으면 영업일 다음 날 01:00으로 대신한다.
 * 그렇게 정한 시각이 아직 오지 않았으면 서버가 `CLOCK_TIME_IN_FUTURE`로 거부하므로
 * 현재 시각(분 단위로 내림)으로 바꾼다.
 *
 * 화면에 미리 채워 두는 값일 뿐이다. 저장할 수 있는 시각의 기준은 서버 시각이며,
 * 서버 검증은 이 함수와 무관하게 그대로 동작한다.
 */
export function resolveDefaultClockOut(input: {
  businessDate: string;
  existingClockOutAt: string | null;
  /** 이미 기록된 출근 시각. 매장 기본 퇴근 시각이 이보다 늦은지 확인하는 데만 쓴다. */
  existingClockInAt?: string | null;
  shiftTimeDefaults: ShiftTimeDefaults;
  now: Date;
}): ClockFieldDefault {
  const { businessDate, existingClockOutAt, shiftTimeDefaults, now } = input;

  let candidate: ClockFieldDefault;
  if (existingClockOutAt) {
    candidate = extractKstTimeParts(existingClockOutAt, businessDate);
  } else {
    candidate = businessMinutesToClockField(
      defaultRangeForDate(businessDate, shiftTimeDefaults).endMin,
    );
    const clockInMs = input.existingClockInAt
      ? new Date(input.existingClockInAt).getTime()
      : Number.NaN;
    const candidateMs = clockFieldToMs(businessDate, candidate);
    if (
      !Number.isNaN(clockInMs) &&
      candidateMs !== null &&
      candidateMs <= clockInMs
    ) {
      candidate = LATE_CLOCK_IN_CLOCK_OUT;
    }
  }

  const candidateIso = buildKstTimestamp(
    businessDate,
    candidate.hhmm,
    candidate.nextDay,
  );
  const nowMs = now.getTime();
  if (!candidateIso || Number.isNaN(nowMs)) return candidate;

  const flooredNowMs = Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
  if (new Date(candidateIso).getTime() <= flooredNowMs) return candidate;

  // 입력란은 영업일 당일과 그 다음 날(새벽)만 표현할 수 있다. 현재 시각이 그 범위
  // 밖이면(영업일이 아직 시작하지 않은 경우) 바꿔 채울 값이 없으므로 그대로 둔다.
  const nowKstDate = new Date(flooredNowMs + KST_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
  if (nowKstDate !== businessDate && nowKstDate !== nextCalendarDate(businessDate)) {
    return candidate;
  }

  return extractKstTimeParts(new Date(flooredNowMs).toISOString(), businessDate);
}
