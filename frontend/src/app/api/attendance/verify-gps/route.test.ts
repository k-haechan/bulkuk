import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mockGetUser = vi.fn();
const mockResolveProfile = vi.fn();
const mockStoreMaybeSingle = vi.fn();
const mockAdminRpc = vi.fn();
const mockNotifyDiscord = vi.fn();
const mockAfter = vi.fn((cb: () => unknown) => {
  void cb();
});

vi.mock("next/server", async () => {
  const actual =
    await vi.importActual<typeof import("next/server")>("next/server");
  return {
    ...actual,
    after: (cb: () => unknown) => mockAfter(cb),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: mockGetUser,
    },
  }),
}));

vi.mock("@/lib/auth/session", () => ({
  resolveProfileByAuthUserId: (...args: unknown[]) =>
    mockResolveProfile(...args),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: mockStoreMaybeSingle,
        }),
      }),
    }),
    rpc: mockAdminRpc,
  }),
}));

vi.mock("@/lib/discord/notify", async () => {
  const actual = await vi.importActual<typeof import("@/lib/discord/notify")>(
    "@/lib/discord/notify",
  );
  return {
    ...actual,
    notifyDiscord: (...args: unknown[]) => mockNotifyDiscord(...args),
  };
});

import { POST } from "./route";

function makeRequest(body: unknown): NextRequest {
  return new NextRequest("https://bulkuk-dev.workers.dev/api/attendance/verify-gps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/attendance/verify-gps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const res = await POST(
      makeRequest({ action: "CLOCK_IN", latitude: 37.5085, longitude: 127.1095 }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 403 INACTIVE_PROFILE for deactivated staff", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-resigned" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-1",
          storeId: "store-1",
          authUserId: "auth-resigned",
          name: "퇴사직원",
          role: "CREW",
          isActive: false,
        },
        storeName: "송리단길 벌컥",
      },
    });

    const res = await POST(
      makeRequest({ action: "CLOCK_IN", latitude: 37.5085, longitude: 127.1095 }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe("INACTIVE_PROFILE");
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("returns 403 OUT_OF_RADIUS when user is outside store allowed radius", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-crew" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-crew",
          storeId: "store-1",
          authUserId: "auth-crew",
          name: "김크루",
          role: "CREW",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });
    mockStoreMaybeSingle.mockResolvedValueOnce({
      data: { latitude: 37.5085, longitude: 127.1095, allowed_radius_m: 40 },
      error: null,
    });

    // ~78m away
    const res = await POST(
      makeRequest({ action: "CLOCK_IN", latitude: 37.5092, longitude: 127.1095 }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe("OUT_OF_RADIUS");
    expect(json.distance_m).toBeGreaterThan(40);
    expect(json.allowed_radius_m).toBe(40);
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  it("returns 409 PREV_OPERATION_UNCLOSED when previous business day is still open", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-crew" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-crew",
          storeId: "store-1",
          authUserId: "auth-crew",
          name: "김크루",
          role: "CREW",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });
    mockStoreMaybeSingle.mockResolvedValueOnce({
      data: { latitude: 37.5085, longitude: 127.1095, allowed_radius_m: 40 },
      error: null,
    });
    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "PREV_OPERATION_UNCLOSED:2026-12-06" },
    });

    const res = await POST(
      makeRequest({ action: "CLOCK_IN", latitude: 37.5085, longitude: 127.1095 }),
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.code).toBe("PREV_OPERATION_UNCLOSED");
    expect(json.detail).toBe("2026-12-06");
    expect(mockNotifyDiscord).not.toHaveBeenCalled();
  });

  it("records attendance via RPC, triggers after() Discord notify, and returns 200", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-crew" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-crew",
          storeId: "store-1",
          authUserId: "auth-crew",
          name: "김크루",
          role: "CREW",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });
    mockStoreMaybeSingle.mockResolvedValueOnce({
      data: { latitude: 37.5085, longitude: 127.1095, allowed_radius_m: 40 },
      error: null,
    });
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        attendance_id: "att-1",
        business_date: "2026-12-07",
        operation_id: "op-1",
        action: "CLOCK_IN",
        recorded_at: "2026-12-07T08:05:00Z",
      },
      error: null,
    });
    mockNotifyDiscord.mockResolvedValueOnce(undefined);

    const res = await POST(
      makeRequest({
        action: "CLOCK_IN",
        latitude: 37.5086,
        longitude: 127.1095,
        accuracy: 15,
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.attendance_id).toBe("att-1");
    expect(json.business_date).toBe("2026-12-07");
    expect(mockAdminRpc).toHaveBeenCalledWith(
      "record_attendance",
      expect.objectContaining({
        p_actor_auth_user_id: "auth-crew",
        p_action: "CLOCK_IN",
      }),
    );
    expect(mockAfter).toHaveBeenCalledTimes(1);
    expect(mockNotifyDiscord).toHaveBeenCalledWith(
      "ATTENDANCE_SHIFT",
      expect.any(Object),
    );
  });

  it("returns a next-day CLOCK_OUT before Discord times out, keeping the opening business date", async () => {
    arrangeActiveCrew();
    mockStoreMaybeSingle.mockResolvedValueOnce({
      data: { latitude: 37.5085, longitude: 127.1095, allowed_radius_m: 40 },
      error: null,
    });
    const record = {
      attendance_id: "att-1",
      business_date: "2026-12-07",
      operation_id: "op-1",
      action: "CLOCK_OUT",
      recorded_at: "2026-12-07T16:10:00Z", // 12/8 01:10 KST
    };
    mockAdminRpc.mockResolvedValueOnce({ data: record, error: null });
    mockAfter.mockImplementationOnce(() => {});
    const { notifyDiscord } = await vi.importActual<typeof import("@/lib/discord/notify")>(
      "@/lib/discord/notify",
    );
    mockNotifyDiscord.mockImplementationOnce(notifyDiscord);
    const send = vi.fn((_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
    );
    vi.stubEnv("DISCORD_WEBHOOK_ATTENDANCE", "https://example.invalid/webhook");
    vi.stubGlobal("fetch", send);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await POST(
        makeRequest({ action: "CLOCK_OUT", latitude: 37.5086, longitude: 127.1095 }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, ...record });
      expect(mockAdminRpc).toHaveBeenCalledWith(
        "record_attendance", expect.objectContaining({ p_action: "CLOCK_OUT" }),
      );
      expect(mockAfter).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();

      vi.useFakeTimers();
      const delivery = mockAfter.mock.calls[0]?.[0]();
      expect(send).toHaveBeenCalledTimes(1);
      const init = send.mock.calls[0]?.[1];
      expect.assert(init);
      const embed = JSON.parse(String(init.body)).embeds[0];
      expect(embed.footer.text).toBe("EVENT: CLOCK_OUT");
      expect(embed.fields).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "영업일", value: record.business_date }),
        expect.objectContaining({ name: "시각", value: "01:10" }),
      ]));
      await vi.advanceTimersByTimeAsync(3000);
      expect(init.signal?.aborted).toBe(true);
      await expect(delivery).resolves.toBeUndefined();
      expect(mockAdminRpc).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      log.mockRestore();
    }
  });

  function arrangeActiveCrew() {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-crew" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-crew",
          storeId: "store-1",
          authUserId: "auth-crew",
          name: "김크루",
          role: "CREW",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });
  }

  // GitHub Issue #33: `request.json()` succeeds for any JSON value, so a body of
  // `null` used to reach `body.action` and crash into a 500.
  it.each([
    ["null", "null"],
    ["an array", "[]"],
    ["a string", '"CLOCK_IN"'],
    ["a number", "42"],
    ["malformed JSON", "{not-json"],
    ["an empty body", ""],
  ])("returns 400 INVALID_PAYLOAD JSON when the body is %s", async (_label, raw) => {
    arrangeActiveCrew();

    const res = await POST(
      new NextRequest("https://bulkuk-dev.workers.dev/api/attendance/verify-gps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw,
      }),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json).toMatchObject({ ok: false, code: "INVALID_PAYLOAD" });
    expect(mockStoreMaybeSingle).not.toHaveBeenCalled();
    expect(mockAdminRpc).not.toHaveBeenCalled();
  });

  // PRD M1-F01 / screen-spec M1-B01: a poor `accuracy` only prompts a re-measure
  // on the client. The server decides on distance alone, so it must not start
  // rejecting a check that is inside the allowed radius.
  it.each([
    ["is poor (120m)", 120],
    ["is missing", undefined],
    ["is not a number", "bad"],
  ])("records attendance inside the radius when accuracy %s", async (_label, accuracy) => {
    arrangeActiveCrew();
    mockStoreMaybeSingle.mockResolvedValueOnce({
      data: { latitude: 37.5085, longitude: 127.1095, allowed_radius_m: 40 },
      error: null,
    });
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        attendance_id: "att-2",
        business_date: "2026-12-07",
        operation_id: "op-1",
        action: "CLOCK_IN",
        recorded_at: "2026-12-07T08:05:00Z",
      },
      error: null,
    });

    const res = await POST(
      makeRequest({
        action: "CLOCK_IN",
        latitude: 37.5086,
        longitude: 127.1095,
        accuracy,
      }),
    );

    expect(res.status).toBe(200);
    expect(mockAdminRpc).toHaveBeenCalledTimes(1);
  });
});
