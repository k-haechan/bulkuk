/**
 * 브라우저 온라인 여부를 읽고 구독하는 작은 저장소입니다.
 *
 * `navigator.onLine`은 "네트워크 인터페이스가 있다" 수준의 신호라서 true여도
 * 요청이 실패할 수 있습니다. false일 때만 확실한 오프라인으로 취급합니다.
 */

const ONLINE_EVENTS = ["online", "offline"] as const;

/** 브라우저가 명시적으로 오프라인이라고 알려 줄 때만 true입니다. */
export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** `useSyncExternalStore`용 클라이언트 스냅숏 — 온라인이면 true. */
export function getOnlineSnapshot(): boolean {
  return !isBrowserOffline();
}

/** 서버 렌더와 하이드레이션 첫 패스에서는 온라인으로 가정합니다. */
export function getOnlineServerSnapshot(): boolean {
  return true;
}

/** `online`/`offline` 이벤트를 구독하고 해제 함수를 돌려줍니다. */
export function subscribeOnlineStatus(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  for (const eventName of ONLINE_EVENTS) {
    window.addEventListener(eventName, onChange);
  }
  return () => {
    for (const eventName of ONLINE_EVENTS) {
      window.removeEventListener(eventName, onChange);
    }
  };
}
