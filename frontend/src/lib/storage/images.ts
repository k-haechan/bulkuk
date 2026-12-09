import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/**
 * 버킷에 올라가는 파일의 최대 크기. Storage 버킷의 서버 측 제한
 * (`20261207000100_m1_storage_buckets.sql`의 `file_size_limit = 5242880`)과 같은 값입니다.
 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB

/**
 * 고를 수 있는 원본 사진의 최대 크기. 폰 카메라 원본(4~12MB)은 긴 변 1280px로 줄이면
 * 5MB 안에 들어오므로 원본 단계에서는 이 값까지 받습니다. 그보다 큰 파일은 기기 메모리로
 * 풀다가 탭이 죽을 수 있어 풀기 전에 거부합니다.
 */
export const MAX_SOURCE_IMAGE_BYTES = 30 * 1024 * 1024; // 30MB

export const MAX_IMAGE_EDGE_PX = 1280;
export const RESIZED_IMAGE_QUALITY = 0.85;

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export type StorageBucketName =
  | "recipe-images"
  | "manual-images"
  | "inquiry-screenshots";

function isAllowedImageMime(mime: string): mime is AllowedImageMime {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime);
}

function mimeToExt(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

function generateUuid(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}-4000-8000-${Math.random().toString(16).slice(2, 14)}`;
}

export function buildStorageObjectPath(params: {
  bucket: StorageBucketName;
  storeId: string;
  profileId?: string;
  mimeType: string;
}): string {
  const ext = mimeToExt(params.mimeType);
  const fileName = `${generateUuid()}.${ext}`;
  if (params.bucket === "inquiry-screenshots") {
    if (!params.profileId) {
      throw new Error("profileId is required for inquiry-screenshots path");
    }
    return `${params.storeId}/${params.profileId}/${fileName}`;
  }
  return `${params.storeId}/${fileName}`;
}

/** 풀어 낸 이미지의 픽셀 크기. */
export interface DecodedImage {
  width: number;
  height: number;
}

/**
 * 이미지를 풀고 다시 압축하는 수단. 브라우저에서는 `<img>`와 `<canvas>`가 맡고,
 * 테스트에서는 가짜를 넣어 검사 순서만 확인합니다.
 */
export interface ImageCodec<TImage extends DecodedImage = DecodedImage> {
  /** 풀 수 없는 파일이면 예외를 던집니다. */
  decode(file: Blob): Promise<TImage>;
  /** 압축할 수 없으면 `null`을 돌려줍니다. */
  encode(
    image: TImage,
    target: {
      width: number;
      height: number;
      mimeType: AllowedImageMime;
      quality: number;
    },
  ): Promise<Blob | null>;
}

export type PrepareImageFailureCode =
  | "UNSUPPORTED_TYPE"
  | "SOURCE_TOO_LARGE"
  | "CANNOT_SHRINK"
  | "STILL_TOO_LARGE";

export type PreparedImage =
  | { ok: true; blob: Blob; mimeType: AllowedImageMime; resized: boolean }
  | { ok: false; code: PrepareImageFailureCode; message: string };

const PREPARE_FAILURE_MESSAGES: Record<PrepareImageFailureCode, string> = {
  UNSUPPORTED_TYPE: "JPEG, PNG, WebP 형식의 이미지 파일만 업로드할 수 있습니다.",
  SOURCE_TOO_LARGE:
    "사진 원본이 너무 큽니다(30MB 초과). 더 작은 사진을 선택해 주세요.",
  CANNOT_SHRINK:
    "이 사진은 기기에서 크기를 줄이지 못했습니다. 5MB 이하 사진을 선택해 주세요.",
  STILL_TOO_LARGE:
    "리사이즈 후에도 5MB를 초과합니다. 더 작은 이미지를 선택해 주세요.",
};

function prepareFailure(code: PrepareImageFailureCode): PreparedImage {
  return { ok: false, code, message: PREPARE_FAILURE_MESSAGES[code] };
}

/**
 * 고른 사진을 버킷에 올릴 수 있는 형태로 준비합니다 (GitHub Issue #33 · M-9).
 *
 * 5MB 제한은 **줄인 뒤의 크기**에 적용합니다. 폰 카메라 원본은 5MB를 넘는 일이 흔하지만
 * 긴 변 1280px로 줄이면 대부분 수백 KB가 되므로, 원본 크기만 보고 거부하면 안 됩니다.
 *
 * 1. 허용 형식(JPEG·PNG·WebP)이 아니면 거부
 * 2. 원본이 30MB를 넘으면 풀지 않고 거부
 * 3. 긴 변이 1280px를 넘거나 원본이 5MB를 넘으면 줄여서 다시 압축
 * 4. 줄일 수 없는 파일(풀기 실패, 캔버스 미지원)은 원본이 5MB 이하일 때만 그대로 사용
 * 5. 결과가 5MB를 넘으면 거부
 */
export async function prepareImageForUpload<TImage extends DecodedImage>(
  file: File,
  codec: ImageCodec<TImage> | null,
): Promise<PreparedImage> {
  const sourceMime = file.type;
  if (!isAllowedImageMime(sourceMime)) {
    return prepareFailure("UNSUPPORTED_TYPE");
  }

  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    return prepareFailure("SOURCE_TOO_LARGE");
  }

  // 줄일 수 없을 때의 공통 처리: 원본이 버킷 제한 안이면 그대로, 아니면 이유를 알리고 거부.
  const keepOriginal = (): PreparedImage =>
    file.size <= MAX_IMAGE_BYTES
      ? { ok: true, blob: file, mimeType: sourceMime, resized: false }
      : prepareFailure("CANNOT_SHRINK");

  if (!codec) {
    return keepOriginal();
  }

  let image: TImage;
  try {
    image = await codec.decode(file);
  } catch {
    return keepOriginal();
  }

  const maxSide = Math.max(image.width, image.height);
  if (!Number.isFinite(maxSide) || maxSide <= 0) {
    return keepOriginal();
  }

  if (maxSide <= MAX_IMAGE_EDGE_PX && file.size <= MAX_IMAGE_BYTES) {
    return { ok: true, blob: file, mimeType: sourceMime, resized: false };
  }

  const scale = Math.min(1, MAX_IMAGE_EDGE_PX / maxSide);
  // 투명 배경을 지키려고 PNG는 PNG로, 나머지는 JPEG으로 압축합니다.
  const outputMime: AllowedImageMime =
    sourceMime === "image/png" ? "image/png" : "image/jpeg";

  let encoded: Blob | null;
  try {
    encoded = await codec.encode(image, {
      width: Math.max(1, Math.round(image.width * scale)),
      height: Math.max(1, Math.round(image.height * scale)),
      mimeType: outputMime,
      quality: RESIZED_IMAGE_QUALITY,
    });
  } catch {
    encoded = null;
  }

  // 요청한 형식을 지원하지 않는 브라우저는 다른 형식으로 돌려주므로 결과 형식도 확인합니다.
  if (!encoded || (encoded.type !== "" && encoded.type !== outputMime)) {
    return keepOriginal();
  }

  if (encoded.size > MAX_IMAGE_BYTES) {
    return prepareFailure("STILL_TOO_LARGE");
  }

  return { ok: true, blob: encoded, mimeType: outputMime, resized: true };
}

interface BrowserDecodedImage extends DecodedImage {
  element: HTMLImageElement;
}

/** 브라우저의 `<img>` 풀기 + `<canvas>` 압축. 서버 렌더 환경에서는 `null`입니다. */
export function createBrowserImageCodec(): ImageCodec<BrowserDecodedImage> | null {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  return {
    async decode(file) {
      const objectUrl = URL.createObjectURL(file);
      try {
        const element = await new Promise<HTMLImageElement>(
          (resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("image_load_failed"));
            el.src = objectUrl;
          },
        );
        return {
          width: element.naturalWidth,
          height: element.naturalHeight,
          element,
        };
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    },

    async encode(image, target) {
      const canvas = document.createElement("canvas");
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(image.element, 0, 0, target.width, target.height);
      return new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, target.mimeType, target.quality),
      );
    },
  };
}

export async function uploadImageToPrivateBucket(params: {
  bucket: StorageBucketName;
  storeId: string;
  profileId?: string;
  file: File;
}): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
  const prepared = await prepareImageForUpload(
    params.file,
    createBrowserImageCodec(),
  );
  if (!prepared.ok) {
    return { ok: false, message: prepared.message };
  }

  const objectPath = buildStorageObjectPath({
    bucket: params.bucket,
    storeId: params.storeId,
    profileId: params.profileId,
    mimeType: prepared.mimeType,
  });

  const supabase = createSupabaseBrowserClient();
  const { error } = await supabase.storage
    .from(params.bucket)
    .upload(objectPath, prepared.blob, {
      contentType: prepared.mimeType,
      upsert: false,
    });

  if (error) {
    return {
      ok: false,
      message: "이미지 업로드에 실패했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  return { ok: true, path: objectPath };
}
