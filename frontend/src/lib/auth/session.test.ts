import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockGetUser = vi.fn();
const mockMaybeSingle = vi.fn();
const mockHeaders = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: () => mockHeaders(),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: mockGetUser,
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: mockMaybeSingle,
        }),
      }),
    }),
  }),
}));

import {
  createForwardedSessionHeaders,
  FORWARDED_SESSION_HEADER,
  FORWARDED_SESSION_SIG_HEADER,
} from "./forwarded-session";
import { getAuthSessionState, resolveProfileByAuthUserId } from "./session";

const FORWARD_SECRET = "test-session-forward-secret-0123456789";
const SERVICE_ROLE_KEY = "test-service-role-key-0123456789abcdefgh";

const FORWARDED_OWNER = {
  status: "active" as const,
  authUserId: "auth-forwarded",
  profile: {
    id: "prof-1",
    storeId: "store-1",
    authUserId: "auth-forwarded",
    name: "사장님",
    role: "OWNER" as const,
    isActive: true,
  },
  storeName: "송리단길 벌컥",
};

async function forwardedHeadersSignedWith(secret: string): Promise<Headers> {
  const signed = await createForwardedSessionHeaders(FORWARDED_OWNER, secret);
  const hdrs = new Headers();
  hdrs.set(FORWARDED_SESSION_HEADER, signed!.payload);
  hdrs.set(FORWARDED_SESSION_SIG_HEADER, signed!.signature);
  return hdrs;
}

describe("session profile lookup error separation", () => {
  const originalServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalForwardSecret = process.env.SESSION_FORWARD_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders.mockResolvedValue(new Headers());
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_ROLE_KEY;
    process.env.SESSION_FORWARD_SECRET = FORWARD_SECRET;
  });

  afterEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceKey;
    process.env.SESSION_FORWARD_SECRET = originalForwardSecret;
  });

  it("reuses verified forwarded session headers without calling Supabase auth or DB", async () => {
    mockHeaders.mockResolvedValueOnce(
      await forwardedHeadersSignedWith(FORWARD_SECRET),
    );

    const state = await getAuthSessionState();
    expect(state).toEqual(FORWARDED_OWNER);
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockMaybeSingle).not.toHaveBeenCalled();
  });

  // GitHub Issue #47: 서명 키는 SESSION_FORWARD_SECRET 하나다. service role 키로 서명한 헤더는 믿지 않는다.
  it("ignores forwarded headers signed with the service role key and checks the session itself", async () => {
    mockHeaders.mockResolvedValueOnce(
      await forwardedHeadersSignedWith(SERVICE_ROLE_KEY),
    );
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const state = await getAuthSessionState();
    expect(state).toEqual({ status: "unauthenticated" });
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["unset", undefined],
    ["blank", "  "],
    ["too short", "short-secret"],
  ])("falls back to the direct session check when SESSION_FORWARD_SECRET is %s", async (_label, value) => {
    if (value === undefined) {
      delete process.env.SESSION_FORWARD_SECRET;
    } else {
      process.env.SESSION_FORWARD_SECRET = value;
    }
    // 예전 방식(service role 키)으로 서명된 헤더가 와도 쓰지 않는다.
    mockHeaders.mockResolvedValueOnce(
      await forwardedHeadersSignedWith(SERVICE_ROLE_KEY),
    );
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-direct", email: "direct@example.com" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null });

    const state = await getAuthSessionState();
    expect(state).toEqual({
      status: "unlinked",
      authUserId: "auth-direct",
      email: "direct@example.com",
    });
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });

  it("returns ok:false and session status:'error' on DB query failure (never 'unlinked')", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-1", email: "user@example.com" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: "connection timeout" },
    });

    const state = await getAuthSessionState();
    expect(state).toMatchObject({
      status: "error",
      authUserId: "auth-1",
    });
  });

  it("returns ok:true data:null and status:'unlinked' only when query succeeds with 0 rows", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-new", email: "new@example.com" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const state = await getAuthSessionState();
    expect(state).toEqual({
      status: "unlinked",
      authUserId: "auth-new",
      email: "new@example.com",
    });
  });

  it("returns ok:true with profile for active and inactive profiles", async () => {
    mockMaybeSingle.mockResolvedValueOnce({
      data: {
        id: "prof-1",
        store_id: "store-1",
        auth_user_id: "auth-1",
        name: "김크루",
        role: "CREW",
        is_active: false,
        stores: { name: "송리단길 벌컥" },
      },
      error: null,
    });

    const res = await resolveProfileByAuthUserId("auth-1");
    expect(res).toEqual({
      ok: true,
      data: {
        profile: {
          id: "prof-1",
          storeId: "store-1",
          authUserId: "auth-1",
          name: "김크루",
          role: "CREW",
          isActive: false,
        },
        storeName: "송리단길 벌컥",
      },
    });
  });
});
