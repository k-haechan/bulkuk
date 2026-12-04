/**
 * KST(UTC+09:00) 기준 오전 06:00 영업일 경계로 `YYYY-MM-DD` 영업일 문자열을 계산한다.
 * - 예: 12월 2일 05:59 KST → `2026-12-01`
 * - 예: 12월 2일 06:00 KST → `2026-12-02`
 */
export function getKstBusinessDate(now: Date = new Date()): string {
  // KST (+09:00) minus 6-hour business-day boundary = UTC +03:00
  const shifted = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}
