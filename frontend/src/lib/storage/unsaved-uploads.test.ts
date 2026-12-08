import { describe, expect, it } from "vitest";
import { createUnsavedUploadTracker } from "./unsaved-uploads";

const SAVED = "store-1/saved.jpg";
const A = "store-1/upload-a.jpg";
const B = "store-1/upload-b.jpg";
const C = "store-1/upload-c.jpg";

describe("createUnsavedUploadTracker — 지워도 되는 파일 (Issue #33 · M-9, #34)", () => {
  describe("새로 등록하는 편집", () => {
    it("사진을 고르고 저장하지 않은 채 닫으면 그 파일을 버린다", () => {
      const tracker = createUnsavedUploadTracker(null);

      expect(tracker.attach(A)).toEqual([]);
      expect(tracker.cancel()).toEqual([A]);
    });

    it("저장 전에 다른 사진을 다시 고르면 먼저 올린 파일을 버린다", () => {
      const tracker = createUnsavedUploadTracker(null);

      tracker.attach(A);
      expect(tracker.attach(B)).toEqual([A]);
      expect(tracker.attach(C)).toEqual([B]);
      expect(tracker.cancel()).toEqual([C]);
    });

    it("방금 고른 사진에서 '사진 제거'를 누르면 그 파일을 버린다", () => {
      const tracker = createUnsavedUploadTracker(null);

      tracker.attach(A);
      expect(tracker.detach()).toEqual([A]);
      expect(tracker.cancel()).toEqual([]);
    });

    it("저장에 성공한 사진은 닫을 때 버리지 않는다", () => {
      const tracker = createUnsavedUploadTracker(null);

      tracker.attach(A);
      expect(tracker.commit(A)).toEqual([]);
      expect(tracker.cancel()).toEqual([]);
    });

    it("아무 사진도 고르지 않았으면 버릴 것이 없다", () => {
      const tracker = createUnsavedUploadTracker(null);

      expect(tracker.detach()).toEqual([]);
      expect(tracker.cancel()).toEqual([]);
    });
  });

  describe("이미 사진이 저장된 레코드를 수정하는 편집", () => {
    it("저장된 사진은 '사진 제거'를 눌러도 저장 전에는 버리지 않는다", () => {
      const tracker = createUnsavedUploadTracker(SAVED);

      expect(tracker.detach()).toEqual([]);
      // 저장하지 않고 닫으면 기존 사진이 그대로 남아 있어야 한다.
      expect(tracker.cancel()).toEqual([]);
    });

    it("새 사진으로 바꿔도 저장된 사진은 버리지 않고, 닫으면 새 사진만 버린다", () => {
      const tracker = createUnsavedUploadTracker(SAVED);

      expect(tracker.attach(A)).toEqual([]);
      expect(tracker.cancel()).toEqual([A]);
    });

    it("새 사진을 두 번 바꾸면 중간 파일만 버린다", () => {
      const tracker = createUnsavedUploadTracker(SAVED);

      tracker.attach(A);
      expect(tracker.attach(B)).toEqual([A]);
      expect(tracker.detach()).toEqual([B]);
      expect(tracker.cancel()).toEqual([]);
    });

    it("새 사진으로 저장하면 아무것도 버리지 않는다 (이전 사진은 서버가 정리)", () => {
      const tracker = createUnsavedUploadTracker(SAVED);

      tracker.attach(A);
      expect(tracker.commit(A)).toEqual([]);
      expect(tracker.cancel()).toEqual([]);
    });

    it("저장된 경로가 다시 들어와도 버릴 목록에 넣지 않는다", () => {
      const tracker = createUnsavedUploadTracker(SAVED);

      tracker.attach(A);
      expect(tracker.attach(SAVED)).toEqual([A]);
      expect(tracker.detach()).toEqual([]);
      expect(tracker.cancel()).toEqual([]);
    });
  });

  describe("저장 뒤에도 화면이 남아 있는 폼(개발자 문의)", () => {
    it("제출한 스크린샷은 보호하고, 다음 문의에서 고른 파일만 버린다", () => {
      const tracker = createUnsavedUploadTracker(null);

      tracker.attach(A);
      expect(tracker.commit(A)).toEqual([]);

      tracker.attach(B);
      expect(tracker.detach()).toEqual([B]);

      tracker.attach(C);
      expect(tracker.cancel()).toEqual([C]);
    });

    it("사진 없이 저장하면 남아 있던 미저장 파일을 버린다", () => {
      const tracker = createUnsavedUploadTracker(null);

      tracker.attach(A);
      expect(tracker.commit(null)).toEqual([A]);
    });
  });

  describe("업로드가 끝나기 전에 편집이 끝난 경우", () => {
    it("닫힌 뒤에 도착한 업로드는 곧바로 버린다", () => {
      const tracker = createUnsavedUploadTracker(SAVED);

      expect(tracker.cancel()).toEqual([]);
      expect(tracker.attach(A)).toEqual([A]);
      expect(tracker.attach(B)).toEqual([B]);
    });

    it("닫힌 뒤에 저장된 경로가 도착해도 버리지 않는다", () => {
      const tracker = createUnsavedUploadTracker(SAVED);

      tracker.cancel();
      expect(tracker.attach(SAVED)).toEqual([]);
    });

    it("재마운트(resume)되면 다시 정상적으로 추적한다", () => {
      const tracker = createUnsavedUploadTracker(null);

      // React StrictMode: 마운트 → 정리 → 다시 마운트
      expect(tracker.cancel()).toEqual([]);
      tracker.resume();

      expect(tracker.attach(A)).toEqual([]);
      expect(tracker.cancel()).toEqual([A]);
    });
  });

  it("같은 경로를 두 번 버리라고 하지 않는다", () => {
    const tracker = createUnsavedUploadTracker(null);

    tracker.attach(A);
    expect(tracker.detach()).toEqual([A]);
    expect(tracker.detach()).toEqual([]);
    expect(tracker.cancel()).toEqual([]);
  });
});
