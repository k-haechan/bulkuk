import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildKakaoInviteShareText,
  classifyInviteRecord,
  isValidInviteCodeFormat,
  mapRedeemRpcError,
  normalizeInviteCode,
} from "@/lib/auth/invite";

const mockGetUser = vi.fn();
const mockSignOut = vi.fn();
const mockSessionRpc = vi.fn();
const mockAdminFrom = vi.fn();
const mockRevalidatePath = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: mockGetUser,
      signOut: mockSignOut,
    },
    rpc: mockSessionRpc,
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: mockAdminFrom,
  }),
}));

import { previewInviteCode, redeemInviteCode, signOutAction } from "./auth";

describe("invite code pure helpers", () => {
  it("normalizes and validates 6-char uppercase alphanumeric codes", () => {
    expect(normalizeInviteCode(" blkown ")).toBe("BLKOWN");
    expect(isValidInviteCodeFormat("BLKOWN")).toBe(true);
    expect(isValidInviteCodeFormat("AB34CD")).toBe(true);
    expect(isValidInviteCodeFormat("BLKOW")).toBe(false);
    expect(isValidInviteCodeFormat("BLK-WN")).toBe(false);
    expect(isValidInviteCodeFormat("blkown")).toBe(false);
  });

  it("unifies missing, used, and expired invites into INVALID_OR_EXPIRED per M1-B02 spec", () => {
    const now = new Date("2026-12-03T12:00:00Z");
    const expected = {
      ok: false,
      code: "INVALID_OR_EXPIRED",
      message: "유효하지 않거나 만료된 6자리 코드입니다.",
    };

    expect(classifyInviteRecord(null, now)).toEqual(expected);

    expect(
      classifyInviteRecord(
        {
          code: "BLKOWN",
          expiresAt: "2026-12-10T12:00:00Z",
          usedAt: "2026-12-02T12:00:00Z",
          storeName: "벌컥(Bulkuk) 송리단길점",
          profile: {
            name: "사장님(테스트)",
            role: "OWNER",
            isActive: true,
            authUserId: null,
          },
        },
        now,
      ),
    ).toEqual(expected);

    expect(
      classifyInviteRecord(
        {
          code: "BLKOWN",
          expiresAt: "2026-12-01T12:00:00Z",
          usedAt: null,
          storeName: "벌컥(Bulkuk) 송리단길점",
          profile: {
            name: "사장님(테스트)",
            role: "OWNER",
            isActive: true,
            authUserId: null,
          },
        },
        now,
      ),
    ).toEqual(expected);

    expect(
      classifyInviteRecord(
        {
          code: "BLKOWN",
          expiresAt: "2026-12-10T12:00:00Z",
          usedAt: null,
          storeName: "벌컥(Bulkuk) 송리단길점",
          profile: {
            name: "사장님(테스트)",
            role: "OWNER",
            isActive: true,
            authUserId: null,
          },
        },
        now,
      ),
    ).toEqual({
      ok: true,
      preview: {
        code: "BLKOWN",
        profileName: "사장님(테스트)",
        role: "OWNER",
        storeName: "벌컥(Bulkuk) 송리단길점",
        expiresAt: "2026-12-10T12:00:00Z",
      },
    });
  });

  it("formats KakaoTalk invite share message without PII", () => {
    const text = buildKakaoInviteShareText({
      storeName: "벌컥(Bulkuk) 송리단길점",
      staffName: "주말크루",
      role: "CREW",
      inviteCode: "blkcrw",
      appUrl: "https://bulkuk-dev.example.workers.dev/",
    });
    expect(text).toContain("주말크루님(크루)");
    expect(text).toContain("BLKCRW");
    expect(text).toContain("https://bulkuk-dev.example.workers.dev/auth");
  });

  it("maps PostgreSQL redeem_invite_code exception codes to clear Korean messages", () => {
    expect(mapRedeemRpcError("AUTH_USER_ALREADY_LINKED").code).toBe(
      "AUTH_USER_ALREADY_LINKED",
    );
    expect(mapRedeemRpcError("INVALID_OR_EXPIRED_INVITE_CODE")).toEqual({
      code: "INVALID_OR_EXPIRED",
      message: "유효하지 않거나 만료된 6자리 코드입니다.",
    });
    expect(mapRedeemRpcError("PROFILE_ALREADY_LINKED").code).toBe(
      "PROFILE_ALREADY_LINKED",
    );
  });
});

describe("previewInviteCode & redeemInviteCode server actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks previewInviteCode when unauthenticated", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const res = await previewInviteCode("BLKOWN");
    expect(res).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    expect(mockAdminFrom).not.toHaveBeenCalled();
  });

  it("does not leak real seed invite code in invalid format error message", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-1" } },
      error: null,
    });

    const res = await previewInviteCode("123");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("INVALID_FORMAT");
      expect(res.message).not.toContain("BLKOWN");
    }
  });

  it("returns profile preview for valid Day-0 OWNER invite code", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-owner-1" } },
      error: null,
    });

    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    let profilesCall = 0;

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        profilesCall += 1;
        if (profilesCall === 1) {
          // Existing user check: unlinked
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          };
        }
        // Target profile lookup
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    name: "사장님(테스트)",
                    role: "OWNER",
                    is_active: true,
                    auth_user_id: null,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }

      if (table === "invite_codes") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  code: "BLKOWN",
                  expires_at: futureIso,
                  used_at: null,
                  profile_id: "prof-owner-1",
                  store_id: "store-1",
                },
                error: null,
              }),
            }),
          }),
        };
      }

      if (table === "stores") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { name: "벌컥(Bulkuk) 송리단길점" },
                error: null,
              }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await previewInviteCode("blkown");
    expect(res).toEqual({
      ok: true,
      preview: {
        code: "BLKOWN",
        profileName: "사장님(테스트)",
        role: "OWNER",
        storeName: "벌컥(Bulkuk) 송리단길점",
        expiresAt: futureIso,
      },
    });
  });

  it("blocks duplicate mapping when current Kakao user is already linked", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-existing-1" } },
      error: null,
    });

    mockAdminFrom.mockReturnValueOnce({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: "prof-1", is_active: true },
            error: null,
          }),
        }),
      }),
    });

    const res = await previewInviteCode("BLKCRW");
    expect(res).toMatchObject({ ok: false, code: "AUTH_USER_ALREADY_LINKED" });
  });

  it("redeems valid invite code via authenticated session RPC and revalidates layout", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-crew-1" } },
      error: null,
    });
    mockSessionRpc.mockResolvedValueOnce({
      data: {
        profile_id: "prof-crew-1",
        store_id: "store-1",
        name: "주말크루(테스트)",
        role: "CREW",
      },
      error: null,
    });

    const res = await redeemInviteCode("blkcrw");
    expect(mockSessionRpc).toHaveBeenCalledWith("redeem_invite_code", {
      p_code: "BLKCRW",
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(res).toEqual({
      ok: true,
      profile: {
        profileId: "prof-crew-1",
        storeId: "store-1",
        name: "주말크루(테스트)",
        role: "CREW",
      },
    });
  });

  it("returns mapped error when redeem_invite_code RPC rejects expired or used code", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-crew-1" } },
      error: null,
    });
    mockSessionRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "INVALID_OR_EXPIRED_INVITE_CODE" },
    });

    const res = await redeemInviteCode("EXPRD1");
    expect(res).toEqual({
      ok: false,
      code: "INVALID_OR_EXPIRED",
      message: "유효하지 않거나 만료된 6자리 코드입니다.",
    });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it("signs out with local scope and returns ok:true on success", async () => {
    mockSignOut.mockResolvedValueOnce({ error: null });

    const res = await signOutAction();
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(res).toEqual({ ok: true });
  });

  it("returns ok:false and does not revalidate when signOut fails", async () => {
    mockSignOut.mockResolvedValueOnce({
      error: { message: "Auth server 503" },
    });

    const res = await signOutAction();
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
  });
});
