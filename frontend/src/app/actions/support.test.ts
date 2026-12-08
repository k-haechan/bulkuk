import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  mockGetAuthSessionState,
  mockInsertSingle,
  mockUpdateEq,
  mockNotifyDiscord,
  mockAfter,
  mockRevalidatePath,
} = vi.hoisted(() => ({
  mockGetAuthSessionState: vi.fn(),
  mockInsertSingle: vi.fn(),
  mockUpdateEq: vi.fn(),
  mockNotifyDiscord: vi.fn(),
  mockAfter: vi.fn((cb: () => Promise<void> | void) => {
    void cb();
  }),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("next/server", () => ({
  after: mockAfter,
}));

// 요청 헤더는 호출자가 조작할 수 있다. 링크 기준 URL이 헤더를 다시 읽기 시작하면
// 아래 M-1 회귀 테스트가 실패하도록 위조 값을 돌려준다.
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      host: "evil.example",
      "x-forwarded-host": "evil.example",
      "x-forwarded-proto": "https",
    }),
}));

vi.mock("@/lib/auth/session", () => ({
  getAuthSessionState: mockGetAuthSessionState,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    from: () => ({
      insert: () => ({
        select: () => ({
          single: mockInsertSingle,
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: mockUpdateEq,
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/discord/notify", async () => {
  const actual = await vi.importActual<typeof import("@/lib/discord/notify")>(
    "@/lib/discord/notify",
  );
  return {
    ...actual,
    notifyDiscord: mockNotifyDiscord,
  };
});

import {
  createSupportInquiryAction,
  updateInquiryStatusAction,
} from "./support";

describe("support Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function arrangeManagerInquiry() {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-mgr",
      profile: { id: "p-mgr", storeId: "s-1", name: "이매니저", role: "MANAGER" },
    });
    mockInsertSingle.mockResolvedValue({
      data: { id: "inq-123" },
      error: null,
    });
  }

  function sentDiscordPayloadJson(): string {
    return JSON.stringify(mockNotifyDiscord.mock.calls[0]?.[1]);
  }

  const INQUIRY_INPUT = {
    category: "BUG",
    title: "GPS 오류",
    description: "출근 버튼이 반응하지 않아요",
  } as const;

  it("builds the Discord detail link from NEXT_PUBLIC_APP_URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://bulkuk.example.com/");
    arrangeManagerInquiry();

    const res = await createSupportInquiryAction(INQUIRY_INPUT);

    expect(res.ok).toBe(true);
    expect(sentDiscordPayloadJson()).toContain(
      "https://bulkuk.example.com/support/inq-123",
    );
    expect(sentDiscordPayloadJson()).not.toContain("evil.example");
  });

  it("never falls back to spoofable request headers when NEXT_PUBLIC_APP_URL is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    arrangeManagerInquiry();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await createSupportInquiryAction(INQUIRY_INPUT);

    expect(res).toEqual({ ok: true, id: "inq-123" });
    expect(mockNotifyDiscord).toHaveBeenCalledTimes(1);
    expect(sentDiscordPayloadJson()).not.toContain("evil.example");
    expect(sentDiscordPayloadJson()).toContain("/support/inq-123");
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("NEXT_PUBLIC_APP_URL"),
    );
    consoleError.mockRestore();
  });

  it("still saves the inquiry when NEXT_PUBLIC_APP_URL is malformed", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "javascript:alert(1)");
    arrangeManagerInquiry();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await createSupportInquiryAction(INQUIRY_INPUT);

    expect(res).toEqual({ ok: true, id: "inq-123" });
    expect(sentDiscordPayloadJson()).not.toContain("javascript:");
    expect(sentDiscordPayloadJson()).not.toContain("evil.example");
    consoleError.mockRestore();
  });

  it("rejects screenshot paths outside caller store/profile prefix", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-crew",
      profile: { id: "p-crew", storeId: "s-1", name: "김크루", role: "CREW" },
    });

    const res = await createSupportInquiryAction({
      category: "BUG",
      title: "GPS 오류",
      description: "출근 버튼이 반응하지 않아요",
      screenshotPath: "other-store/p-crew/bad.png",
    });

    expect(res.ok).toBe(false);
    expect(mockInsertSingle).not.toHaveBeenCalled();
  });

  it("creates inquiry and sends DEVELOPER_SUPPORT Discord alert via after()", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-mgr",
      profile: { id: "p-mgr", storeId: "s-1", name: "이매니저", role: "MANAGER" },
    });
    mockInsertSingle.mockResolvedValue({
      data: { id: "inq-123" },
      error: null,
    });

    const res = await createSupportInquiryAction({
      category: "URGENT",
      title: "마감 버튼 멈춤",
      description: "새벽 마감 중 저장이 멈췄습니다.",
      screenshotPath: "s-1/p-mgr/abc.jpg",
      deviceContext: { routePath: "/operations/close", viewport: "390x844" },
    });

    expect(res.ok).toBe(true);
    expect(mockNotifyDiscord).toHaveBeenCalledWith(
      "DEVELOPER_SUPPORT",
      expect.objectContaining({
        embeds: expect.arrayContaining([
          expect.objectContaining({
            title: "[URGENT] 마감 버튼 멈춤",
          }),
        ]),
      }),
    );
  });

  it("blocks non-OWNER from updating inquiry status", async () => {
    mockGetAuthSessionState.mockResolvedValue({
      status: "active",
      authUserId: "u-mgr",
      profile: { id: "p-mgr", storeId: "s-1", name: "이매니저", role: "MANAGER" },
    });

    const res = await updateInquiryStatusAction({
      id: "inq-123",
      status: "RESOLVED",
      resolutionNote: "수정 완료",
    });

    expect(res.ok).toBe(false);
    expect(mockUpdateEq).not.toHaveBeenCalled();
  });
});
