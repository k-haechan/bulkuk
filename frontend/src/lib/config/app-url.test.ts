import { afterEach, describe, expect, it, vi } from "vitest";
import { getAppBaseUrl, parseAppBaseUrl } from "./app-url";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("parseAppBaseUrl", () => {
  it("https URL의 origin만 돌려준다", () => {
    expect(parseAppBaseUrl("https://bulkuk.example.com")).toEqual({
      ok: true,
      origin: "https://bulkuk.example.com",
    });
  });

  it("후행 슬래시·경로·쿼리를 버린다", () => {
    expect(parseAppBaseUrl(" https://bulkuk.example.com/app/?x=1 ")).toEqual({
      ok: true,
      origin: "https://bulkuk.example.com",
    });
  });

  it("로컬 개발용 http와 포트를 허용한다", () => {
    expect(parseAppBaseUrl("http://localhost:3000")).toEqual({
      ok: true,
      origin: "http://localhost:3000",
    });
  });

  it.each([undefined, null, "", "   "])("값이 없으면 MISSING (%j)", (raw) => {
    expect(parseAppBaseUrl(raw)).toEqual({ ok: false, reason: "MISSING" });
  });

  it.each([
    "bulkuk.example.com",
    "javascript:alert(1)",
    "ftp://bulkuk.example.com",
    "https://user:pass@bulkuk.example.com",
    "https://",
  ])("http(s) URL이 아니거나 자격 증명이 섞이면 INVALID (%s)", (raw) => {
    expect(parseAppBaseUrl(raw)).toEqual({ ok: false, reason: "INVALID" });
  });
});

describe("getAppBaseUrl", () => {
  it("NEXT_PUBLIC_APP_URL의 origin을 돌려준다", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://bulkuk.example.com/");

    expect(getAppBaseUrl()).toBe("https://bulkuk.example.com");
  });

  it("설정이 없으면 null을 돌려주고 서버 로그에 남긴다", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(getAppBaseUrl()).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("NEXT_PUBLIC_APP_URL"),
    );
  });

  it("값이 잘못되면 null을 돌려주고 값 자체는 로그에 남기지 않는다", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "javascript:alert(1)");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(getAppBaseUrl()).toBeNull();
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain("javascript:");
  });
});
