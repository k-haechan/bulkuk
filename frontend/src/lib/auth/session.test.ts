import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetUser = vi.fn();
const mockMaybeSingle = vi.fn();

vi.mock("server-only", () => ({}));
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

import { getAuthSessionState, resolveProfileByAuthUserId } from "./session";

describe("session profile lookup error separation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
