import { afterEach, describe, expect, it, vi } from "vitest";
import {
  REACHABILITY_PROBE_PATH,
  REACHABILITY_TIMEOUT_MS,
  isAppReachable,
} from "./reachability";

afterEach(() => {
  vi.useRealTimers();
});

describe("isAppReachable", () => {
  it("정적 자산에 캐시 없는 HEAD 요청을 보내고 2xx면 true", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));

    const result = await isAppReachable(fetchImpl);

    expect(result).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      REACHABILITY_PROBE_PATH,
      expect.objectContaining({ method: "HEAD", cache: "no-store" }),
    );
  });

  it("서버가 오류 상태로 응답하면 false", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 503 }));

    expect(await isAppReachable(fetchImpl)).toBe(false);
  });

  it("네트워크 오류로 요청이 거부되면 예외 없이 false", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    expect(await isAppReachable(fetchImpl)).toBe(false);
  });

  it("제한 시간 안에 응답이 없으면 요청을 중단하고 false", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetchImpl = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const pending = isAppReachable(fetchImpl);
    await vi.advanceTimersByTimeAsync(REACHABILITY_TIMEOUT_MS);

    expect(await pending).toBe(false);
    expect(aborted).toBe(true);
  });
});
