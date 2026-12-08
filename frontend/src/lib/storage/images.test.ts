import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: vi.fn(),
}));

import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_EDGE_PX,
  MAX_SOURCE_IMAGE_BYTES,
  buildStorageObjectPath,
  prepareImageForUpload,
  type DecodedImage,
  type ImageCodec,
} from "./images";

const MB = 1024 * 1024;

function fileOf(bytes: number, type: string, name = "photo"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function blobOf(bytes: number, type: string): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}

/** 가짜 코덱: 풀어 낸 크기와 다시 압축한 결과를 테스트가 정합니다. */
function fakeCodec(options: {
  decoded?: DecodedImage;
  decodeFails?: boolean;
  encoded?: Blob | null;
  encodeThrows?: boolean;
}) {
  const decode = vi.fn(async () => {
    if (options.decodeFails) throw new Error("image_load_failed");
    return options.decoded ?? { width: 4032, height: 3024 };
  });
  const encode = vi.fn<ImageCodec["encode"]>(async () => {
    if (options.encodeThrows) throw new Error("canvas_failed");
    return options.encoded === undefined
      ? blobOf(300 * 1024, "image/jpeg")
      : options.encoded;
  });
  const codec: ImageCodec = { decode, encode };
  return { codec, decode, encode };
}

describe("prepareImageForUpload — 검사 순서 (Issue #33 · M-9)", () => {
  it("5MB를 넘는 폰 카메라 원본도 줄인 결과가 5MB 이하면 받는다", async () => {
    const { codec, decode, encode } = fakeCodec({
      decoded: { width: 4032, height: 3024 },
      encoded: blobOf(300 * 1024, "image/jpeg"),
    });

    const result = await prepareImageForUpload(
      fileOf(6 * MB, "image/jpeg"),
      codec,
    );

    expect(result).toMatchObject({
      ok: true,
      mimeType: "image/jpeg",
      resized: true,
    });
    if (result.ok) expect(result.blob.size).toBe(300 * 1024);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(encode).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        width: MAX_IMAGE_EDGE_PX,
        height: 960,
        mimeType: "image/jpeg",
      }),
    );
  });

  it("세로 사진은 긴 변(높이)을 1280px에 맞춘다", async () => {
    const { codec, encode } = fakeCodec({
      decoded: { width: 3024, height: 4032 },
    });

    await prepareImageForUpload(fileOf(8 * MB, "image/jpeg"), codec);

    expect(encode).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ width: 960, height: MAX_IMAGE_EDGE_PX }),
    );
  });

  it("허용하지 않는 형식은 풀어 보지도 않고 거부한다", async () => {
    const { codec, decode } = fakeCodec({});

    for (const type of ["image/heic", "image/gif", "application/pdf", ""]) {
      const result = await prepareImageForUpload(fileOf(1 * MB, type), codec);
      expect(result).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
    }
    expect(decode).not.toHaveBeenCalled();
  });

  it("원본이 30MB를 넘으면 풀지 않고 거부한다", async () => {
    const { codec, decode } = fakeCodec({});

    const result = await prepareImageForUpload(
      fileOf(MAX_SOURCE_IMAGE_BYTES + 1, "image/jpeg"),
      codec,
    );

    expect(result).toMatchObject({ ok: false, code: "SOURCE_TOO_LARGE" });
    expect(decode).not.toHaveBeenCalled();
  });

  it("정확히 30MB인 원본은 풀어서 줄인다", async () => {
    const { codec, decode } = fakeCodec({});

    const result = await prepareImageForUpload(
      fileOf(MAX_SOURCE_IMAGE_BYTES, "image/jpeg"),
      codec,
    );

    expect(result.ok).toBe(true);
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it("작고 가벼운 사진은 다시 압축하지 않고 원본 그대로 쓴다", async () => {
    const { codec, encode } = fakeCodec({
      decoded: { width: 1280, height: 720 },
    });
    const file = fileOf(400 * 1024, "image/webp");

    const result = await prepareImageForUpload(file, codec);

    expect(result).toEqual({
      ok: true,
      blob: file,
      mimeType: "image/webp",
      resized: false,
    });
    expect(encode).not.toHaveBeenCalled();
  });

  it("긴 변은 1280px 이하지만 5MB를 넘는 사진은 같은 크기로 다시 압축한다", async () => {
    const { codec, encode } = fakeCodec({
      decoded: { width: 1200, height: 900 },
      encoded: blobOf(600 * 1024, "image/jpeg"),
    });

    const result = await prepareImageForUpload(
      fileOf(6 * MB, "image/jpeg"),
      codec,
    );

    expect(result).toMatchObject({ ok: true, resized: true });
    expect(encode).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ width: 1200, height: 900 }),
    );
  });

  it("PNG는 PNG로, WebP는 JPEG으로 다시 압축한다", async () => {
    const png = fakeCodec({ encoded: blobOf(1 * MB, "image/png") });
    const pngResult = await prepareImageForUpload(
      fileOf(7 * MB, "image/png"),
      png.codec,
    );
    expect(pngResult).toMatchObject({ ok: true, mimeType: "image/png" });

    const webp = fakeCodec({ encoded: blobOf(1 * MB, "image/jpeg") });
    const webpResult = await prepareImageForUpload(
      fileOf(7 * MB, "image/webp"),
      webp.codec,
    );
    expect(webpResult).toMatchObject({ ok: true, mimeType: "image/jpeg" });
  });

  it("줄인 뒤에도 5MB를 넘으면 거부한다", async () => {
    const { codec } = fakeCodec({
      encoded: blobOf(MAX_IMAGE_BYTES + 1, "image/png"),
    });

    const result = await prepareImageForUpload(
      fileOf(9 * MB, "image/png"),
      codec,
    );

    expect(result).toMatchObject({ ok: false, code: "STILL_TOO_LARGE" });
  });

  it("줄인 결과가 정확히 5MB면 받는다 (버킷 제한과 같은 경계)", async () => {
    const { codec } = fakeCodec({
      encoded: blobOf(MAX_IMAGE_BYTES, "image/jpeg"),
    });

    const result = await prepareImageForUpload(
      fileOf(9 * MB, "image/jpeg"),
      codec,
    );

    expect(result.ok).toBe(true);
  });
});

describe("prepareImageForUpload — 줄일 수 없는 파일", () => {
  it("풀기에 실패한 5MB 이하 파일은 원본 그대로 올린다", async () => {
    const { codec, encode } = fakeCodec({ decodeFails: true });
    const file = fileOf(2 * MB, "image/jpeg");

    const result = await prepareImageForUpload(file, codec);

    expect(result).toEqual({
      ok: true,
      blob: file,
      mimeType: "image/jpeg",
      resized: false,
    });
    expect(encode).not.toHaveBeenCalled();
  });

  it("풀기에 실패한 5MB 초과 파일은 버킷에 보내지 않고 거부한다", async () => {
    const { codec } = fakeCodec({ decodeFails: true });

    const result = await prepareImageForUpload(
      fileOf(6 * MB, "image/jpeg"),
      codec,
    );

    expect(result).toMatchObject({ ok: false, code: "CANNOT_SHRINK" });
  });

  it("다시 압축하지 못했을 때도 원본 크기로 판단한다", async () => {
    const small = await prepareImageForUpload(
      fileOf(3 * MB, "image/jpeg"),
      fakeCodec({ encoded: null }).codec,
    );
    expect(small).toMatchObject({ ok: true, resized: false });

    const large = await prepareImageForUpload(
      fileOf(6 * MB, "image/jpeg"),
      fakeCodec({ encoded: null }).codec,
    );
    expect(large).toMatchObject({ ok: false, code: "CANNOT_SHRINK" });

    const thrown = await prepareImageForUpload(
      fileOf(6 * MB, "image/jpeg"),
      fakeCodec({ encodeThrows: true }).codec,
    );
    expect(thrown).toMatchObject({ ok: false, code: "CANNOT_SHRINK" });
  });

  it("브라우저가 다른 형식으로 압축해 돌려주면 그 결과를 쓰지 않는다", async () => {
    const { codec } = fakeCodec({ encoded: blobOf(1 * MB, "image/png") });
    const file = fileOf(3 * MB, "image/jpeg");

    const result = await prepareImageForUpload(file, codec);

    expect(result).toMatchObject({ ok: true, blob: file, resized: false });
  });

  it("풀어 낸 크기가 0이면 풀기 실패로 본다", async () => {
    const { codec, encode } = fakeCodec({ decoded: { width: 0, height: 0 } });

    const result = await prepareImageForUpload(
      fileOf(6 * MB, "image/jpeg"),
      codec,
    );

    expect(result).toMatchObject({ ok: false, code: "CANNOT_SHRINK" });
    expect(encode).not.toHaveBeenCalled();
  });

  it("코덱이 없는 환경(서버 렌더)에서도 원본 크기로 판단한다", async () => {
    const small = await prepareImageForUpload(
      fileOf(1 * MB, "image/png"),
      null,
    );
    expect(small).toMatchObject({ ok: true, resized: false });

    const large = await prepareImageForUpload(
      fileOf(6 * MB, "image/png"),
      null,
    );
    expect(large).toMatchObject({ ok: false, code: "CANNOT_SHRINK" });
  });
});

describe("버킷 서버 제한과의 정합", () => {
  const bucketsMigration = readFileSync(
    resolve(
      import.meta.dirname,
      "../../../../backend/supabase/migrations/20261207000100_m1_storage_buckets.sql",
    ),
    "utf8",
  );

  it("클라이언트 최종 크기 제한이 버킷 file_size_limit과 같다", () => {
    const limits = [...bucketsMigration.matchAll(/^\s*(\d{6,}),\s*$/gm)].map(
      (match) => Number(match[1]),
    );

    expect(limits).toHaveLength(3);
    expect(new Set(limits)).toEqual(new Set([MAX_IMAGE_BYTES]));
  });

  it("클라이언트 허용 형식이 버킷 allowed_mime_types와 같다", () => {
    const mimeLists = [
      ...bucketsMigration.matchAll(/^\s*ARRAY\[(.+)\]\s*$/gm),
    ].map((match) =>
      (match[1] ?? "").split(",").map((item) => item.trim().replace(/'/g, "")),
    );

    expect(mimeLists).toHaveLength(3);
    for (const mimes of mimeLists) {
      expect(mimes).toEqual([...ALLOWED_IMAGE_MIME_TYPES]);
    }
  });
});

describe("buildStorageObjectPath — ADR-0006 경로 규칙", () => {
  const storeId = "11111111-1111-4111-8111-111111111111";
  const profileId = "22222222-2222-4222-8222-222222222222";
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

  it("레시피·매뉴얼 사진은 {store_id}/{uuid}.{ext}", () => {
    for (const bucket of ["recipe-images", "manual-images"] as const) {
      expect(
        buildStorageObjectPath({ bucket, storeId, mimeType: "image/jpeg" }),
      ).toMatch(new RegExp(`^${storeId}/${uuid}\\.jpg$`));
    }
  });

  it("문의 스크린샷은 {store_id}/{reporter_id}/{uuid}.{ext}", () => {
    expect(
      buildStorageObjectPath({
        bucket: "inquiry-screenshots",
        storeId,
        profileId,
        mimeType: "image/png",
      }),
    ).toMatch(new RegExp(`^${storeId}/${profileId}/${uuid}\\.png$`));
  });

  it("올릴 때마다 다른 경로를 만든다", () => {
    const params = {
      bucket: "recipe-images" as const,
      storeId,
      mimeType: "image/webp",
    };
    expect(buildStorageObjectPath(params)).not.toBe(
      buildStorageObjectPath(params),
    );
  });
});
