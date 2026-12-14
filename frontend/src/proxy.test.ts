import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SetAllCookies } from "@supabase/ssr";

const mockCreateServerClient = vi.fn();
const mockAdminMaybeSingle = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => mockCreateServerClient(...args),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: mockAdminMaybeSingle,
        }),
      }),
    }),
  }),
}));

import {
  FORWARDED_SESSION_HEADER,
  FORWARDED_SESSION_SIG_HEADER,
  readVerifiedForwardedSession,
} from "@/lib/auth/forwarded-session";
import { config, proxy } from "./proxy";

const CACHE_HEADERS = {
  "Cache-Control":
    "private, no-cache, no-store, must-revalidate, max-age=0",
  Expires: "0",
  Pragma: "no-cache",
};

describe("proxy session cookie & cache-prevention headers", () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const originalService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalForwardSecret = process.env.SESSION_FORWARD_SECRET;
  const FORWARD_SECRET = "test-session-forward-secret-0123456789";

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.SESSION_FORWARD_SECRET = FORWARD_SECRET;
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalAnon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalService;
    process.env.SESSION_FORWARD_SECRET = originalForwardSecret;
  });

  function mockOwnerPageRead(): void {
    mockCreateServerClient.mockImplementation(() => ({
      auth: {
        getClaims: async () => ({
          data: {
            claims: { sub: "auth-owner-claims", email: "owner@example.com" },
          },
          error: null,
        }),
        getUser: vi.fn(),
      },
    }));

    mockAdminMaybeSingle.mockResolvedValueOnce({
      data: {
        id: "prof-owner-1",
        store_id: "store-1",
        auth_user_id: "auth-owner-claims",
        name: "사장님",
        role: "OWNER",
        is_active: true,
        stores: { name: "송리단길 벌컥" },
      },
      error: null,
    });
  }

  function forwardedRequestHeaders(res: Response): Headers {
    const headers = new Headers();
    for (const name of [FORWARDED_SESSION_HEADER, FORWARDED_SESSION_SIG_HEADER]) {
      const value = res.headers.get(`x-middleware-request-${name}`);
      if (value !== null) headers.set(name, value);
    }
    return headers;
  }

  it("accumulates cookies and preserves @supabase/ssr cache headers across multiple setAll calls on normal responses", async () => {
    mockCreateServerClient.mockImplementation(
      (
        _url: string,
        _key: string,
        options: { cookies: { setAll: SetAllCookies } },
      ) => ({
        auth: {
          getUser: async () => {
            // First setAll delivers cache headers
            options.cookies.setAll(
              [{ name: "sb-access-token", value: "tok-1", options: {} }],
              CACHE_HEADERS,
            );
            // Second setAll delivers empty headers object (as @supabase/ssr does)
            options.cookies.setAll(
              [{ name: "sb-refresh-token", value: "ref-1", options: {} }],
              {},
            );
            return { data: { user: { id: "auth-owner" } }, error: null };
          },
        },
      }),
    );

    mockAdminMaybeSingle.mockResolvedValueOnce({
      data: { role: "OWNER", is_active: true },
      error: null,
    });

    const req = new NextRequest("https://bulkuk-dev.example.workers.dev/admin");
    const res = await proxy(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      CACHE_HEADERS["Cache-Control"],
    );
    expect(res.headers.get("Expires")).toBe("0");
    expect(res.headers.get("Pragma")).toBe("no-cache");
    expect(res.cookies.get("sb-access-token")?.value).toBe("tok-1");
    expect(res.cookies.get("sb-refresh-token")?.value).toBe("ref-1");
  });

  it("preserves accumulated cookies and cache-prevention headers on redirect responses", async () => {
    mockCreateServerClient.mockImplementation(
      (
        _url: string,
        _key: string,
        options: { cookies: { setAll: SetAllCookies } },
      ) => ({
        auth: {
          getUser: async () => {
            options.cookies.setAll(
              [{ name: "sb-access-token", value: "tok-2", options: {} }],
              CACHE_HEADERS,
            );
            options.cookies.setAll(
              [{ name: "sb-refresh-token", value: "ref-2", options: {} }],
              {},
            );
            return { data: { user: { id: "auth-unlinked" } }, error: null };
          },
        },
      }),
    );

    mockAdminMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const req = new NextRequest("https://bulkuk-dev.example.workers.dev/");
    const res = await proxy(req);

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://bulkuk-dev.example.workers.dev/auth?step=invite",
    );
    expect(res.headers.get("Cache-Control")).toBe(
      CACHE_HEADERS["Cache-Control"],
    );
    expect(res.headers.get("Expires")).toBe("0");
    expect(res.headers.get("Pragma")).toBe("no-cache");
    expect(res.cookies.get("sb-access-token")?.value).toBe("tok-2");
    expect(res.cookies.get("sb-refresh-token")?.value).toBe("ref-2");
  });

  it("does not redirect /api/* requests (Route Handlers own JSON 401/403 & token auth)", async () => {
    mockCreateServerClient.mockImplementation(() => ({
      auth: {
        getUser: async () => ({ data: { user: null }, error: null }),
      },
    }));

    for (const path of ["/api/bot-query", "/api/attendance/verify-gps"]) {
      const req = new NextRequest(
        `https://bulkuk-dev.example.workers.dev${path}`,
        { method: "POST" },
      );
      const res = await proxy(req);

      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
    expect(mockAdminMaybeSingle).not.toHaveBeenCalled();
  });

  it("keeps an active user's /auth?next= redirect on the same origin even when the path normalizes to //host (#55)", async () => {
    mockCreateServerClient.mockImplementation(() => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: "auth-crew", email: null } },
          error: null,
        }),
      },
    }));
    mockAdminMaybeSingle.mockResolvedValue({
      data: {
        id: "prof-1",
        store_id: "store-1",
        auth_user_id: "auth-crew",
        name: "크루",
        role: "CREW",
        is_active: true,
        stores: { name: "송리단길 벌컥" },
      },
      error: null,
    });

    for (const next of ["/.//evil.example", "/..//evil.example", "/%2e//evil.example"]) {
      const req = new NextRequest(
        `https://bulkuk-prod.example.workers.dev/auth?next=${encodeURIComponent(next)}`,
      );
      const res = await proxy(req);

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        "https://bulkuk-prod.example.workers.dev/",
      );
    }
  });

  it("preserves original path and query string in next param when redirecting unauthenticated users", async () => {
    mockCreateServerClient.mockImplementation(() => ({
      auth: {
        getUser: async () => ({ data: { user: null }, error: null }),
      },
    }));

    const req = new NextRequest(
      "https://bulkuk-dev.example.workers.dev/shifts?date=2026-12-03",
    );
    const res = await proxy(req);

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://bulkuk-dev.example.workers.dev/auth?next=%2Fshifts%3Fdate%3D2026-12-03",
    );
  });

  it("uses local getClaims() without calling getUser() and attaches signed forwarded session headers on GET page reads", async () => {
    const mockGetUser = vi.fn();
    mockCreateServerClient.mockImplementation(() => ({
      auth: {
        getClaims: async () => ({
          data: {
            claims: { sub: "auth-owner-claims", email: "owner@example.com" },
          },
          error: null,
        }),
        getUser: mockGetUser,
      },
    }));

    mockAdminMaybeSingle.mockResolvedValueOnce({
      data: {
        id: "prof-owner-1",
        store_id: "store-1",
        auth_user_id: "auth-owner-claims",
        name: "사장님",
        role: "OWNER",
        is_active: true,
        stores: { name: "송리단길 벌컥" },
      },
      error: null,
    });

    const req = new NextRequest("https://bulkuk-dev.example.workers.dev/admin", {
      headers: {
        [FORWARDED_SESSION_HEADER]: "forged-client-payload",
        [FORWARDED_SESSION_SIG_HEADER]: "forged-client-sig",
      },
    });
    const res = await proxy(req);

    expect(res.status).toBe(200);
    expect(mockGetUser).not.toHaveBeenCalled();
    const forwardedPayload = res.headers.get(
      `x-middleware-request-${FORWARDED_SESSION_HEADER}`,
    );
    const forwardedSig = res.headers.get(
      `x-middleware-request-${FORWARDED_SESSION_SIG_HEADER}`,
    );
    expect(forwardedPayload).toBeTruthy();
    expect(forwardedPayload).not.toBe("forged-client-payload");
    expect(forwardedSig).toBeTruthy();
    expect(forwardedSig).not.toBe("forged-client-sig");
  });

  // GitHub Issue #47: 서명 키는 SESSION_FORWARD_SECRET 하나다.
  it("signs forwarded session headers with SESSION_FORWARD_SECRET, not the service role key", async () => {
    mockOwnerPageRead();

    const res = await proxy(
      new NextRequest("https://bulkuk-dev.example.workers.dev/admin"),
    );
    const forwarded = forwardedRequestHeaders(res);

    expect(
      await readVerifiedForwardedSession(forwarded, FORWARD_SECRET),
    ).toMatchObject({ status: "active", authUserId: "auth-owner-claims" });
    expect(
      await readVerifiedForwardedSession(forwarded, "service-role-key"),
    ).toBeNull();
  });

  it.each([
    ["unset", undefined],
    ["blank", "   "],
    ["shorter than 32 characters", "short-secret"],
    // 길이는 충분하지만 service role 키와 같은 값
    ["a copy of the service role key", "service-role-key-0123456789-abcdefghij"],
  ])("turns forwarding off but keeps routing and header stripping when SESSION_FORWARD_SECRET is %s", async (_label, value) => {
    if (value === undefined) {
      delete process.env.SESSION_FORWARD_SECRET;
    } else {
      process.env.SESSION_FORWARD_SECRET = value;
    }
    process.env.SUPABASE_SERVICE_ROLE_KEY =
      "service-role-key-0123456789-abcdefghij";
    mockOwnerPageRead();

    const res = await proxy(
      new NextRequest("https://bulkuk-dev.example.workers.dev/admin", {
        headers: {
          [FORWARDED_SESSION_HEADER]: "forged-client-payload",
          [FORWARDED_SESSION_SIG_HEADER]: "forged-client-sig",
        },
      }),
    );

    // 페이지는 그대로 열리고(리다이렉트 없음), 프록시가 만든 헤더도 클라이언트가 보낸 헤더도 넘어가지 않는다.
    expect(res.status).toBe(200);
    expect(forwardedRequestHeaders(res).has(FORWARDED_SESSION_HEADER)).toBe(false);
    expect(forwardedRequestHeaders(res).has(FORWARDED_SESSION_SIG_HEADER)).toBe(false);
    expect(res.headers.get("x-middleware-override-headers") ?? "").not.toContain(
      FORWARDED_SESSION_HEADER,
    );
  });

  it("does not redirect an active user's Server Action POST on /auth, so the action result reaches the screen (#92 G-07)", async () => {
    mockOwnerPageRead();

    const request = new NextRequest(
      "https://bulkuk.example.com/auth?step=invite",
      { method: "POST", headers: { "next-action": "action-id" } },
    );
    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("still redirects an active user's plain GET and non-action POST on /auth to home (#92 G-07)", async () => {
    mockOwnerPageRead();
    const getResponse = await proxy(
      new NextRequest("https://bulkuk.example.com/auth?step=invite"),
    );
    expect(getResponse.status).toBe(307);
    expect(getResponse.headers.get("location")).toBe(
      "https://bulkuk.example.com/",
    );

    mockOwnerPageRead();
    const postResponse = await proxy(
      new NextRequest("https://bulkuk.example.com/auth?step=invite", {
        method: "POST",
      }),
    );
    expect(postResponse.status).toBe(307);
  });

  it("strips forged forwarded session headers and does not forward sessions on POST Server Action requests", async () => {
    mockCreateServerClient.mockImplementation(() => ({
      auth: {
        getClaims: async () => ({
          data: { claims: { sub: "auth-owner-1" } },
          error: null,
        }),
        getUser: vi.fn(),
      },
    }));

    mockAdminMaybeSingle.mockResolvedValueOnce({
      data: {
        id: "prof-owner-1",
        store_id: "store-1",
        auth_user_id: "auth-owner-1",
        name: "사장님",
        role: "OWNER",
        is_active: true,
        stores: { name: "송리단길 벌컥" },
      },
      error: null,
    });

    const req = new NextRequest("https://bulkuk-dev.example.workers.dev/admin", {
      method: "POST",
      headers: {
        "next-action": "abc123",
        [FORWARDED_SESSION_HEADER]: "forged-payload",
        [FORWARDED_SESSION_SIG_HEADER]: "forged-sig",
      },
    });
    const res = await proxy(req);

    expect(res.status).toBe(200);
    expect(
      res.headers.get(`x-middleware-request-${FORWARDED_SESSION_HEADER}`),
    ).toBeNull();
    expect(
      res.headers.get(`x-middleware-request-${FORWARDED_SESSION_SIG_HEADER}`),
    ).toBeNull();
  });
});

describe("proxy matcher (GitHub Issue #33 · 확장자 제외 범위)", () => {
  // Next.js anchors each matcher source to the whole pathname. This mirrors that
  // closely enough to pin which paths run the proxy; `next build` is what proves
  // the pattern itself still compiles.
  function runsProxy(pathname: string): boolean {
    return config.matcher.some((source) =>
      new RegExp(`^${source}$`).test(pathname),
    );
  }

  it("runs the proxy for app routes whose last segment ends in an image extension", () => {
    // 수정 전에는 `.*\\.(?:png|…)$` 제외 절 때문에 아래 경로가 프록시를 건너뛰었다.
    for (const path of [
      "/store/recipes/foo.png",
      "/store/recipes/00000000-0000-0000-0000-000000000000.jpg",
      "/support/abc.svg",
      "/admin/x.webp",
    ]) {
      expect(runsProxy(path), path).toBe(true);
    }
  });

  it("keeps running the proxy for pages and /api/* route handlers", () => {
    for (const path of [
      "/",
      "/auth",
      "/store/supplies",
      "/operations/close",
      "/api/attendance/verify-gps",
      "/api/bot-query",
    ]) {
      expect(runsProxy(path), path).toBe(true);
    }
  });

  it("skips static assets, Next internals, root-level image files and the cron route", () => {
    for (const path of [
      "/_next/static/chunks/app.js",
      "/_next/image",
      "/brand/bulkuk-favicon.svg",
      "/icons/icon-192.png",
      "/images/pour.webp",
      "/manifest.json",
      "/favicon.ico",
      "/apple-touch-icon.png",
      "/api/cron/daily-sync",
    ]) {
      expect(runsProxy(path), path).toBe(false);
    }
  });
});
