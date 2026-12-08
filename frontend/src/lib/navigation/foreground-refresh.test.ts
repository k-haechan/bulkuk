import { describe, expect, it } from "vitest";
import {
  FOREGROUND_REFRESH_MIN_INTERVAL_MS,
  shouldRefreshOnForeground,
} from "./foreground-refresh";

const BASE = 1_800_000_000_000;

describe("shouldRefreshOnForeground", () => {
  it("화면이 다시 보이고 마지막 갱신 후 충분히 지났으면 갱신한다", () => {
    const result = shouldRefreshOnForeground({
      now: BASE + FOREGROUND_REFRESH_MIN_INTERVAL_MS,
      lastRefreshAt: BASE,
      isVisible: true,
      isOnline: true,
      pathname: "/",
    });

    expect(result).toBe(true);
  });

  it("마지막 갱신 직후에는 다시 갱신하지 않는다", () => {
    const result = shouldRefreshOnForeground({
      now: BASE + FOREGROUND_REFRESH_MIN_INTERVAL_MS - 1,
      lastRefreshAt: BASE,
      isVisible: true,
      isOnline: true,
      pathname: "/",
    });

    expect(result).toBe(false);
  });

  it("화면이 가려진 상태에서는 갱신하지 않는다", () => {
    const result = shouldRefreshOnForeground({
      now: BASE + 60_000,
      lastRefreshAt: BASE,
      isVisible: false,
      isOnline: true,
      pathname: "/",
    });

    expect(result).toBe(false);
  });

  it("오프라인에서는 갱신하지 않는다 (실패한 갱신이 화면을 오류로 바꾸지 않도록)", () => {
    const result = shouldRefreshOnForeground({
      now: BASE + 60_000,
      lastRefreshAt: BASE,
      isVisible: true,
      isOnline: false,
      pathname: "/",
    });

    expect(result).toBe(false);
  });

  it.each(["/operations/close", "/operations/close/"])(
    "입력 중인 마감 위저드(%s)에서는 자동 갱신하지 않는다",
    (pathname) => {
      const result = shouldRefreshOnForeground({
        now: BASE + 60_000,
        lastRefreshAt: BASE,
        isVisible: true,
        isOnline: true,
        pathname,
      });

      expect(result).toBe(false);
    },
  );

  it("마감 위저드와 이름만 비슷한 경로는 갱신한다", () => {
    const result = shouldRefreshOnForeground({
      now: BASE + 60_000,
      lastRefreshAt: BASE,
      isVisible: true,
      isOnline: true,
      pathname: "/operations",
    });

    expect(result).toBe(true);
  });

  it("기기 시계가 뒤로 돌아가 경과 시간이 음수여도 갱신한다", () => {
    const result = shouldRefreshOnForeground({
      now: BASE - 5_000,
      lastRefreshAt: BASE,
      isVisible: true,
      isOnline: true,
      pathname: "/",
    });

    expect(result).toBe(true);
  });
});
