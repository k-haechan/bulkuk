/**
 * 편집 창에서 올렸지만 저장하지 않은 사진을 추적합니다 (GitHub Issue #33 · M-9, #34).
 *
 * 사진은 저장 버튼이 아니라 파일을 고르는 순간 버킷에 올라갑니다(ADR-0006). 그 뒤
 * 창을 닫거나, 다른 사진으로 바꾸거나, "사진 제거"를 누르면 올라간 파일은 어떤
 * 레코드에도 연결되지 않은 채 남습니다. 정리 배치를 두지 않으므로(제로 코스트),
 * 그 시점에 화면이 직접 지워 달라고 요청합니다.
 *
 * 이 모듈은 **무엇을 지워도 되는지**만 판단합니다. 지워도 되는 것은 "이번 편집에서
 * 올렸고 아직 저장되지 않은 파일"뿐입니다. 이미 저장된 레코드가 가리키는 파일은
 * 사용자가 "사진 제거"를 눌렀더라도 저장 전에는 지우지 않습니다. 저장하지 않고 닫으면
 * 그 사진이 그대로 남아 있어야 하기 때문입니다. 저장된 사진의 정리는 DB 커밋 뒤
 * 서버 액션(`updateRecipeAction` 등)이 맡습니다.
 */
export interface UnsavedUploadTracker {
  /** 새 사진 업로드가 끝났을 때 부릅니다. 버려도 되는 경로를 돌려줍니다. */
  attach(path: string): string[];
  /** "사진 제거"를 눌렀을 때 부릅니다. */
  detach(): string[];
  /** 저장에 성공했을 때, 레코드에 저장된 경로(없으면 `null`)와 함께 부릅니다. */
  commit(savedPath: string | null): string[];
  /** 저장하지 않고 편집을 끝낼 때(닫기, 화면 이탈) 부릅니다. */
  cancel(): string[];
  /** `cancel` 뒤에 같은 편집을 이어 갈 때 부릅니다(React StrictMode의 재마운트). */
  resume(): void;
}

export function createUnsavedUploadTracker(
  savedPath: string | null,
): UnsavedUploadTracker {
  /** 레코드가 가리키는 경로. 어떤 경우에도 버릴 목록에 넣지 않습니다. */
  const saved = new Set<string>();
  /** 이번 편집에서 올렸고 아직 저장되지 않은 경로. */
  const pending = new Set<string>();
  let isActive = true;

  if (savedPath) saved.add(savedPath);

  function takePending(keep?: string): string[] {
    const discarded: string[] = [];
    for (const path of pending) {
      if (path === keep) continue;
      pending.delete(path);
      if (!saved.has(path)) discarded.push(path);
    }
    return discarded;
  }

  return {
    attach(path) {
      if (saved.has(path)) {
        return takePending();
      }
      if (!isActive) {
        // 업로드가 끝나기 전에 편집이 끝났습니다. 방금 올라온 파일도 쓸 곳이 없습니다.
        return [...takePending(path), path];
      }
      const discarded = takePending(path);
      pending.add(path);
      return discarded;
    },

    detach() {
      return takePending();
    },

    commit(committedPath) {
      if (committedPath) {
        saved.add(committedPath);
        pending.delete(committedPath);
      }
      return takePending();
    },

    cancel() {
      isActive = false;
      return takePending();
    },

    resume() {
      isActive = true;
    },
  };
}
