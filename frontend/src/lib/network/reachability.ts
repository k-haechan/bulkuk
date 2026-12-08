/**
 * 지금 앱 서버에 닿는지 가볍게 확인합니다 (GitHub Issue #33 · H-5).
 *
 * `router.refresh()`는 RSC 요청이 네트워크 오류로 실패하면 전체 페이지 이동으로
 * 폴백해, 서버에 닿지 않을 때는 화면이 브라우저 오류 페이지로 바뀌고 입력이
 * 사라집니다. 사용자가 누르지 않은 자동 갱신은 이 확인을 통과한 뒤에만 실행합니다.
 * `navigator.onLine`은 true여도 실제로는 끊겨 있을 수 있어 대신 쓸 수 없습니다.
 */

/** `proxy.ts` 매처에서 제외된 정적 자산 — Worker를 거치지 않아 요청 한도에 부담이 없습니다. */
export const REACHABILITY_PROBE_PATH = "/manifest.json";

export const REACHABILITY_TIMEOUT_MS = 3_000;

type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export async function isAppReachable(
  fetchImpl: FetchLike = fetch,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REACHABILITY_TIMEOUT_MS);

  try {
    const response = await fetchImpl(REACHABILITY_PROBE_PATH, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    // 연결 끊김·시간 초과는 "닿지 않음"이라는 정상 결과입니다.
    return false;
  } finally {
    clearTimeout(timer);
  }
}
