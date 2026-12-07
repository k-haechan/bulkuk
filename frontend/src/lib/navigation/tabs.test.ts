import { describe, expect, it } from "vitest";
import { getNavigationTabs, isNavTabActive } from "./tabs";

describe("navigation tabs", () => {
  it("links the 매장 tab directly to /store/recipes to avoid a double RSC hop", () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      const tabs = getNavigationTabs(role);
      const storeTab = tabs.find((t) => t.icon === "store");
      expect(storeTab?.href).toBe("/store/recipes");
    }
  });

  it("keeps the 매장 tab active across all /store/* sub-routes", () => {
    expect(isNavTabActive("/store/recipes", "/store")).toBe(true);
    expect(isNavTabActive("/store/recipes", "/store/recipes")).toBe(true);
    expect(isNavTabActive("/store/recipes", "/store/recipes/123")).toBe(true);
    expect(isNavTabActive("/store/recipes", "/store/manuals")).toBe(true);
    expect(isNavTabActive("/store/recipes", "/store/supplies")).toBe(true);
    expect(isNavTabActive("/store/recipes", "/shifts")).toBe(false);
  });
});
