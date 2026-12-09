import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { mockGetAuthSessionState, mockReferenceLookup, mockRemove } = vi.hoisted(
  () => ({
    mockGetAuthSessionState: vi.fn(),
    mockReferenceLookup: vi.fn(),
    mockRemove: vi.fn(),
  }),
);

vi.mock("@/lib/auth/session", () => ({
  getAuthSessionState: mockGetAuthSessionState,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          limit: mockReferenceLookup,
        }),
      }),
    }),
    storage: {
      from: () => ({
        remove: mockRemove,
      }),
    },
  }),
}));

import { discardUnsavedUploadAction } from "./uploads";

const STORE = "11111111-1111-4111-8111-111111111111";
const OTHER_STORE = "99999999-9999-4999-8999-999999999999";
const PROFILE = "22222222-2222-4222-8222-222222222222";
const OTHER_PROFILE = "33333333-3333-4333-8333-333333333333";
const FILE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg";

function activeSession(role: "OWNER" | "MANAGER" | "CREW") {
  return {
    status: "active",
    profile: { id: PROFILE, storeId: STORE, role },
  };
}

describe("discardUnsavedUploadAction (Issue #33 · M-9, #34)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReferenceLookup.mockResolvedValue({ data: [], error: null });
    mockRemove.mockResolvedValue({ data: [], error: null });
  });

  it("사장님이 저장하지 않은 레시피·매뉴얼 사진을 지운다", async () => {
    mockGetAuthSessionState.mockResolvedValue(activeSession("OWNER"));

    for (const bucket of ["recipe-images", "manual-images"] as const) {
      await expect(
        discardUnsavedUploadAction({ bucket, path: `${STORE}/${FILE}` }),
      ).resolves.toEqual({ ok: true });
    }
    expect(mockRemove).toHaveBeenCalledTimes(2);
    expect(mockRemove).toHaveBeenCalledWith([`${STORE}/${FILE}`]);
  });

  it("매니저·크루는 레시피·매뉴얼 사진을 지울 수 없다 (Storage RLS와 같은 경계)", async () => {
    for (const role of ["MANAGER", "CREW"] as const) {
      mockGetAuthSessionState.mockResolvedValue(activeSession(role));

      for (const bucket of ["recipe-images", "manual-images"] as const) {
        await expect(
          discardUnsavedUploadAction({ bucket, path: `${STORE}/${FILE}` }),
        ).resolves.toEqual({ ok: false, reason: "FORBIDDEN" });
      }
    }
    expect(mockReferenceLookup).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("재직자는 본인 폴더의 저장하지 않은 문의 스크린샷을 지운다", async () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      mockGetAuthSessionState.mockResolvedValue(activeSession(role));

      await expect(
        discardUnsavedUploadAction({
          bucket: "inquiry-screenshots",
          path: `${STORE}/${PROFILE}/${FILE}`,
        }),
      ).resolves.toEqual({ ok: true });
    }
    expect(mockRemove).toHaveBeenCalledTimes(3);
  });

  it("다른 직원 폴더의 문의 스크린샷은 사장님도 이 경로로 지울 수 없다", async () => {
    mockGetAuthSessionState.mockResolvedValue(activeSession("OWNER"));

    await expect(
      discardUnsavedUploadAction({
        bucket: "inquiry-screenshots",
        path: `${STORE}/${OTHER_PROFILE}/${FILE}`,
      }),
    ).resolves.toEqual({ ok: false, reason: "INVALID_PATH" });
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("다른 매장 폴더의 파일은 지울 수 없다", async () => {
    mockGetAuthSessionState.mockResolvedValue(activeSession("OWNER"));

    await expect(
      discardUnsavedUploadAction({
        bucket: "recipe-images",
        path: `${OTHER_STORE}/${FILE}`,
      }),
    ).resolves.toEqual({ ok: false, reason: "INVALID_PATH" });
    expect(mockReferenceLookup).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("로그인하지 않았거나 퇴사한 계정은 지울 수 없다", async () => {
    for (const status of ["unauthenticated", "unlinked", "inactive", "error"]) {
      mockGetAuthSessionState.mockResolvedValue({ status });

      await expect(
        discardUnsavedUploadAction({
          bucket: "recipe-images",
          path: `${STORE}/${FILE}`,
        }),
      ).resolves.toEqual({ ok: false, reason: "FORBIDDEN" });
    }
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("이미 레코드에 저장된 사진은 지우지 않는다", async () => {
    mockGetAuthSessionState.mockResolvedValue(activeSession("OWNER"));
    mockReferenceLookup.mockResolvedValue({
      data: [{ id: "recipe-1" }],
      error: null,
    });

    await expect(
      discardUnsavedUploadAction({
        bucket: "recipe-images",
        path: `${STORE}/${FILE}`,
      }),
    ).resolves.toEqual({ ok: false, reason: "IN_USE" });
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("알 수 없는 버킷과 잘못된 입력은 세션을 보기 전에 거부한다", async () => {
    const badInputs = [
      { bucket: "avatars", path: `${STORE}/${FILE}` },
      { bucket: "recipe-images", path: null },
      { bucket: "recipe-images" },
      null,
    ];

    for (const input of badInputs) {
      await expect(
        discardUnsavedUploadAction(
          input as unknown as Parameters<typeof discardUnsavedUploadAction>[0],
        ),
      ).resolves.toEqual({ ok: false, reason: "INVALID_PATH" });
    }
    expect(mockGetAuthSessionState).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("세션 확인이나 삭제가 실패해도 예외를 던지지 않는다", async () => {
    mockGetAuthSessionState.mockRejectedValue(new Error("session lookup failed"));
    await expect(
      discardUnsavedUploadAction({
        bucket: "recipe-images",
        path: `${STORE}/${FILE}`,
      }),
    ).resolves.toEqual({ ok: false, reason: "CHECK_FAILED" });

    mockGetAuthSessionState.mockResolvedValue(activeSession("OWNER"));
    mockRemove.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(
      discardUnsavedUploadAction({
        bucket: "recipe-images",
        path: `${STORE}/${FILE}`,
      }),
    ).resolves.toEqual({ ok: false, reason: "REMOVE_FAILED" });
  });
});
