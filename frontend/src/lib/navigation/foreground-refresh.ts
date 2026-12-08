/**
 * 앱이 다시 화면에 보일 때 서버 데이터를 새로 받아 올지 판단합니다
 * (GitHub Issue #33 · H-5).
 *
 * 매장 상태(전일 미마감, 오늘 마감 여부)는 다른 직원의 행동으로 바뀌는데,
 * iOS 홈 화면 PWA에는 새로고침 UI가 없어 열어 둔 화면이 계속 옛 상태로 남습니다.
 */

/** 연달아 오는 복귀 이벤트(visibilitychange·pageshow·online)를 한 번으로 묶는 최소 간격. */
export const FOREGROUND_REFRESH_MIN_INTERVAL_MS = 10_000;

export interface ForegroundRefreshInput {
  /** 현재 시각(ms). */
  now: number;
  /** 마지막으로 서버 데이터를 받은 시각(ms). */
  lastRefreshAt: number;
  isVisible: boolean;
  isOnline: boolean;
}

export function shouldRefreshOnForeground({
  now,
  lastRefreshAt,
  isVisible,
  isOnline,
}: ForegroundRefreshInput): boolean {
  if (!isVisible || !isOnline) return false;

  const elapsedMs = now - lastRefreshAt;
  // 기기 시계가 뒤로 돌아가면 경과 시간이 음수가 됩니다. 이때는 갱신 쪽이 안전합니다.
  return elapsedMs < 0 || elapsedMs >= FOREGROUND_REFRESH_MIN_INTERVAL_MS;
}
