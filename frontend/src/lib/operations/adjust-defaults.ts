import { buildKstTimestamp, extractKstTimeParts } from "@/lib/time/format";

export interface ClockFieldDefault {
  /** KST `HH:MM` */
  hhmm: string;
  /** 영업일 달력 날짜의 다음 날(자정 이후 새벽)인지 */
  nextDay: boolean;
}

/** 넘겨받은 퇴근 시각이 없을 때 쓰는 기본값: 영업일 다음 날 01:00 (KST) */
const FALLBACK_CLOCK_OUT: ClockFieldDefault = { hhmm: "01:00", nextDay: true };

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

/**
 * 근태 보정 시트가 퇴근 시각 입력란에 채워 둘 기본값을 정한다.
 *
 * 넘겨받은 시각(기존 퇴근 기록 또는 근무 예정 종료 시각)이 있으면 그 값을, 없으면
 * 영업일 다음 날 01:00을 쓴다. 다만 그 시각이 아직 오지 않았으면 서버가
 * `CLOCK_TIME_IN_FUTURE`로 거부하므로 현재 시각(분 단위로 내림)으로 바꾼다.
 *
 * 화면에 미리 채워 두는 값일 뿐이다. 저장할 수 있는 시각의 기준은 서버 시각이며,
 * 서버 검증은 이 함수와 무관하게 그대로 동작한다.
 */
export function resolveDefaultClockOut(input: {
  businessDate: string;
  existingClockOutAt: string | null;
  now: Date;
}): ClockFieldDefault {
  const { businessDate, existingClockOutAt, now } = input;

  const candidate = existingClockOutAt
    ? extractKstTimeParts(existingClockOutAt, businessDate)
    : FALLBACK_CLOCK_OUT;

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
