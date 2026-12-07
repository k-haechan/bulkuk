import type { UserRole } from "@/types/auth";

export type NavIconKey =
  | "home"
  | "operations"
  | "store"
  | "shifts"
  | "payroll"
  | "admin";

export interface NavTabItem {
  href: string;
  label: string;
  icon: NavIconKey;
}

/**
 * Role-based mobile bottom / desktop sidebar navigation tabs.
 * Strictly follows ADR-0007 (max 5 tabs) & M1 PRD Section 4.2:
 * - CREW (4 tabs): 홈 · 매장 · 근무표 · 내 급여
 * - MANAGER (5 tabs): 홈 · 오픈·마감 · 매장 · 근무표 · 내 급여
 * - OWNER (5 tabs): 홈 · 오픈·마감 · 매장 · 근무표 · 관리
 */
export function getNavigationTabs(role: UserRole): NavTabItem[] {
  const items: NavTabItem[] = [{ href: "/", label: "홈", icon: "home" }];

  if (role === "OWNER" || role === "MANAGER") {
    items.push({ href: "/operations", label: "오픈·마감", icon: "operations" });
  }

  items.push(
    { href: "/store/recipes", label: "매장", icon: "store" },
    { href: "/shifts", label: "근무표", icon: "shifts" },
  );

  if (role === "OWNER") {
    items.push({ href: "/admin", label: "관리", icon: "admin" });
  } else {
    items.push({ href: "/payroll", label: "내 급여", icon: "payroll" });
  }

  return items;
}

export function isNavTabActive(tabHref: string, pathname: string): boolean {
  if (tabHref === "/") {
    return pathname === "/";
  }
  if (tabHref === "/store/recipes") {
    return pathname === "/store" || pathname.startsWith("/store/");
  }
  return pathname === tabHref || pathname.startsWith(`${tabHref}/`);
}

export function getRouteTitle(pathname: string): string {
  if (pathname === "/") return "운영 홈";
  if (pathname.startsWith("/operations/close")) return "일일 마감";
  if (pathname.startsWith("/operations")) return "오픈·마감";
  if (pathname.startsWith("/store/recipes")) return "매장 · 레시피";
  if (pathname.startsWith("/store/manuals")) return "매장 · 매뉴얼";
  if (pathname.startsWith("/store/supplies")) return "매장 · 필요 물품";
  if (pathname.startsWith("/store")) return "매장";
  if (pathname.startsWith("/shifts")) return "근무표";
  if (pathname.startsWith("/payroll")) return "내 급여";
  if (pathname.startsWith("/admin")) return "매장 관리";
  if (pathname.startsWith("/support")) return "개발자 문의";
  return "운영 홈";
}
