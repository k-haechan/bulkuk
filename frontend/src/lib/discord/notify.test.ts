import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  buildAttendanceCheckPayload,
  buildInquiryCreatedPayload,
  notifyDiscord,
} from "./notify";

describe("server-only Discord notify module", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  it("no-ops safely without throwing when webhook URL is unset", async () => {
    delete process.env.DISCORD_WEBHOOK_ATTENDANCE;
    const mockFetch = vi.fn();
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    await expect(
      notifyDiscord(
        "ATTENDANCE_SHIFT",
        buildAttendanceCheckPayload({
          action: "CLOCK_IN",
          staffName: "김크루",
          role: "CREW",
          businessDate: "2026-12-07",
          recordedAt: "2026-12-07T08:00:00Z",
          distanceM: 12.4,
        }),
      ),
    ).resolves.toBeUndefined();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("posts structured embed with persona username and swallows 429/5xx/network failures without throwing", async () => {
    process.env.DISCORD_WEBHOOK_ATTENDANCE =
      "https://discord.com/api/webhooks/test/token";
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockRejectedValueOnce(new Error("network down"));
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const payload = buildAttendanceCheckPayload({
      action: "CLOCK_OUT",
      staffName: "이매니저",
      role: "MANAGER",
      businessDate: "2026-12-07",
      recordedAt: "2026-12-07T16:10:00Z",
      distanceM: 8.2,
    });

    await expect(notifyDiscord("ATTENDANCE_SHIFT", payload)).resolves.toBeUndefined();
    await expect(notifyDiscord("ATTENDANCE_SHIFT", payload)).resolves.toBeUndefined();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const body = JSON.parse(
      (mockFetch.mock.calls[0]?.[1] as RequestInit).body as string,
    );
    expect(body.username).toBe("벌컥 근태봇");
    expect(body.embeds[0].title).toContain("퇴근 체크");
    expect(errSpy).toHaveBeenCalledTimes(2);
    errSpy.mockRestore();
  });

  it("mentions developer only for URGENT inquiries and links to /support/<id> without signed URLs", () => {
    process.env.DISCORD_DEVELOPER_USER_ID = "123456789";

    const urgent = buildInquiryCreatedPayload({
      inquiryId: "inq-99",
      category: "URGENT",
      title: "마감 버튼 오류",
      description: "마감 클릭 시 응답이 없어요",
      reporterName: "사장님",
      reporterRole: "OWNER",
      routePath: "/operations/close",
      hasScreenshot: true,
      appBaseUrl: "https://bulkuk-dev.workers.dev/",
    });
    expect(urgent.content).toBe("<@123456789>");
    expect(JSON.stringify(urgent.embeds)).toContain(
      "https://bulkuk-dev.workers.dev/support/inq-99",
    );

    const normal = buildInquiryCreatedPayload({
      inquiryId: "inq-100",
      category: "HOWTO",
      title: "휴게 입력 방법",
      description: "어디서 수정하나요?",
      reporterName: "김크루",
      reporterRole: "CREW",
      routePath: "/payroll",
      hasScreenshot: false,
    });
    expect(normal.content).toBeUndefined();
  });
});
