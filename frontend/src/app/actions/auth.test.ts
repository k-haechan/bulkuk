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
const mockAdminRpc = vi.fn();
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
    rpc: mockAdminRpc,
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

  it("falls back to the direct lookup while lookup_invite_code is not deployed yet", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "auth-owner-1" } },
      error: null,
    });
    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "PGRST202",
        message:
          "Could not find the function public.lookup_invite_code(p_actor_auth_user_id, p_code) in the schema cache",
      },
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

// GitHub Issue #33 · M-4: 초대 코드 시도 제한 (계정당 15분에 5회 실패, ADR-0013)
describe("invite code attempt limit", () => {
  function signIn(userId: string) {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: userId } },
      error: null,
    });
  }

  function mockUnlinkedActor() {
    mockAdminFrom.mockImplementation((table: string) => {
      if (table !== "profiles") {
        throw new Error(`Unexpected direct table read: ${table}`);
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      };
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("previews through lookup_invite_code so wrong codes are counted per account", async () => {
    signIn("auth-new-1");
    mockUnlinkedActor();
    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        found: true,
        code: "AB34CD",
        expires_at: futureIso,
        store_name: "벌컥(Bulkuk) 송리단길점",
        profile: { name: "박크루", role: "CREW", is_active: true, is_linked: false },
      },
      error: null,
    });

    const res = await previewInviteCode("ab34cd");

    expect(mockAdminRpc).toHaveBeenCalledWith("lookup_invite_code", {
      p_actor_auth_user_id: "auth-new-1",
      p_code: "AB34CD",
    });
    expect(res).toEqual({
      ok: true,
      preview: {
        code: "AB34CD",
        profileName: "박크루",
        role: "CREW",
        storeName: "벌컥(Bulkuk) 송리단길점",
        expiresAt: futureIso,
      },
    });
    // 초대 코드·대상 프로필을 테이블에서 직접 읽지 않는다(본인 계정 확인 1회만).
    expect(mockAdminFrom).toHaveBeenCalledTimes(1);
  });

  it("reports the remaining attempts for a wrong code without revealing anything else", async () => {
    signIn("auth-new-1");
    mockUnlinkedActor();
    mockAdminRpc.mockResolvedValueOnce({
      data: { found: false, remaining_attempts: 3 },
      error: null,
    });

    const res = await previewInviteCode("ZZZ111");

    expect(res).toEqual({
      ok: false,
      code: "INVALID_OR_EXPIRED",
      message: "유효하지 않거나 만료된 6자리 코드입니다. (남은 시도 3회)",
    });
  });

  it("keeps a linked target profile blocked using only the is_linked flag", async () => {
    signIn("auth-new-1");
    mockUnlinkedActor();
    mockAdminRpc.mockResolvedValueOnce({
      data: {
        found: true,
        code: "AB34CD",
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        store_name: "벌컥",
        profile: { name: "박크루", role: "CREW", is_active: true, is_linked: true },
      },
      error: null,
    });

    const res = await previewInviteCode("AB34CD");
    expect(res).toMatchObject({ ok: false, code: "PROFILE_ALREADY_LINKED" });
  });

  it("returns TOO_MANY_ATTEMPTS with the wait time when the preview is locked out", async () => {
    signIn("auth-new-1");
    mockUnlinkedActor();
    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: { code: "P0001", message: "INVITE_ATTEMPTS_EXCEEDED:420" },
    });

    const res = await previewInviteCode("ZZZ111");

    expect(res).toEqual({
      ok: false,
      code: "TOO_MANY_ATTEMPTS",
      message: "초대 코드를 여러 번 잘못 입력했습니다. 약 7분 뒤에 다시 시도해 주세요.",
    });
  });

  it("does not fall back to the uncounted lookup on an ordinary RPC failure", async () => {
    signIn("auth-new-1");
    mockUnlinkedActor();
    mockAdminRpc.mockResolvedValueOnce({
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    });

    const res = await previewInviteCode("ZZZ111");

    expect(res).toMatchObject({ ok: false, code: "UNKNOWN_ERROR" });
    expect(mockAdminFrom).toHaveBeenCalledTimes(1);
  });

  it("treats the {ok:false} result of redeem_invite_code as a counted failure, not a success", async () => {
    signIn("auth-new-1");
    mockSessionRpc.mockResolvedValueOnce({
      data: { ok: false, code: "INVALID_OR_EXPIRED_INVITE_CODE", remaining_attempts: 0 },
      error: null,
    });

    const res = await redeemInviteCode("ZZZ111");

    expect(res).toEqual({
      ok: false,
      code: "INVALID_OR_EXPIRED",
      message:
        "유효하지 않거나 만료된 6자리 코드입니다. 초대 코드를 여러 번 잘못 입력했습니다. 약 15분 뒤에 다시 시도해 주세요.",
    });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it("accepts the new {ok:true} success shape of redeem_invite_code", async () => {
    signIn("auth-new-1");
    mockSessionRpc.mockResolvedValueOnce({
      data: {
        ok: true,
        profile_id: "prof-crew-9",
        store_id: "store-1",
        name: "박크루",
        role: "CREW",
      },
      error: null,
    });

    const res = await redeemInviteCode("AB34CD");

    expect(res).toEqual({
      ok: true,
      profile: {
        profileId: "prof-crew-9",
        storeId: "store-1",
        name: "박크루",
        role: "CREW",
      },
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("maps the lockout raised by redeem_invite_code", async () => {
    signIn("auth-new-1");
    mockSessionRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "INVITE_ATTEMPTS_EXCEEDED:59" },
    });

    const res = await redeemInviteCode("AB34CD");

    expect(res).toEqual({
      ok: false,
      code: "TOO_MANY_ATTEMPTS",
      message: "초대 코드를 여러 번 잘못 입력했습니다. 약 1분 뒤에 다시 시도해 주세요.",
    });
    expect(mapRedeemRpcError("INVITE_ATTEMPTS_EXCEEDED").code).toBe(
      "TOO_MANY_ATTEMPTS",
    );
  });
});
