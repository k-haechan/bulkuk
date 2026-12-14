import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_ACTIONS, BOT_ACTION_DEFINITIONS } from "@/lib/bot-query/actions";

const mockAbortSignal = vi.fn();
const mockRpc = vi.fn((fn: string, args: Record<string, unknown>) => {
  void fn;
  void args;
  return { abortSignal: mockAbortSignal };
});

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({ rpc: mockRpc }),
}));

import { POST } from "./route";

const STORE_ID = "11111111-2222-4333-8444-555555555555";
const TOKENS = {
  ATTENDANCE: "attendance-token-0123456789-abcdefghij",
  OPERATIONS: "operations-token-0123456789-abcdefghij",
  SUPPORT: "support-token-0123456789-abcdefghijklm",
} as const;
const ENV_KEYS = [
  "BOT_QUERY_STORE_ID",
  "BOT_QUERY_TOKEN_ATTENDANCE",
  "BOT_QUERY_TOKEN_OPERATIONS",
  "BOT_QUERY_TOKEN_SUPPORT",
] as const;
const URL = "https://bulkuk-dev.example.workers.dev/api/bot-query";

function post(
  body: unknown,
  token: string | null = TOKENS.SUPPORT,
  init: { raw?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...init.headers,
  };
  if (token !== null) headers["x-bot-query-token"] = token;
  return POST(
    new Request(URL, {
      method: "POST",
      headers,
      body: init.raw ?? JSON.stringify(body),
    }),
  );
}

describe("POST /api/bot-query", () => {
  const original: Record<string, string | undefined> = {};
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of ENV_KEYS) original[key] = process.env[key];
    process.env.BOT_QUERY_STORE_ID = STORE_ID;
    process.env.BOT_QUERY_TOKEN_ATTENDANCE = TOKENS.ATTENDANCE;
    process.env.BOT_QUERY_TOKEN_OPERATIONS = TOKENS.OPERATIONS;
    process.env.BOT_QUERY_TOKEN_SUPPORT = TOKENS.SUPPORT;
    mockAbortSignal.mockResolvedValue({ data: [], error: null });
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
    consoleError.mockRestore();
  });

  it("answers 503 and runs nothing when the endpoint is not configured", async () => {
    delete process.env.BOT_QUERY_STORE_ID;
    const res = await post({ action: "support.get_diagnostics" });
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      code: "BOT_QUERY_NOT_CONFIGURED",
    });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("answers 401 for a missing or wrong token before reading the body", async () => {
    for (const token of [null, "", "wrong-token", TOKENS.SUPPORT.slice(1)]) {
      const res = await post({ action: "support.get_diagnostics" }, token);
      expect(res.status, String(token)).toBe(401);
      await expect(res.json()).resolves.toEqual({ ok: false, code: "UNAUTHORIZED" });
    }
    // 본문이 깨져 있어도 토큰이 없으면 401 이 먼저다.
    const res = await post(null, null, { raw: "{not json" });
    expect(res.status).toBe(401);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("lets each token run only its own two actions (403 for the other four and unknown ones)", async () => {
    const scopes = Object.keys(TOKENS) as Array<keyof typeof TOKENS>;
    for (const scope of scopes) {
      for (const action of BOT_ACTIONS) {
        const res = await post({ action }, TOKENS[scope]);
        const own = BOT_ACTION_DEFINITIONS[action].scope === scope;
        expect(res.status, `${scope} → ${action}`).toBe(own ? 200 : 403);
        if (!own) {
          await expect(res.json()).resolves.toEqual({
            ok: false,
            code: "FORBIDDEN_ACTION",
          });
        }
      }
      for (const action of [
        "orders.list_orders",
        "support.delete_inquiry",
        "SELECT * FROM profiles",
        "constructor",
        "__proto__",
        "",
      ]) {
        const res = await post({ action }, TOKENS[scope]);
        expect(res.status, `${scope} → ${action}`).toBe(403);
      }
    }
    // 3 스코프 × 본인 액션 2개만 DB 까지 갔다.
    expect(mockRpc).toHaveBeenCalledTimes(6);
    expect(mockRpc.mock.calls.map((call) => call[0]).sort()).toEqual(
      BOT_ACTIONS.map((action) => BOT_ACTION_DEFINITIONS[action].rpc).sort(),
    );
  });

  it("always binds the configured store and passes only validated arguments", async () => {
    const res = await post({
      action: "support.list_inquiries",
      params: {
        from_date: "2026-12-01",
        to_date: "2026-12-07",
        category: "BUG",
        status: "OPEN",
        keyword: " GPS ",
        limit: 5,
      },
    });
    expect(res.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith("bot_support_list_inquiries", {
      p_store_id: STORE_ID,
      p_from: "2026-12-01",
      p_to: "2026-12-07",
      p_category: "BUG",
      p_status: "OPEN",
      p_keyword: "GPS",
      // 뒤에 더 있는지 알려 주려고 봇이 요청한 건수보다 한 건 더 읽는다.
      p_limit: 6,
    });
    expect(mockAbortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  });

  it("returns at most `limit` rows and says when more were cut off", async () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ id: `inq-${i}` }));

    mockAbortSignal.mockResolvedValueOnce({ data: seven.slice(0, 6), error: null });
    const cut = await post({ action: "support.list_inquiries", params: { limit: 5 } });
    const cutBody = await cut.json();
    expect(cutBody).toMatchObject({ count: 5, has_more: true, applied: { limit: 5 } });
    expect(cutBody.rows.map((row: { id: string }) => row.id)).toEqual([
      "inq-0",
      "inq-1",
      "inq-2",
      "inq-3",
      "inq-4",
    ]);

    mockAbortSignal.mockResolvedValueOnce({ data: seven.slice(0, 5), error: null });
    const whole = await post({ action: "support.list_inquiries", params: { limit: 5 } });
    expect(await whole.json()).toMatchObject({ count: 5, has_more: false });

    // 최대 건수(100)에서도 확인용 한 건을 더 읽는다.
    await post({ action: "support.list_inquiries", params: { limit: 100 } });
    expect(mockRpc.mock.lastCall?.[1]).toMatchObject({ p_limit: 101 });

    // 건수 제한이 없는 액션은 항상 false 다.
    mockAbortSignal.mockResolvedValueOnce({ data: [{ status: "OPENED" }], error: null });
    const diagnostics = await post({ action: "support.get_diagnostics" });
    expect(await diagnostics.json()).toMatchObject({ count: 1, has_more: false });
    expect(mockRpc.mock.lastCall?.[1]).toEqual({ p_store_id: STORE_ID });
  });

  it("anchors the default window on the date basis the read function filters by", async () => {
    // 12월 15일 00:30 KST: 달력 날짜는 15일, 영업일은 아직 14일(06:00 경계 전).
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T15:30:00Z") });
    try {
      await post({ action: "support.list_inquiries" });
      expect(mockRpc.mock.lastCall?.[1]).toMatchObject({
        p_from: "2026-09-17",
        p_to: "2026-12-15",
      });

      await post({ action: "operations.list_daily" }, TOKENS.OPERATIONS);
      expect(mockRpc.mock.lastCall?.[1]).toMatchObject({
        p_from: "2026-12-08",
        p_to: "2026-12-14",
      });

      await post({ action: "attendance.list_shifts" }, TOKENS.ATTENDANCE);
      expect(mockRpc.mock.lastCall?.[1]).toMatchObject({
        p_from: "2026-12-08",
        p_to: "2026-12-21",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a store id, SQL or any other extra field from the request", async () => {
    const cases: unknown[] = [
      { action: "support.get_diagnostics", params: { store_id: "x" } },
      { action: "support.list_inquiries", params: { p_store_id: "x" } },
      { action: "support.list_inquiries", params: { sql: "select 1" } },
      { action: "support.list_inquiries", params: { limit: 101 } },
      { action: "support.list_inquiries", params: { from_date: "2026-02-30" } },
    ];
    for (const body of cases) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).code).toBe("INVALID_PARAMS");
    }
    for (const body of [
      { action: "support.get_diagnostics", store_id: STORE_ID },
      { action: "support.get_diagnostics", sql: "select 1" },
      { params: {} },
      { action: 5 },
      [],
      "support.get_diagnostics",
      null,
    ]) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).code).toBe("INVALID_REQUEST");
    }
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("rejects broken JSON and oversized bodies", async () => {
    const broken = await post(null, TOKENS.SUPPORT, { raw: "{not json" });
    expect(broken.status).toBe(400);
    expect((await broken.json()).code).toBe("INVALID_JSON");

    const large = await post(null, TOKENS.SUPPORT, {
      raw: JSON.stringify({ action: "support.get_diagnostics", pad: "x".repeat(5000) }),
    });
    expect(large.status).toBe(413);
    expect((await large.json()).code).toBe("PAYLOAD_TOO_LARGE");

    const declared = await post({ action: "support.get_diagnostics" }, TOKENS.SUPPORT, {
      headers: { "content-length": "999999" },
    });
    expect(declared.status).toBe(413);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("stops reading a body without Content-Length as soon as it passes the limit", async () => {
    const chunk = new TextEncoder().encode("x".repeat(1024));
    let pulled = 0;
    let canceled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 1000) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
      cancel() {
        canceled = true;
      },
    });
    const res = await POST(
      new Request(URL, {
        method: "POST",
        headers: { "x-bot-query-token": TOKENS.SUPPORT },
        body: endless,
        duplex: "half",
      } as RequestInit),
    );
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("PAYLOAD_TOO_LARGE");
    // 1,000개 조각을 다 읽지 않고 4,096바이트를 넘긴 직후 멈춘다.
    expect(canceled).toBe(true);
    expect(pulled).toBeLessThan(20);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("still accepts a small streamed body and a multi-byte body split across chunks", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({ action: "support.list_inquiries", params: { keyword: "출근 체크" } }),
    );
    const split = new ReadableStream<Uint8Array>({
      start(controller) {
        // 한글 한 글자(3바이트)의 중간에서 끊는다.
        const cut = bytes.indexOf(0xec) + 1;
        controller.enqueue(bytes.slice(0, cut));
        controller.enqueue(bytes.slice(cut));
        controller.close();
      },
    });
    const res = await POST(
      new Request(URL, {
        method: "POST",
        headers: { "x-bot-query-token": TOKENS.SUPPORT },
        body: split,
        duplex: "half",
      } as RequestInit),
    );
    expect(res.status).toBe(200);
    expect(mockRpc.mock.lastCall?.[1]).toMatchObject({ p_keyword: "출근 체크" });
  });

  it("returns only allowlisted columns, never store_id or an unexpected column", async () => {
    mockAbortSignal.mockResolvedValueOnce({
      data: [
        {
          store_id: STORE_ID,
          business_date: "2026-12-12",
          staff_name: "김크루",
          staff_role: "CREW",
          clock_in_at: "2026-12-12T08:00:00+00:00",
          clock_out_at: null,
          status: "ADJUSTED",
          no_open_resolution: null,
          adjusted_by_name: "박매니저",
          adjusted_at: "2026-12-12T15:00:00+00:00",
          adjustment_reason: "퇴근 미체크",
          hourly_wage: 12000,
          phone: "010-0000-0000",
          clock_in_lat: 37.5,
        },
      ],
      error: null,
    });

    const res = await post({ action: "attendance.list_logs" }, TOKENS.ATTENDANCE);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const json = await res.json();
    expect(json).toMatchObject({
      ok: true,
      scope: "ATTENDANCE",
      action: "attendance.list_logs",
      source: "v_bot_attendance_logs",
      count: 1,
      untrusted_text_fields: ["staff_name", "adjusted_by_name", "adjustment_reason"],
    });
    expect(Object.keys(json.rows[0])).toEqual(
      BOT_ACTION_DEFINITIONS["attendance.list_logs"].columns,
    );
    expect(JSON.stringify(json)).not.toMatch(/store_id|hourly_wage|phone|clock_in_lat|11111111/);
    // 시각은 한국 시간(+09:00)으로 바꿔 내보낸다. 빈 값은 그대로 null 이다.
    expect(json.rows[0]).toMatchObject({
      business_date: "2026-12-12",
      clock_in_at: "2026-12-12T17:00:00+09:00",
      clock_out_at: null,
      adjusted_at: "2026-12-13T00:00:00+09:00",
    });
  });

  it("maps a canceled statement to 504 and other failures to 502 without leaking details", async () => {
    mockAbortSignal.mockResolvedValueOnce({
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    });
    const timeout = await post({ action: "support.get_diagnostics" });
    expect(timeout.status).toBe(504);
    await expect(timeout.json()).resolves.toEqual({ ok: false, code: "QUERY_TIMEOUT" });

    const abort = new Error("The operation was aborted");
    abort.name = "TimeoutError";
    mockAbortSignal.mockRejectedValueOnce(abort);
    const aborted = await post({ action: "support.get_diagnostics" });
    expect(aborted.status).toBe(504);

    mockAbortSignal.mockResolvedValueOnce({
      data: null,
      error: { code: "42501", message: "permission denied for view v_bot_store_diagnostics" },
    });
    const failed = await post({ action: "support.get_diagnostics" });
    expect(failed.status).toBe(502);
    await expect(failed.json()).resolves.toEqual({ ok: false, code: "QUERY_FAILED" });

    mockAbortSignal.mockResolvedValueOnce({ data: { not: "an array" }, error: null });
    const shape = await post({ action: "support.get_diagnostics" });
    expect(shape.status).toBe(502);

    // 서버 로그에도 토큰이나 매장 식별자를 남기지 않는다.
    const logged = consoleError.mock.calls.flat().join(" ");
    expect(logged).not.toContain(TOKENS.SUPPORT);
    expect(logged).not.toContain(STORE_ID);
  });
});
