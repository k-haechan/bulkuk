/**
 * 하단 시트가 화면 키보드에 가려지지 않도록, 실제로 보이는 영역(visual viewport)의 높이와 위치를
 * CSS 변수로 내보낸다. (#92 D-03)
 *
 * iOS Safari는 키보드가 올라와도 레이아웃 높이를 줄이지 않아 `fixed` 시트의 아래쪽이 키보드에 덮인다.
 * `.sheet-overlay`가 이 변수를 읽어 보이는 영역에만 시트를 배치한다. 변수가 없으면 `100dvh`로 동작한다.
 */

export const VISUAL_VIEWPORT_HEIGHT_VAR = "--vv-height";
export const VISUAL_VIEWPORT_OFFSET_TOP_VAR = "--vv-offset-top";

export interface VisualViewportLike {
  height: number;
  offsetTop: number;
  addEventListener(type: "resize" | "scroll", listener: () => void): void;
  removeEventListener(type: "resize" | "scroll", listener: () => void): void;
}

interface StyleTarget {
  style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): void;
  };
}

/** Starts mirroring the visual viewport into CSS variables. Returns a cleanup function. */
export function syncVisualViewportVars(
  viewport: VisualViewportLike | null | undefined,
  target: StyleTarget,
  onResize?: () => void,
): () => void {
  if (!viewport) {
    return () => {};
  }

  const apply = () => {
    target.style.setProperty(
      VISUAL_VIEWPORT_HEIGHT_VAR,
      `${Math.round(viewport.height)}px`,
    );
    target.style.setProperty(
      VISUAL_VIEWPORT_OFFSET_TOP_VAR,
      `${Math.max(0, Math.round(viewport.offsetTop))}px`,
    );
  };

  // 높이가 바뀐 뒤(키보드가 올라오거나 내려간 뒤)에만 부른다. 처음 값을 쓸 때는 부르지 않는다.
  const applyAndNotify = () => {
    apply();
    onResize?.();
  };

  apply();
  viewport.addEventListener("resize", applyAndNotify);
  viewport.addEventListener("scroll", apply);

  return () => {
    viewport.removeEventListener("resize", applyAndNotify);
    viewport.removeEventListener("scroll", apply);
    target.style.removeProperty(VISUAL_VIEWPORT_HEIGHT_VAR);
    target.style.removeProperty(VISUAL_VIEWPORT_OFFSET_TOP_VAR);
  };
}

interface FocusableLike {
  closest(selector: string): unknown;
  scrollIntoView(options: { block: "nearest" }): void;
}

/**
 * 시트 안에서 초점이 간 입력칸을 보이는 위치로 옮긴다. 키보드가 올라와 시트가 줄어들면 입력칸이
 * 스크롤 영역 밖에 남을 수 있다. 여유 공간은 `.sheet-scroll`의 `scroll-padding-bottom`이 정한다.
 */
export function revealFocusedSheetField(
  active: FocusableLike | null | undefined,
): void {
  if (!active || !active.closest(".sheet-scroll")) {
    return;
  }
  active.scrollIntoView({ block: "nearest" });
}
