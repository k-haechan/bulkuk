"use server";

import { getAuthSessionState } from "@/lib/auth/session";
import type { StorageBucketName } from "@/lib/storage/images";
import {
  discardUnreferencedUpload,
  isStorageBucketName,
  isUploadObjectPath,
} from "@/lib/storage/server";

export type DiscardUploadResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "FORBIDDEN"
        | "INVALID_PATH"
        | "IN_USE"
        | "CHECK_FAILED"
        | "REMOVE_FAILED";
    };

/**
 * 편집 창에서 올렸지만 저장하지 않은 사진을 지웁니다 (GitHub Issue #33 · M-9, #34).
 *
 * 최선 노력(best-effort)입니다. 실패해도 예외를 던지지 않고, 호출한 화면은 결과를
 * 기다리거나 사용자에게 알리지 않습니다. 지우지 못한 파일은 미연결 상태로 남을 뿐
 * 화면 동작에는 영향이 없습니다.
 *
 * - 레시피·매뉴얼 사진: 업로드 권한과 같게 `OWNER`만, 소속 매장 폴더의 파일만.
 * - 문의 스크린샷: 재직자 누구나, 본인 폴더(`{store_id}/{profile_id}/`)의 파일만.
 * - 어느 경우든 레코드가 가리키는 파일은 지우지 않습니다(`discardUnreferencedUpload`).
 */
export async function discardUnsavedUploadAction(input: {
  bucket: StorageBucketName;
  path: string;
}): Promise<DiscardUploadResult> {
  try {
    const bucket: unknown = input?.bucket;
    const path: unknown = input?.path;
    if (!isStorageBucketName(bucket) || typeof path !== "string") {
      return { ok: false, reason: "INVALID_PATH" };
    }

    const session = await getAuthSessionState();
    if (session.status !== "active") {
      return { ok: false, reason: "FORBIDDEN" };
    }
    if (bucket !== "inquiry-screenshots" && session.profile.role !== "OWNER") {
      return { ok: false, reason: "FORBIDDEN" };
    }

    if (
      !isUploadObjectPath({
        bucket,
        path,
        storeId: session.profile.storeId,
        profileId: session.profile.id,
      })
    ) {
      return { ok: false, reason: "INVALID_PATH" };
    }

    const outcome = await discardUnreferencedUpload(bucket, path);
    return outcome === "REMOVED"
      ? { ok: true }
      : { ok: false, reason: outcome };
  } catch {
    return { ok: false, reason: "CHECK_FAILED" };
  }
}
