import { describe, expect, it } from "vitest";
import {
  buildSafeRedirectUrl,
  canAccessRouteForRole,
  resolveRouteRedirect,
  sanitizeNextPath,
} from "@/lib/auth/guards";
import {
  getNavigationTabs,
  getRouteTitle,
  isNavTabActive,
} from "@/lib/navigation/tabs";

describe("auth route guards (resolveRouteRedirect)", () => {
  it("redirects unauthenticated users to /auth with preserved next path except on /auth and /auth/callback", () => {
    const state = { status: "unauthenticated" } as const;
    expect(resolveRouteRedirect("/", state)).toBe("/auth");
    expect(resolveRouteRedirect("/admin", state)).toBe("/auth?next=%2Fadmin");
    expect(resolveRouteRedirect("/operations", state)).toBe(
      "/auth?next=%2Foperations",
    );
    expect(resolveRouteRedirect("/shifts", state, "?date=2026-12-03")).toBe(
      "/auth?next=%2Fshifts%3Fdate%3D2026-12-03",
    );
    expect(resolveRouteRedirect("/auth/inactive", state)).toBe("/auth");
    expect(resolveRouteRedirect("/auth", state)).toBeNull();
    expect(resolveRouteRedirect("/auth/callback", state)).toBeNull();
  });

  it("redirects authenticated unlinked users to /auth?step=invite with preserved next path", () => {
    const state = { status: "unlinked" } as const;
    expect(resolveRouteRedirect("/", state)).toBe("/auth?step=invite");
    expect(resolveRouteRedirect("/store", state)).toBe(
      "/auth?step=invite&next=%2Fstore",
    );
    expect(resolveRouteRedirect("/auth/inactive", state)).toBe(
      "/auth?step=invite",
    );
    expect(resolveRouteRedirect("/auth", state)).toBeNull();
    expect(resolveRouteRedirect("/auth/callback", state)).toBeNull();
  });

  it("locks resigned/inactive profiles strictly onto /auth/inactive", () => {
    const state = { status: "inactive" } as const;
    expect(resolveRouteRedirect("/", state)).toBe("/auth/inactive");
    expect(resolveRouteRedirect("/auth", state)).toBe("/auth/inactive");
    expect(resolveRouteRedirect("/payroll", state)).toBe("/auth/inactive");
    expect(resolveRouteRedirect("/store", state)).toBe("/auth/inactive");
    expect(resolveRouteRedirect("/auth/inactive", state)).toBeNull();
  });

  it("routes active profiles away from auth pages (respecting safe next) and enforces role guards", () => {
    const crew = { status: "active", role: "CREW" } as const;
    expect(resolveRouteRedirect("/auth", crew)).toBe("/");
    expect(resolveRouteRedirect("/auth", crew, "?next=%2Fshifts")).toBe(
      "/shifts",
    );
    expect(
      resolveRouteRedirect("/auth", crew, "?next=%2F%2Fevil.example"),
    ).toBe("/");
    expect(resolveRouteRedirect("/auth/inactive", crew)).toBe("/");
    expect(resolveRouteRedirect("/admin", crew)).toBe("/?notice=forbidden");
    expect(resolveRouteRedirect("/operations/close", crew)).toBe(
      "/?notice=forbidden",
    );
    expect(resolveRouteRedirect("/payroll", crew)).toBeNull();
    expect(resolveRouteRedirect("/shifts", crew)).toBeNull();
    expect(resolveRouteRedirect("/store", crew)).toBeNull();

    const manager = { status: "active", role: "MANAGER" } as const;
    expect(resolveRouteRedirect("/admin", manager)).toBe("/?notice=forbidden");
    expect(resolveRouteRedirect("/operations", manager)).toBeNull();
    expect(resolveRouteRedirect("/operations/close", manager)).toBeNull();
    expect(resolveRouteRedirect("/payroll", manager)).toBeNull();

    const owner = { status: "active", role: "OWNER" } as const;
    expect(resolveRouteRedirect("/payroll", owner)).toBe("/admin?tab=pay");
    expect(resolveRouteRedirect("/admin", owner)).toBeNull();
    expect(resolveRouteRedirect("/operations", owner)).toBeNull();
    expect(resolveRouteRedirect("/operations/close", owner)).toBeNull();
  });
});

describe("canAccessRouteForRole & sanitizeNextPath", () => {
  it("allows CREW onto /operations only when assigned as today's open shift", () => {
    expect(canAccessRouteForRole("/operations", "CREW")).toBe(false);
    expect(
      canAccessRouteForRole("/operations", "CREW", {
        isCrewOpenShiftToday: false,
      }),
    ).toBe(false);
    expect(
      canAccessRouteForRole("/operations", "CREW", {
        isCrewOpenShiftToday: true,
      }),
    ).toBe(true);
    expect(canAccessRouteForRole("/operations", "MANAGER")).toBe(true);
    expect(canAccessRouteForRole("/operations", "OWNER")).toBe(true);
  });

  it("blocks open redirects including backslash normalization and auth loops", () => {
    expect(sanitizeNextPath(null)).toBe("/");
    expect(sanitizeNextPath("")).toBe("/");
    expect(sanitizeNextPath("https://evil.example")).toBe("/");
    expect(sanitizeNextPath("//evil.example")).toBe("/");
    expect(sanitizeNextPath("/\\evil.example")).toBe("/");
    expect(sanitizeNextPath("/\\\\evil.example/path")).toBe("/");
    expect(sanitizeNextPath("/\tevil.example")).toBe("/");
    expect(sanitizeNextPath("/auth")).toBe("/");
    expect(sanitizeNextPath("/auth/inactive")).toBe("/");
    expect(sanitizeNextPath("/admin?tab=staff")).toBe("/admin?tab=staff");

    const reqUrl = "https://bulkuk-prod.example.workers.dev/auth/callback";
    expect(buildSafeRedirectUrl("/\\evil.example", reqUrl).toString()).toBe(
      "https://bulkuk-prod.example.workers.dev/",
    );
    expect(buildSafeRedirectUrl("//evil.example/a", reqUrl).toString()).toBe(
      "https://bulkuk-prod.example.workers.dev/",
    );
    expect(buildSafeRedirectUrl("/admin?tab=staff", reqUrl).toString()).toBe(
      "https://bulkuk-prod.example.workers.dev/admin?tab=staff",
    );
  });

  it("rejects paths that only become protocol-relative after URL normalization (#55)", () => {
    const origin = "https://bulkuk-prod.example.workers.dev";
    for (const next of [
      "/.//evil.example",
      "/..//evil.example",
      "/%2e//evil.example",
      "/%2E%2E//evil.example/path?x=1",
      "/a/..//evil.example",
    ]) {
      expect(sanitizeNextPath(next)).toBe("/");
      expect(sanitizeNextPath(next, origin)).toBe("/");
    }
    expect(sanitizeNextPath("/.//auth")).toBe("/");
    expect(sanitizeNextPath("/./payroll?month=2026-11")).toBe(
      "/payroll?month=2026-11",
    );
    expect(sanitizeNextPath("/store/../shifts")).toBe("/shifts");
  });
});

describe("role-based bottom navigation tabs (ADR-0007)", () => {
  it("returns 4 tabs for CREW without 오픈·마감 or 관리", () => {
    const tabs = getNavigationTabs("CREW");
    expect(tabs.map((t) => t.label)).toEqual(["홈", "매장", "근무표", "내 급여"]);
    expect(tabs.map((t) => t.href)).toEqual([
      "/",
      "/store/recipes",
      "/shifts",
      "/payroll",
    ]);
  });

  it("returns 5 tabs for MANAGER with single 오픈·마감 tab", () => {
    const tabs = getNavigationTabs("MANAGER");
    expect(tabs).toHaveLength(5);
    expect(tabs.map((t) => t.label)).toEqual([
      "홈",
      "오픈·마감",
      "매장",
      "근무표",
      "내 급여",
    ]);
  });

  it("returns 5 tabs for OWNER with single 오픈·마감 tab and 관리", () => {
    const tabs = getNavigationTabs("OWNER");
    expect(tabs).toHaveLength(5);
    expect(tabs.map((t) => t.label)).toEqual([
      "홈",
      "오픈·마감",
      "매장",
      "근무표",
      "관리",
    ]);
  });

  it("matches nested paths accurately in isNavTabActive and getRouteTitle", () => {
    expect(isNavTabActive("/", "/")).toBe(true);
    expect(isNavTabActive("/", "/store")).toBe(false);
    expect(isNavTabActive("/store", "/store/recipes")).toBe(true);
    expect(isNavTabActive("/operations", "/operations/close")).toBe(true);
    expect(getRouteTitle("/admin")).toBe("매장 관리");
    expect(getRouteTitle("/operations")).toBe("오픈·마감");
  });
});
