import { describe, expect, it } from "vitest";
import {
  SIGNED_URL_AUTO_RELOAD_MIN_INTERVAL_MS,
  createSignedUrlReloadGate,
  isSignedImageBroken,
  shouldAutoReloadSignedUrl,
} from "./signed-url-reload";

const T0 = 1_800_000_000_000;

describe("isSignedImageBroken (Issue #33 · M-9)", () => {
  const EXPIRED = "https://example.supabase.co/object/sign/a.jpg?token=old";
  const FRESH = "https://example.supabase.co/object/sign/a.jpg?token=new";

  it("실패 기록이 없으면 사진을 보여 준다", () => {
    expect(isSignedImageBroken(EXPIRED, null)).toBe(false);
  });

  it("실패한 주소 그대로면 자리표시를 보여 준다", () => {
    expect(isSignedImageBroken(EXPIRED, EXPIRED)).toBe(true);
  });

  it("주소가 새로 발급되면 자리표시를 풀고 다시 시도한다", () => {
    expect(isSignedImageBroken(FRESH, EXPIRED)).toBe(false);
  });

  it("서버가 주소를 발급하지 못했으면(null) 자리표시를 보여 준다", () => {
    expect(isSignedImageBroken(null, null)).toBe(true);
    expect(isSignedImageBroken(undefined, null)).toBe(true);
    expect(isSignedImageBroken("", null)).toBe(true);
  });
});

describe("createSignedUrlReloadGate — 한꺼번에 깨진 사진은 갱신 한 번으로 묶는다", () => {
  it("첫 요청은 통과하고 간격 안의 요청은 막는다", () => {
    const gate = createSignedUrlReloadGate();

    expect(gate.tryAcquire(T0)).toBe(true);
    expect(gate.tryAcquire(T0 + 1)).toBe(false);
    expect(
      gate.tryAcquire(T0 + SIGNED_URL_AUTO_RELOAD_MIN_INTERVAL_MS - 1),
    ).toBe(false);
  });

  it("간격이 지나면 다시 통과한다", () => {
    const gate = createSignedUrlReloadGate();

    gate.tryAcquire(T0);
    expect(gate.tryAcquire(T0 + SIGNED_URL_AUTO_RELOAD_MIN_INTERVAL_MS)).toBe(
      true,
    );
  });

  it("막힌 요청은 간격을 늘리지 않는다", () => {
    const gate = createSignedUrlReloadGate(1_000);

    gate.tryAcquire(T0);
    expect(gate.tryAcquire(T0 + 900)).toBe(false);
    expect(gate.tryAcquire(T0 + 1_000)).toBe(true);
  });

  it("갱신을 시작하지 못해 release하면 바로 다시 통과한다", () => {
    const gate = createSignedUrlReloadGate();

    gate.tryAcquire(T0);
    gate.release();
    expect(gate.tryAcquire(T0 + 1)).toBe(true);
  });

  it("기기 시계가 뒤로 돌아가도 막히지 않는다", () => {
    const gate = createSignedUrlReloadGate();

    gate.tryAcquire(T0);
    expect(gate.tryAcquire(T0 - 60_000)).toBe(true);
  });
});

describe("shouldAutoReloadSignedUrl — 자동 재발급은 사진당 한 번", () => {
  it("처음 깨진 사진은 자동으로 재발급을 시도한다", () => {
    const gate = createSignedUrlReloadGate();

    expect(
      shouldAutoReloadSignedUrl({ hasAutoReloaded: false, gate, now: T0 }),
    ).toBe(true);
  });

  it("이미 한 번 시도한 사진은 다시 자동으로 시도하지 않는다 (없는 파일 무한 갱신 방지)", () => {
    const gate = createSignedUrlReloadGate();

    expect(
      shouldAutoReloadSignedUrl({ hasAutoReloaded: true, gate, now: T0 }),
    ).toBe(false);
    // 시도하지 않았으므로 다른 사진의 요청을 막지 않는다.
    expect(gate.tryAcquire(T0)).toBe(true);
  });

  it("여러 장이 동시에 깨지면 한 장만 갱신을 시작한다", () => {
    const gate = createSignedUrlReloadGate();

    const started = [0, 1, 2, 3].map((offset) =>
      shouldAutoReloadSignedUrl({
        hasAutoReloaded: false,
        gate,
        now: T0 + offset,
      }),
    );

    expect(started).toEqual([true, false, false, false]);
  });
});
