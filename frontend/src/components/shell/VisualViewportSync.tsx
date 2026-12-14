"use client";

import { useEffect } from "react";
import { syncVisualViewportVars } from "@/lib/viewport/visual-viewport";

/** 보이는 영역의 높이·위치를 `<html>`의 CSS 변수로 내보낸다. 하단 시트(`.sheet-overlay`)가 읽는다. */
export function VisualViewportSync(): null {
  useEffect(
    () =>
      syncVisualViewportVars(window.visualViewport, document.documentElement),
    [],
  );
  return null;
}
