import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getOnlineServerSnapshot,
  getOnlineSnapshot,
  isBrowserOffline,
  subscribeOnlineStatus,
} from "./online-status";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isBrowserOffline / getOnlineSnapshot", () => {
  it("navigator가 없는 서버 환경에서는 온라인으로 본다", () => {
    vi.stubGlobal("navigator", undefined);

    expect(isBrowserOffline()).toBe(false);
    expect(getOnlineSnapshot()).toBe(true);
  });

  it("navigator.onLine이 false일 때만 오프라인으로 본다", () => {
    vi.stubGlobal("navigator", { onLine: false });

    expect(isBrowserOffline()).toBe(true);
    expect(getOnlineSnapshot()).toBe(false);
  });

  it("navigator.onLine이 true면 온라인으로 본다", () => {
    vi.stubGlobal("navigator", { onLine: true });

    expect(isBrowserOffline()).toBe(false);
    expect(getOnlineSnapshot()).toBe(true);
  });

  it("서버 스냅숏은 항상 온라인이다", () => {
    vi.stubGlobal("navigator", { onLine: false });

    expect(getOnlineServerSnapshot()).toBe(true);
  });
});

describe("subscribeOnlineStatus", () => {
  it("online·offline 이벤트를 구독하고 해제한다", () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    vi.stubGlobal("window", { addEventListener, removeEventListener });
    const onChange = vi.fn();

    const unsubscribe = subscribeOnlineStatus(onChange);

    expect(addEventListener.mock.calls).toEqual([
      ["online", onChange],
      ["offline", onChange],
    ]);

    unsubscribe();

    expect(removeEventListener.mock.calls).toEqual([
      ["online", onChange],
      ["offline", onChange],
    ]);
  });

  it("window가 없는 서버 환경에서는 아무것도 구독하지 않는다", () => {
    vi.stubGlobal("window", undefined);

    const unsubscribe = subscribeOnlineStatus(vi.fn());

    expect(() => unsubscribe()).not.toThrow();
  });
});
