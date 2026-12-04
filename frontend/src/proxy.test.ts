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

import { proxy } from "./proxy";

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

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalAnon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalService;
  });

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
});
