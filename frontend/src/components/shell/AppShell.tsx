"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, useTransition } from "react";
import {
  BookOpen,
  CalendarDays,
  HelpCircle,
  LayoutGrid,
  LogOut,
  SlidersHorizontal,
  Store,
  Wallet,
} from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { clearAllAdjustmentDrafts } from "@/lib/admin/payroll-adjustment-draft";
import { runAction } from "@/lib/actions/run-action";
import { OfflineBanner } from "@/components/shell/OfflineBanner";
import { useForegroundRefresh } from "@/components/shell/useForegroundRefresh";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { formatAvatarInitials } from "@/lib/format/avatar";
import {
  getNavigationTabs,
  getRouteTitle,
  isNavTabActive,
  type NavIconKey,
} from "@/lib/navigation/tabs";
import type { ProfileIdentity } from "@/types/auth";

interface AppShellProps {
  profile: ProfileIdentity;
  storeName: string;
  children: React.ReactNode;
}

function NavIcon({ name, className }: { name: NavIconKey; className?: string }) {
  switch (name) {
    case "home":
      return <LayoutGrid className={className} aria-hidden="true" />;
    case "operations":
      return <Store className={className} aria-hidden="true" />;
    case "store":
      return <BookOpen className={className} aria-hidden="true" />;
    case "shifts":
      return <CalendarDays className={className} aria-hidden="true" />;
    case "payroll":
      return <Wallet className={className} aria-hidden="true" />;
    case "admin":
      return <SlidersHorizontal className={className} aria-hidden="true" />;
  }
}

function ForbiddenNoticeToast() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  const isForbidden = searchParams.get("notice") === "forbidden";

  useEffect(() => {
    if (!isForbidden) return;

    const timer = window.setTimeout(() => {
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("notice");
      const qs = nextParams.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 3200);

    return () => window.clearTimeout(timer);
  }, [isForbidden, pathname, router, searchParams]);

  if (!isForbidden) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-1/2 z-40 w-max max-w-[90vw] -translate-x-1/2 rounded-[10px] bg-[#f1e8d1] px-4 py-2.5 text-sm font-bold text-[#28251e] shadow-xl md:bottom-6"
    >
      접근 권한이 없습니다.
    </div>
  );
}

export function AppShell({ profile, storeName, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [isSigningOut, startSignOut] = useTransition();
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const errorTimerRef = useRef<number | null>(null);
  const [pendingNav, setPendingNav] = useState<{
    fromPathname: string;
    targetHref: string;
  } | null>(null);
  const navTimerRef = useRef<number | null>(null);

  useForegroundRefresh();

  useEffect(() => {
    return () => {
      if (errorTimerRef.current !== null) {
        window.clearTimeout(errorTimerRef.current);
      }
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
      }
    };
  }, []);

  const isNavigating =
    pendingNav !== null && pendingNav.fromPathname === pathname;
  const effectivePathname = isNavigating ? pendingNav.targetHref : pathname;

  function handleNavClick(targetHref: string) {
    if (targetHref === pathname) return;
    setPendingNav({ fromPathname: pathname, targetHref });
    if (navTimerRef.current !== null) {
      window.clearTimeout(navTimerRef.current);
    }
    navTimerRef.current = window.setTimeout(() => {
      setPendingNav(null);
    }, 8000);
  }

  const navTabs = getNavigationTabs(profile.role);
  const routeTitle = getRouteTitle(effectivePathname);
  const roleLabel = ROLE_LABELS[profile.role];
  const avatarText = formatAvatarInitials(profile.name);
  const isSupportActive =
    effectivePathname === "/support" ||
    effectivePathname.startsWith("/support/");

  function handleSignOut() {
    if (isSigningOut) return;
    setSignOutError(null);
    startSignOut(async () => {
      const res = await runAction(() => signOutAction());
      if (!res.ok) {
        setSignOutError(res.message);
        if (errorTimerRef.current !== null) {
          window.clearTimeout(errorTimerRef.current);
        }
        errorTimerRef.current = window.setTimeout(() => {
          setSignOutError(null);
        }, 4000);
        return;
      }
      // 공용 기기에서 다음 사람이 같은 탭의 급여 조정 초안(금액·사유)을 읽지 못하게 지운다.
      clearAllAdjustmentDrafts();
      router.replace("/auth");
      router.refresh();
    });
  }

  return (
    <div className="min-h-dvh bg-bg-base text-ink-primary">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[222px] flex-col border-r border-[#30332d] bg-bg-sidebar px-3.5 pb-5 pt-7 md:flex">
        <Link
          href="/"
          onClick={() => handleNavClick("/")}
          className="flex flex-col items-start gap-1.5 px-1.5"
          aria-label="벌컥 홈"
        >
          <Image
            src="/brand/bulkuk-wordmark-en-white.svg"
            alt="BULKUK"
            width={116}
            height={26}
            priority
            className="h-[24px] w-auto"
          />
          <span className="flex items-center gap-1.5 text-xs text-[#a9ad9e]">
            <Image
              src="/brand/bulkuk-wordmark-ko-amber.svg"
              alt="벌컥"
              width={34}
              height={14}
              className="h-[14px] w-auto"
            />
            <span>송리단길 매장 운영</span>
          </span>
        </Link>

        <div className="mx-1 my-5 h-px bg-border-line" />

        <nav aria-label="주 메뉴" className="grid gap-1">
          {navTabs.map((item) => {
            const active = isNavTabActive(item.href, effectivePathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => handleNavClick(item.href)}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[46px] items-center gap-3 rounded-[9px] px-3.5 text-[15px] font-semibold transition-colors ${
                  active
                    ? "bg-[#393426] text-[#ffd283]"
                    : "text-[#adb1a6] hover:bg-[#2b2e27] hover:text-ink-primary"
                }`}
              >
                <NavIcon name={item.icon} className="h-[18px] w-[18px] shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto border-t border-border-line pt-4">
          <div className="flex items-center gap-2.5 px-1">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#514431] text-xs font-bold text-[#e8cea0]">
              {avatarText}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink-primary">
                {profile.name}
              </p>
              <p className="text-xs text-ink-muted">{roleLabel}</p>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={isSigningOut}
              title="로그아웃"
              aria-label="로그아웃"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-[#2b2e27] hover:text-accent-amber disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex min-h-dvh flex-col md:pl-[222px]">
        {/* Top Header — safe-area-inset-top covers home-screen icons added while black-translucent was set */}
        <header className="sticky top-0 z-10 border-b border-[#2e312c] bg-[#181a17] pt-[env(safe-area-inset-top)]">
          <div className="flex h-[58px] items-center justify-between px-4 md:h-[66px] md:px-9">
            {/* Mobile Brand */}
            <Link
              href="/"
              onClick={() => handleNavClick("/")}
              className="flex items-center gap-2 md:hidden"
              aria-label="벌컥 홈"
            >
            <Image
              src="/brand/bulkuk-wordmark-ko-amber.svg"
              alt="벌컥"
              width={56}
              height={22}
              priority
              className="h-[22px] w-auto"
            />
            <Image
              src="/brand/bulkuk-wordmark-en-white.svg"
              alt="BULKUK"
              width={74}
              height={15}
              priority
              className="h-[15px] w-auto opacity-90"
            />
          </Link>

          {/* Desktop Breadcrumb */}
          <div className="hidden items-center gap-2 text-[13px] text-[#a3a89c] md:flex">
            <Store className="h-4 w-4" aria-hidden="true" />
            <span>{storeName}</span>
            <span className="text-[#686d64]">/</span>
            <strong className="font-semibold text-[#d6d9cc]">{routeTitle}</strong>
          </div>

          {/* Right Utility Controls */}
          <div className="flex items-center gap-1.5 md:gap-2.5">
            <Link
              href="/support"
              onClick={() => handleNavClick("/support")}
              aria-label="개발자 문의"
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-[9px] px-2.5 text-[13px] font-semibold transition-colors ${
                isSupportActive
                  ? "bg-[#393426] text-[#ffd283]"
                  : "text-[#c8cbbf] hover:bg-[#33362e] hover:text-ink-primary"
              }`}
            >
              <HelpCircle className="h-[18px] w-[18px]" aria-hidden="true" />
              <span className="hidden sm:inline">문의</span>
            </Link>

            <span className="h-5 w-px bg-border-line" aria-hidden="true" />

            <div className="flex items-center gap-2 px-1">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#514431] text-[11px] font-bold text-[#e8cea0]">
                {avatarText}
              </span>
              <span className="hidden text-sm font-semibold text-ink-primary sm:inline">
                {profile.name}{" "}
                <small className="ml-0.5 font-normal text-[#b2b5a9]">
                  {roleLabel}
                </small>
              </span>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={isSigningOut}
              aria-label="로그아웃"
              className="inline-flex h-9 items-center justify-center gap-1 rounded-[9px] px-2 text-xs font-semibold text-ink-muted transition-colors hover:bg-[#33362e] hover:text-ink-primary disabled:opacity-50 md:hidden"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
          </div>
          <OfflineBanner />
          {isNavigating && (
            <div
              role="progressbar"
              aria-label="페이지 이동 중"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#2e312c]"
            >
              <div className="bulkuk-nav-progress-bar h-full w-1/2 rounded-full bg-accent-amber" />
            </div>
          )}
        </header>

        {/* Page Body */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-[calc(88px+env(safe-area-inset-bottom))] pt-5 md:px-9 md:py-7">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="하단 메뉴"
        className="fixed inset-x-0 bottom-0 z-20 flex items-stretch justify-around border-t border-[#3a3e34] bg-[#20231ff5] px-1 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
      >
        {navTabs.map((item) => {
          const active = isNavTabActive(item.href, effectivePathname);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => handleNavClick(item.href)}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap px-0.5 text-[11px] font-semibold transition-colors ${
                active ? "text-accent-amber" : "text-[#adb1a6]"
              }`}
            >
              <NavIcon name={item.icon} className="h-[19px] w-[19px] shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <Suspense fallback={null}>
        <ForbiddenNoticeToast />
      </Suspense>

      {signOutError && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-1/2 z-40 w-max max-w-[90vw] -translate-x-1/2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] px-4 py-2.5 text-sm font-semibold text-[#f0b49f] shadow-xl md:bottom-6"
        >
          {signOutError}
        </div>
      )}
    </div>
  );
}
