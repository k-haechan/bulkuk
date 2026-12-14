const KST_TIMEZONE = "Asia/Seoul";

export function formatKstTime(iso: string | Date): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return typeof iso === "string" ? iso : "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: KST_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatKstDateTime(iso: string | Date): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return typeof iso === "string" ? iso : "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: KST_TIMEZONE,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatBusinessDateKr(businessDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDate);
  if (!match) return businessDate;
  const [, yearStr, monthStr, dayStr] = match;
  const utc = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr)),
  );
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
  const dayLabel = weekdays[utc.getUTCDay()] ?? "";
  return `${Number(monthStr)}월 ${Number(dayStr)}일 (${dayLabel})`;
}

export function getKstYearMonth(businessDate: string): string {
  return businessDate.slice(0, 7);
}

export function formatDurationMinutes(totalMinutes: number): string {
  const safe = Math.max(0, Math.floor(totalMinutes));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (hours === 0) return `${minutes}분`;
  if (minutes === 0) return `${hours}시간`;
  return `${hours}시간 ${minutes}분`;
}

export function formatWon(amount: number): string {
  return `${Math.round(amount).toLocaleString("ko-KR")}원`;
}

/**
 * Converts a YYYY-MM-DD business date + HH:MM (KST) + optional overnight (+1 day) flag into an ISO timestamptz string.
 */
export function buildKstTimestamp(
  businessDate: string,
  hhmm: string,
  nextDay: boolean = false,
): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDate);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const utcMs =
    Date.UTC(year, month - 1, day + (nextDay ? 1 : 0), hour - 9, minute, 0, 0);
  return new Date(utcMs).toISOString();
}

/**
 * Extracts KST HH:MM and whether timestamp falls on the next calendar day compared to businessDate.
 */
export function extractKstTimeParts(
  iso: string,
  businessDate: string,
): { hhmm: string; nextDay: boolean } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { hhmm: "17:00", nextDay: false };
  }
  const shifted = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const calDate = shifted.toISOString().slice(0, 10);
  const hhmm = shifted.toISOString().slice(11, 16);
  return {
    hhmm,
    nextDay: calDate > businessDate,
  };
}

/**
 * Rewrites a timestamp as Korean wall-clock time with an explicit offset:
 * `2026-12-14T08:02:00+00:00` → `2026-12-14T17:02:00+09:00` (seconds precision).
 * For machine readers (the bot-query API) that must not do the +9h shift themselves.
 * Returns `null` when the value is not a timestamp.
 */
export function toKstIsoString(iso: string): string | null {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  const shifted = new Date(ms + 9 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 19)}+09:00`;
}
