import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { StorageBucketName } from "./images";

export const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes per M1 TRD

export function isValidStoragePathForScope(params: {
  bucket: StorageBucketName;
  path: string;
  storeId: string;
  profileId?: string;
}): boolean {
  const clean = params.path.trim();
  if (!clean || clean.includes("..") || clean.startsWith("/")) {
    return false;
  }
  const expectedPrefix =
    params.bucket === "inquiry-screenshots"
      ? `${params.storeId}/${params.profileId ?? ""}/`
      : `${params.storeId}/`;
  return clean.startsWith(expectedPrefix);
}

export async function createSignedUrlsMap(
  bucket: StorageBucketName,
  paths: (string | null | undefined)[],
  ttlSeconds: number = SIGNED_URL_TTL_SECONDS,
): Promise<Map<string, string>> {
  const uniquePaths = Array.from(
    new Set(paths.filter((p): p is string => Boolean(p && p.trim()))),
  );
  const result = new Map<string, string>();
  if (uniquePaths.length === 0) return result;

  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.storage
      .from(bucket)
      .createSignedUrls(uniquePaths, ttlSeconds);

    if (error || !data) return result;
    for (const entry of data) {
      if (entry.path && entry.signedUrl) {
        result.set(entry.path, entry.signedUrl);
      }
    }
  } catch {
    // Best-effort: never crash page render if Storage signing fails
  }
  return result;
}

/** 버킷별로 업로드 경로를 저장하는 테이블과 컬럼. */
const UPLOAD_REFERENCES: Record<
  StorageBucketName,
  { table: string; column: string }
> = {
  "recipe-images": { table: "recipes", column: "image_path" },
  "manual-images": { table: "operation_manuals", column: "image_path" },
  "inquiry-screenshots": {
    table: "support_inquiries",
    column: "screenshot_path",
  },
};

const UPLOAD_FILE_NAME_PATTERN = /^[0-9a-f-]{16,64}\.(jpg|png|webp)$/;

export function isStorageBucketName(value: unknown): value is StorageBucketName {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(UPLOAD_REFERENCES, value)
  );
}

/**
 * 앱이 직접 만든 업로드 경로(ADR-0006)와 **정확히** 같은 모양인지 확인합니다.
 * `isValidStoragePathForScope`는 접두사만 보므로, 파일을 지울 때는 폴더 깊이와
 * 파일 이름(`{uuid}.{ext}`)까지 맞는 경로만 받습니다.
 */
export function isUploadObjectPath(params: {
  bucket: StorageBucketName;
  path: string;
  storeId: string;
  profileId?: string;
}): boolean {
  if (params.path !== params.path.trim()) return false;
  if (!params.storeId) return false;

  const segments = params.path.split("/");
  const fileName = segments[segments.length - 1] ?? "";
  if (!UPLOAD_FILE_NAME_PATTERN.test(fileName)) return false;

  if (params.bucket === "inquiry-screenshots") {
    return (
      Boolean(params.profileId) &&
      segments.length === 3 &&
      segments[0] === params.storeId &&
      segments[1] === params.profileId
    );
  }
  return segments.length === 2 && segments[0] === params.storeId;
}

export type DiscardUploadOutcome =
  | "REMOVED"
  | "IN_USE"
  | "CHECK_FAILED"
  | "REMOVE_FAILED";

/**
 * 저장되지 않은 업로드 파일을 지웁니다 (GitHub Issue #33 · M-9, #34).
 *
 * 어떤 레코드도 이 경로를 가리키지 않을 때만 지웁니다. 화면이 "저장하지 않았다"고
 * 판단했더라도 실제로는 저장이 끝났을 수 있으므로(저장 응답이 끊긴 뒤 창을 닫은 경우),
 * 삭제 직전에 DB에서 한 번 더 확인합니다. 확인에 실패하면 지우지 않습니다.
 *
 * 호출 전에 세션·역할·경로 범위(`isUploadObjectPath`)를 반드시 검증해야 합니다.
 */
export async function discardUnreferencedUpload(
  bucket: StorageBucketName,
  path: string,
): Promise<DiscardUploadOutcome> {
  const reference = UPLOAD_REFERENCES[bucket];

  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from(reference.table)
      .select("id")
      .eq(reference.column, path)
      .limit(1);

    if (error || !Array.isArray(data)) return "CHECK_FAILED";
    if (data.length > 0) return "IN_USE";

    const { error: removeError } = await admin.storage
      .from(bucket)
      .remove([path]);
    return removeError ? "REMOVE_FAILED" : "REMOVED";
  } catch {
    return "CHECK_FAILED";
  }
}

export async function removeStorageObjectBestEffort(
  bucket: StorageBucketName,
  path: string | null | undefined,
): Promise<void> {
  if (!path || !path.trim()) return;
  try {
    const admin = createSupabaseAdminClient();
    await admin.storage.from(bucket).remove([path.trim()]);
  } catch {
    // Best-effort cleanup per M1 PRD/TRD
  }
}
