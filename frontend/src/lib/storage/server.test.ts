import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { mockReferenceLookup, mockRemove, mockCreateAdminClient } = vi.hoisted(
  () => ({
    mockReferenceLookup: vi.fn(),
    mockRemove: vi.fn(),
    mockCreateAdminClient: vi.fn(),
  }),
);

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: mockCreateAdminClient,
}));

import {
  discardUnreferencedUpload,
  isStorageBucketName,
  isUploadObjectPath,
} from "./server";

const STORE = "11111111-1111-4111-8111-111111111111";
const OTHER_STORE = "99999999-9999-4999-8999-999999999999";
const PROFILE = "22222222-2222-4222-8222-222222222222";
const OTHER_PROFILE = "33333333-3333-4333-8333-333333333333";
const FILE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg";

/** 조회한 테이블·컬럼·경로와 삭제한 버킷·경로를 기록하는 가짜 admin 클라이언트. */
function installAdminClient() {
  const calls = {
    lookups: [] as { table: string; column: string; value: string }[],
    removals: [] as { bucket: string; paths: string[] }[],
  };

  mockCreateAdminClient.mockImplementation(() => ({
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, value: string) => ({
          limit: () => {
            calls.lookups.push({ table, column, value });
            return mockReferenceLookup();
          },
        }),
      }),
    }),
    storage: {
      from: (bucket: string) => ({
        remove: (paths: string[]) => {
          calls.removals.push({ bucket, paths });
          return mockRemove();
        },
      }),
    },
  }));

  return calls;
}

describe("isUploadObjectPath — ADR-0006 경로와 정확히 같은 모양만 허용", () => {
  it("레시피·매뉴얼: {store_id}/{uuid}.{ext}", () => {
    for (const bucket of ["recipe-images", "manual-images"] as const) {
      expect(
        isUploadObjectPath({ bucket, path: `${STORE}/${FILE}`, storeId: STORE }),
      ).toBe(true);
    }
  });

  it("문의 스크린샷: {store_id}/{profile_id}/{uuid}.{ext}", () => {
    expect(
      isUploadObjectPath({
        bucket: "inquiry-screenshots",
        path: `${STORE}/${PROFILE}/${FILE}`,
        storeId: STORE,
        profileId: PROFILE,
      }),
    ).toBe(true);
  });

  it("다른 매장 폴더는 거부한다", () => {
    expect(
      isUploadObjectPath({
        bucket: "recipe-images",
        path: `${OTHER_STORE}/${FILE}`,
        storeId: STORE,
      }),
    ).toBe(false);
  });

  it("문의 스크린샷은 다른 직원 폴더를 거부한다", () => {
    expect(
      isUploadObjectPath({
        bucket: "inquiry-screenshots",
        path: `${STORE}/${OTHER_PROFILE}/${FILE}`,
        storeId: STORE,
        profileId: PROFILE,
      }),
    ).toBe(false);
  });

  it("문의 스크린샷은 profileId 없이는 통과하지 못한다", () => {
    expect(
      isUploadObjectPath({
        bucket: "inquiry-screenshots",
        path: `${STORE}//${FILE}`,
        storeId: STORE,
      }),
    ).toBe(false);
  });

  it("폴더 깊이가 다르면 거부한다", () => {
    expect(
      isUploadObjectPath({
        bucket: "recipe-images",
        path: `${STORE}/${PROFILE}/${FILE}`,
        storeId: STORE,
      }),
    ).toBe(false);
    expect(
      isUploadObjectPath({
        bucket: "inquiry-screenshots",
        path: `${STORE}/${FILE}`,
        storeId: STORE,
        profileId: PROFILE,
      }),
    ).toBe(false);
  });

  it("경로 조작과 앱이 만들지 않는 파일 이름을 거부한다", () => {
    const rejected = [
      `${STORE}/../${OTHER_STORE}/${FILE}`,
      `${STORE}/..`,
      `/${STORE}/${FILE}`,
      `${STORE}/${FILE} `,
      `${STORE}/`,
      `${STORE}/menu.jpg`,
      `${STORE}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.gif`,
      `${STORE}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      "",
    ];
    for (const path of rejected) {
      expect(
        isUploadObjectPath({ bucket: "recipe-images", path, storeId: STORE }),
      ).toBe(false);
    }
  });

  it("crypto.randomUUID가 없을 때 쓰는 대체 이름도 받는다", () => {
    expect(
      isUploadObjectPath({
        bucket: "manual-images",
        path: `${STORE}/19b0c1d2e3f-0a1b2c3d-4000-8000-0a1b2c3d4e5f.webp`,
        storeId: STORE,
      }),
    ).toBe(true);
  });
});

describe("isStorageBucketName", () => {
  it("세 버킷 이름만 받는다", () => {
    expect(isStorageBucketName("recipe-images")).toBe(true);
    expect(isStorageBucketName("manual-images")).toBe(true);
    expect(isStorageBucketName("inquiry-screenshots")).toBe(true);
    expect(isStorageBucketName("avatars")).toBe(false);
    expect(isStorageBucketName("toString")).toBe(false);
    expect(isStorageBucketName(undefined)).toBe(false);
  });
});

describe("discardUnreferencedUpload — 레코드가 가리키는 파일은 지우지 않는다", () => {
  const path = `${STORE}/${FILE}`;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("어떤 레코드도 가리키지 않으면 지운다", async () => {
    const calls = installAdminClient();
    mockReferenceLookup.mockResolvedValue({ data: [], error: null });
    mockRemove.mockResolvedValue({ data: [{ name: path }], error: null });

    await expect(discardUnreferencedUpload("recipe-images", path)).resolves.toBe(
      "REMOVED",
    );
    expect(calls.lookups).toEqual([
      { table: "recipes", column: "image_path", value: path },
    ]);
    expect(calls.removals).toEqual([{ bucket: "recipe-images", paths: [path] }]);
  });

  it("버킷마다 맞는 테이블과 컬럼에서 참조를 찾는다", async () => {
    const calls = installAdminClient();
    mockReferenceLookup.mockResolvedValue({ data: [], error: null });
    mockRemove.mockResolvedValue({ data: [], error: null });

    await discardUnreferencedUpload("manual-images", path);
    await discardUnreferencedUpload(
      "inquiry-screenshots",
      `${STORE}/${PROFILE}/${FILE}`,
    );

    expect(calls.lookups.map(({ table, column }) => ({ table, column }))).toEqual(
      [
        { table: "operation_manuals", column: "image_path" },
        { table: "support_inquiries", column: "screenshot_path" },
      ],
    );
  });

  it("레코드가 가리키고 있으면 지우지 않는다", async () => {
    const calls = installAdminClient();
    mockReferenceLookup.mockResolvedValue({
      data: [{ id: "recipe-1" }],
      error: null,
    });

    await expect(discardUnreferencedUpload("recipe-images", path)).resolves.toBe(
      "IN_USE",
    );
    expect(calls.removals).toEqual([]);
  });

  it("참조 확인이 실패하면 지우지 않는다", async () => {
    const calls = installAdminClient();
    mockReferenceLookup.mockResolvedValue({
      data: null,
      error: { message: "timeout" },
    });

    await expect(discardUnreferencedUpload("recipe-images", path)).resolves.toBe(
      "CHECK_FAILED",
    );
    expect(calls.removals).toEqual([]);
  });

  it("참조 확인 결과가 배열이 아니어도 지우지 않는다", async () => {
    const calls = installAdminClient();
    mockReferenceLookup.mockResolvedValue({ data: null, error: null });

    await expect(discardUnreferencedUpload("recipe-images", path)).resolves.toBe(
      "CHECK_FAILED",
    );
    expect(calls.removals).toEqual([]);
  });

  it("스토리지 삭제가 실패해도 예외를 던지지 않는다", async () => {
    installAdminClient();
    mockReferenceLookup.mockResolvedValue({ data: [], error: null });
    mockRemove.mockResolvedValue({ data: null, error: { message: "boom" } });

    await expect(discardUnreferencedUpload("recipe-images", path)).resolves.toBe(
      "REMOVE_FAILED",
    );
  });

  it("환경 변수가 없어 admin 클라이언트를 만들지 못해도 예외를 던지지 않는다", async () => {
    mockCreateAdminClient.mockImplementation(() => {
      throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY.");
    });

    await expect(discardUnreferencedUpload("recipe-images", path)).resolves.toBe(
      "CHECK_FAILED",
    );
  });
});
