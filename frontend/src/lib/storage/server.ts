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
