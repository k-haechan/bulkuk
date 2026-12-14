"use client";

import { useEffect } from "react";
import {
  revealFocusedSheetField,
  syncVisualViewportVars,
} from "@/lib/viewport/visual-viewport";

/**
 * 보이는 영역의 높이·위치를 `<html>`의 CSS 변수로 내보낸다. 하단 시트(`.sheet-overlay`)가 읽는다.
 * 키보드로 높이가 바뀌면 시트 안에서 초점이 간 입력칸을 보이는 위치로 옮긴다.
 */
export function VisualViewportSync(): null {
  useEffect(
    () =>
      syncVisualViewportVars(
        window.visualViewport,
        document.documentElement,
        () => {
          // 새 높이가 레이아웃에 반영된 다음 프레임에 옮긴다.
          requestAnimationFrame(() =>
            revealFocusedSheetField(document.activeElement),
          );
        },
      ),
    [],
  );
  return null;
}
