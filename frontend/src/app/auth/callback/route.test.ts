import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockExchangeCodeForSession = vi.fn();
const mockResolveProfile = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      exchangeCodeForSession: mockExchangeCodeForSession,
    },
  }),
}));

vi.mock("@/lib/auth/session", () => ({
  resolveProfileByAuthUserId: (...args: unknown[]) =>
    mockResolveProfile(...args),
}));

import { GET } from "./route";

describe("GET /auth/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks backslash open redirect and falls back to same-origin root", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { user: { id: "auth-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-1",
          storeId: "store-1",
          authUserId: "auth-1",
          name: "사장님",
          role: "OWNER",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });

    const req = new NextRequest(
      "https://bulkuk-prod.example.workers.dev/auth/callback?code=ok&next=%2F%5Cevil.example",
    );
    const res = await GET(req);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://bulkuk-prod.example.workers.dev/",
    );
  });

  it("redirects to /auth?error=profile_lookup_failed on DB lookup error instead of invite step", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { user: { id: "auth-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: false,
      message: "DB error",
    });

    const req = new NextRequest(
      "https://bulkuk-prod.example.workers.dev/auth/callback?code=ok",
    );
    const res = await GET(req);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://bulkuk-prod.example.workers.dev/auth?error=profile_lookup_failed",
    );
  });

  it("redirects clean unlinked user to /auth?step=invite", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { user: { id: "auth-new" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: null,
    });

    const req = new NextRequest(
      "https://bulkuk-prod.example.workers.dev/auth/callback?code=ok",
    );
    const res = await GET(req);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://bulkuk-prod.example.workers.dev/auth?step=invite",
    );
  });

  it("restores safe next path from bulkuk_auth_next cookie and clears the cookie", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { user: { id: "auth-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-1",
          storeId: "store-1",
          authUserId: "auth-1",
          name: "매니저",
          role: "MANAGER",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });

    const req = new NextRequest(
      "https://bulkuk-prod.example.workers.dev/auth/callback?code=ok",
      {
        headers: {
          cookie: `bulkuk_auth_next=${encodeURIComponent("/shifts?date=2026-12-03")}`,
        },
      },
    );
    const res = await GET(req);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://bulkuk-prod.example.workers.dev/shifts?date=2026-12-03",
    );
    expect(res.cookies.get("bulkuk_auth_next")?.value).toBe("");
  });

  it("preserves safe next path on unlinked invite redirect and blocks unsafe cookie values", async () => {
    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { user: { id: "auth-new" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: null,
    });

    const reqValid = new NextRequest(
      "https://bulkuk-prod.example.workers.dev/auth/callback?code=ok",
      {
        headers: {
          cookie: `bulkuk_auth_next=${encodeURIComponent("/support")}`,
        },
      },
    );
    const resValid = await GET(reqValid);
    expect(resValid.status).toBe(307);
    expect(resValid.headers.get("location")).toBe(
      "https://bulkuk-prod.example.workers.dev/auth?step=invite&next=%2Fsupport",
    );

    mockExchangeCodeForSession.mockResolvedValueOnce({
      data: { user: { id: "auth-1" } },
      error: null,
    });
    mockResolveProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        profile: {
          id: "prof-1",
          storeId: "store-1",
          authUserId: "auth-1",
          name: "사장님",
          role: "OWNER",
          isActive: true,
        },
        storeName: "송리단길 벌컥",
      },
    });

    const reqEvil = new NextRequest(
      "https://bulkuk-prod.example.workers.dev/auth/callback?code=ok",
      {
        headers: {
          cookie: `bulkuk_auth_next=${encodeURIComponent("//evil.example")}`,
        },
      },
    );
    const resEvil = await GET(reqEvil);
    expect(resEvil.status).toBe(307);
    expect(resEvil.headers.get("location")).toBe(
      "https://bulkuk-prod.example.workers.dev/",
    );
  });
});
