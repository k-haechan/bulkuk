import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
export const MAX_IMAGE_EDGE_PX = 1280;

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

/**
 * Resizes an image File on the client canvas so the longest edge is <= 1280px.
 * Falls back to original file if canvas/image decode is unavailable.
 */
export async function resizeImageForUpload(
  file: File,
): Promise<{ ok: true; blob: Blob; mimeType: string } | { ok: false; message: string }> {
  if (
    !ALLOWED_IMAGE_MIME_TYPES.includes(file.type as AllowedImageMime)
  ) {
    return {
      ok: false,
      message: "JPEG, PNG, WebP 형식의 이미지 파일만 업로드할 수 있습니다.",
    };
  }

  if (file.size > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      message: "이미지 용량은 5MB 이하로 선택해 주세요.",
    };
  }

  if (typeof window === "undefined" || typeof document === "undefined") {
    return { ok: true, blob: file, mimeType: file.type };
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image_load_failed"));
      el.src = objectUrl;
    }).finally(() => {
      URL.revokeObjectURL(objectUrl);
    });

    const maxSide = Math.max(img.naturalWidth, img.naturalHeight);
    if (maxSide <= MAX_IMAGE_EDGE_PX) {
      return { ok: true, blob: file, mimeType: file.type };
    }

    const scale = MAX_IMAGE_EDGE_PX / maxSide;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { ok: true, blob: file, mimeType: file.type };
    }
    ctx.drawImage(img, 0, 0, width, height);

    const outputMime =
      file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputMime, 0.85),
    );
    if (!blob) {
      return { ok: true, blob: file, mimeType: file.type };
    }

    if (blob.size > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        message: "리사이즈 후에도 5MB를 초과합니다. 더 작은 이미지를 선택해 주세요.",
      };
    }

    return { ok: true, blob, mimeType: outputMime };
  } catch {
    return { ok: true, blob: file, mimeType: file.type };
  }
}

export async function uploadImageToPrivateBucket(params: {
  bucket: StorageBucketName;
  storeId: string;
  profileId?: string;
  file: File;
}): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
  const resized = await resizeImageForUpload(params.file);
  if (!resized.ok) {
    return resized;
  }

  const objectPath = buildStorageObjectPath({
    bucket: params.bucket,
    storeId: params.storeId,
    profileId: params.profileId,
    mimeType: resized.mimeType,
  });

  const supabase = createSupabaseBrowserClient();
  const { error } = await supabase.storage
    .from(params.bucket)
    .upload(objectPath, resized.blob, {
      contentType: resized.mimeType,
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
