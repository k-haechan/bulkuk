import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  buildAttendanceAdjustedPayload,
  buildAttendanceCheckPayload,
  buildInquiryCreatedPayload,
  buildShiftRequestedPayload,
  buildStoreClosedPayload,
  buildUrgentSupplyPayload,
  notifyDiscord,
  type DiscordMessagePayload,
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

  // GitHub Issue #33: without `allowed_mentions` Discord parses every mention it
  // finds in the message. User-typed text must never be able to ping anyone, while
  // the URGENT inquiry mention of the developer must keep working.
  describe("allowed_mentions", () => {
    const HOSTILE_TEXT = "@everyone @here <@&111111111111111111> <@222222222222222222>";

    async function sendAndReadBody(
      channel: Parameters<typeof notifyDiscord>[0],
      payload: DiscordMessagePayload,
    ): Promise<Record<string, unknown>> {
      process.env.DISCORD_WEBHOOK_ATTENDANCE = "https://discord.com/api/webhooks/a/t";
      process.env.DISCORD_WEBHOOK_OPERATIONS = "https://discord.com/api/webhooks/o/t";
      process.env.DISCORD_WEBHOOK_SUPPORT = "https://discord.com/api/webhooks/s/t";
      const mockFetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      globalThis.fetch = mockFetch as unknown as typeof fetch;

      await notifyDiscord(channel, payload);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      return JSON.parse(
        (mockFetch.mock.calls[0]?.[1] as RequestInit).body as string,
      ) as Record<string, unknown>;
    }

    function inquiryPayload(
      category: "BUG" | "FEATURE" | "HOWTO" | "URGENT",
    ): DiscordMessagePayload {
      return buildInquiryCreatedPayload({
        inquiryId: "inq-1",
        category,
        title: HOSTILE_TEXT,
        description: HOSTILE_TEXT,
        reporterName: "김크루",
        reporterRole: "CREW",
        routePath: "/support",
        hasScreenshot: false,
      });
    }

    it.each<[string, Parameters<typeof notifyDiscord>[0], () => DiscordMessagePayload]>([
      [
        "문의 제목·내용",
        "DEVELOPER_SUPPORT",
        () => inquiryPayload("BUG"),
      ],
      [
        "대타·근무 변경 사유",
        "ATTENDANCE_SHIFT",
        () =>
          buildShiftRequestedPayload({
            businessDate: "2026-12-09",
            requesterName: "김크루",
            requesterRole: "CREW",
            note: HOSTILE_TEXT,
          }),
      ],
      [
        "출퇴근 보정 사유",
        "ATTENDANCE_SHIFT",
        () =>
          buildAttendanceAdjustedPayload({
            businessDate: "2026-12-09",
            targetName: "김크루",
            actorName: "이매니저",
            actorRole: "MANAGER",
            reason: HOSTILE_TEXT,
          }),
      ],
      [
        "내일 오픈 전달사항",
        "OPERATIONS",
        () =>
          buildStoreClosedPayload({
            businessDate: "2026-12-09",
            actorName: "이매니저",
            actorRole: "MANAGER",
            closedAt: "2026-12-09T15:00:00Z",
            checkedCount: 3,
            totalManuals: 3,
            handoverMemo: HOSTILE_TEXT,
            noHandoverIssue: false,
            pendingSuppliesCount: 0,
            urgentSuppliesCount: 0,
            selfClockedOut: false,
          }),
      ],
      [
        "긴급 필요 물품명·메모",
        "OPERATIONS",
        () =>
          buildUrgentSupplyPayload({
            itemName: HOSTILE_TEXT,
            quantityNote: HOSTILE_TEXT,
            requesterName: "김크루",
            requesterRole: "CREW",
          }),
      ],
    ])("suppresses every mention typed into %s", async (_label, channel, build) => {
      const body = await sendAndReadBody(channel, build());

      // The typed text is still delivered as text; only the ping is disabled.
      expect(JSON.stringify(body.embeds)).toContain("@everyone");
      expect(body.allowed_mentions).toEqual({ parse: [] });
    });

    it("keeps the developer mention on URGENT inquiries and allows only that user id", async () => {
      process.env.DISCORD_DEVELOPER_USER_ID = "123456789012345678";

      const body = await sendAndReadBody("DEVELOPER_SUPPORT", inquiryPayload("URGENT"));

      expect(body.content).toBe("<@123456789012345678>");
      expect(body.allowed_mentions).toEqual({
        parse: [],
        users: ["123456789012345678"],
      });
    });

    it("does not allow any user mention on non-URGENT inquiries", async () => {
      process.env.DISCORD_DEVELOPER_USER_ID = "123456789012345678";

      const body = await sendAndReadBody("DEVELOPER_SUPPORT", inquiryPayload("HOWTO"));

      expect(body.content).toBeUndefined();
      expect(body.allowed_mentions).toEqual({ parse: [] });
    });

    it.each(["everyone", "&111111111111111111", "123 456", "<@123>"])(
      "still delivers the URGENT inquiry without a mention when DISCORD_DEVELOPER_USER_ID is malformed (%s)",
      async (badId) => {
        // A non-snowflake in `allowed_mentions.users` makes Discord reject the whole
        // message, which would drop the urgent alert itself.
        process.env.DISCORD_DEVELOPER_USER_ID = badId;

        const body = await sendAndReadBody("DEVELOPER_SUPPORT", inquiryPayload("URGENT"));

        expect(body.content).toBeUndefined();
        expect(body.allowed_mentions).toEqual({ parse: [] });
        expect((body.embeds as unknown[]).length).toBe(1);
      },
    );

    it("sends only the documented webhook fields", async () => {
      process.env.DISCORD_DEVELOPER_USER_ID = "123456789012345678";

      const body = await sendAndReadBody("DEVELOPER_SUPPORT", inquiryPayload("URGENT"));

      expect(Object.keys(body).sort()).toEqual([
        "allowed_mentions",
        "content",
        "embeds",
        "username",
      ]);
    });
  });
});
