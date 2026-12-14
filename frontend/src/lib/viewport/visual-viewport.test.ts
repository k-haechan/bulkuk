import { describe, expect, it } from "vitest";
import {
  syncVisualViewportVars,
  VISUAL_VIEWPORT_HEIGHT_VAR,
  VISUAL_VIEWPORT_OFFSET_TOP_VAR,
  type VisualViewportLike,
} from "./visual-viewport";

function makeTarget() {
  const props = new Map<string, string>();
  return {
    props,
    style: {
      setProperty: (name: string, value: string) => {
        props.set(name, value);
      },
      removeProperty: (name: string) => {
        props.delete(name);
      },
    },
  };
}

function makeViewport(height: number, offsetTop: number) {
  const listeners = new Map<string, Set<() => void>>();
  const viewport: VisualViewportLike & {
    emit(type: "resize" | "scroll"): void;
    listenerCount(): number;
  } = {
    height,
    offsetTop,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
    listenerCount() {
      let count = 0;
      for (const set of listeners.values()) count += set.size;
      return count;
    },
  };
  return viewport;
}

describe("syncVisualViewportVars (Issue #92 D-03)", () => {
  it("writes the visible height and top offset right away", () => {
    const target = makeTarget();
    syncVisualViewportVars(makeViewport(812.4, 0), target);

    expect(target.props.get(VISUAL_VIEWPORT_HEIGHT_VAR)).toBe("812px");
    expect(target.props.get(VISUAL_VIEWPORT_OFFSET_TOP_VAR)).toBe("0px");
  });

  it("follows the keyboard: a smaller, panned viewport updates both variables", () => {
    const target = makeTarget();
    const viewport = makeViewport(812, 0);
    syncVisualViewportVars(viewport, target);

    viewport.height = 476;
    viewport.emit("resize");
    viewport.offsetTop = 120;
    viewport.emit("scroll");

    expect(target.props.get(VISUAL_VIEWPORT_HEIGHT_VAR)).toBe("476px");
    expect(target.props.get(VISUAL_VIEWPORT_OFFSET_TOP_VAR)).toBe("120px");
  });

  it("never writes a negative top offset (iOS rubber-band scroll)", () => {
    const target = makeTarget();
    syncVisualViewportVars(makeViewport(700, -18), target);

    expect(target.props.get(VISUAL_VIEWPORT_OFFSET_TOP_VAR)).toBe("0px");
  });

  it("removes its listeners and variables on cleanup", () => {
    const target = makeTarget();
    const viewport = makeViewport(700, 0);
    const cleanup = syncVisualViewportVars(viewport, target);

    cleanup();

    expect(viewport.listenerCount()).toBe(0);
    expect(target.props.size).toBe(0);
  });

  it("does nothing where the browser has no visual viewport", () => {
    const target = makeTarget();
    const cleanup = syncVisualViewportVars(undefined, target);

    cleanup();

    expect(target.props.size).toBe(0);
  });
});
