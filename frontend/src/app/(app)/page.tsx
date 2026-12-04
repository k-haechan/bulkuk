import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, MapPin, ShieldCheck } from "lucide-react";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { requireActiveSession } from "@/lib/auth/session";
import { getNavigationTabs } from "@/lib/navigation/tabs";

export const metadata: Metadata = {
  title: "운영 홈",
};

export default async function HomePage() {
  const session = await requireActiveSession();
  const { profile, storeName } = session;
  const roleLabel = ROLE_LABELS[profile.role];
  const tabs = getNavigationTabs(profile.role).filter((t) => t.href !== "/");

  const primaryCta =
    profile.role === "OWNER"
      ? { href: "/admin", label: "직원 · 초대 코드 관리" }
      : profile.role === "MANAGER"
        ? { href: "/operations", label: "오픈·마감 보기" }
        : { href: "/shifts", label: "내 근무표 보기" };

  return (
    <div className="space-y-6">
      {/* Page Heading */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight text-ink-primary md:text-[34px]">
            운영 홈
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {profile.name}님 ({roleLabel}) · {storeName}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[#2e4033] px-2.5 py-1 text-xs font-semibold text-status-green">
          <span className="h-1.5 w-1.5 rounded-full bg-status-green" />
          계정 연결 완료
        </span>
      </div>

      {/* Storefront Hero Banner */}
      <section className="relative flex min-h-[196px] items-center overflow-hidden rounded-[15px] border border-[#464033] bg-[#332c1f] md:min-h-[218px]">
        <div className="absolute inset-y-0 left-[8%] right-0 md:left-[16%]">
          <Image
            src="/images/storefront.webp"
            alt="송리단길 벌컥 매장 외관"
            fill
            priority
            className="object-cover object-[54%_42%]"
          />
        </div>
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#26271d] via-[#28271cd8] to-[#12110c24]"
        />
        <div className="relative z-[1] p-5 md:p-7">
          <span className="inline-flex items-center gap-1.5 rounded-md bg-[#304635] px-2.5 py-1 text-xs font-semibold text-[#c4e5b9]">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {roleLabel} 모드 · {tabs.length + 1}탭 셸 활성
          </span>
          <h2 className="mt-2.5 text-[28px] font-extrabold leading-tight tracking-tight text-[#fff9e9] md:text-[38px]">
            송리단길 벌컥
          </h2>
          <p className="mt-1 flex items-center gap-1.5 text-[13px] text-[#d6d4c6] md:text-sm">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            송파구 백제고분로41길 36 101호
          </p>
          <Link
            href={primaryCta.href}
            className="mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-[9px] bg-[#ede8d7] px-3.5 py-2 text-[13px] font-bold text-[#302d22] transition-colors hover:bg-[#fff6d9]"
          >
            {primaryCta.label}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* Role-Scoped Quick Routes */}
      <section className="rounded-[15px] border border-border-line bg-bg-surface p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-ink-primary">바로가기 메뉴</h2>
          <span className="text-xs text-ink-muted">
            역할별 접근 가능 화면 ({roleLabel})
          </span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tabs.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              className="group flex items-center justify-between rounded-[12px] border border-border-line bg-[#1c1f1a] px-4 py-3.5 transition-colors hover:border-accent-amber/60 hover:bg-[#242821]"
            >
              <div>
                <p className="text-sm font-bold text-ink-primary group-hover:text-accent-amber">
                  {tab.label}
                </p>
                <p className="mt-0.5 text-xs text-ink-muted">{tab.href}</p>
              </div>
              <ArrowRight className="h-4 w-4 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent-amber" />
            </Link>
          ))}
        </div>

        <p className="mt-4 border-t border-border-line pt-4 text-xs leading-relaxed text-ink-muted">
          GPS 출퇴근 체크(Phase 3), 오픈·마감 체크리스트(Phase 4), 근무표·급여
          정산(Phase 5), 매장 허브·개발자 문의(Phase 6)는 다음 단계에서 순차
          연결됩니다.
        </p>
      </section>
    </div>
  );
}
