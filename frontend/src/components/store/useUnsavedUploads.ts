"use client";

import { useEffect, useMemo, useState } from "react";
import { discardUnsavedUploadAction } from "@/app/actions/uploads";
import type { StorageBucketName } from "@/lib/storage/images";
import { createUnsavedUploadTracker } from "@/lib/storage/unsaved-uploads";

/**
 * 저장하지 않은 업로드를 서버에 지워 달라고 요청합니다. 최선 노력입니다. 결과를 기다리지
 * 않고 실패도 알리지 않으므로, 삭제가 사용자 흐름(닫기·교체·저장)을 막지 않습니다.
 */
function discardUploads(bucket: StorageBucketName, paths: string[]): void {
  for (const path of paths) {
    void discardUnsavedUploadAction({ bucket, path }).catch(() => undefined);
  }
}

export interface UnsavedUploads {
  /**
   * 새 사진 업로드가 끝났을 때 부릅니다. 먼저 올린 미저장 사진은 지웁니다.
   * 편집이 이미 끝나 방금 올린 사진도 버렸으면 `false`를 돌려줍니다.
   */
  attach(path: string): boolean;
  /** "사진 제거"를 눌렀을 때 부릅니다. 이번 편집에서 올린 사진만 지웁니다. */
  detach(): void;
  /** 저장에 성공했을 때, 레코드에 저장된 경로(없으면 `null`)와 함께 부릅니다. */
  commit(savedPath: string | null): void;
}

/**
 * 편집 창이 열려 있는 동안 올린 사진을 추적하고, 저장하지 않은 사진을 교체·제거·닫기
 * 시점에 지웁니다 (GitHub Issue #33 · M-9, #34). 판단 규칙은
 * `lib/storage/unsaved-uploads.ts`에 있습니다.
 *
 * 이 훅을 쓰는 컴포넌트가 사라지면(창 닫기, 다른 화면으로 이동) 남은 미저장 사진을
 * 지웁니다. 탭을 닫거나 앱이 종료될 때는 요청을 보낼 수 없어 파일이 남을 수 있습니다.
 *
 * @param savedPath 편집을 시작할 때 레코드에 저장돼 있던 경로. 이 파일은 지우지 않습니다.
 */
export function useUnsavedUploads(
  bucket: StorageBucketName,
  savedPath: string | null,
): UnsavedUploads {
  const [tracker] = useState(() => createUnsavedUploadTracker(savedPath));

  useEffect(() => {
    tracker.resume();
    return () => {
      discardUploads(bucket, tracker.cancel());
    };
  }, [bucket, tracker]);

  return useMemo(
    () => ({
      attach(path) {
        const discarded = tracker.attach(path);
        discardUploads(bucket, discarded);
        return !discarded.includes(path);
      },
      detach() {
        discardUploads(bucket, tracker.detach());
      },
      commit(committedPath) {
        discardUploads(bucket, tracker.commit(committedPath));
      },
    }),
    [bucket, tracker],
  );
}
