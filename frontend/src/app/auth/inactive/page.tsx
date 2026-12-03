import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { LogOut, ShieldAlert } from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { getAuthSessionState } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "접근 제한 안내",
};

export default async function AuthInactivePage() {
  const session = await getAuthSessionState();

  if (session.status === "unauthenticated") {
    redirect("/auth");
  }

  if (session.status === "error") {
    throw new Error(session.message);
  }

  if (session.status === "unlinked") {
    redirect("/auth?step=invite");
  }

  if (session.status === "active") {
    redirect("/");
  }

  return (
    <div className="overflow-hidden rounded-[16px] border border-border-line bg-bg-surface md:grid md:min-h-[496px] md:grid-cols-[280px_1fr]">
      {/* Desktop Left Visual */}
      <div className="relative hidden overflow-hidden bg-[#161815] md:block">
        <Image
          src="/images/pour.webp"
          alt="벌컥 생맥주 푸어링"
          fill
          priority
          className="object-cover object-[center_44%]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#151715]/15 to-[#151715]/55" />
      </div>

      {/* Right Content */}
      <section className="flex flex-col justify-center p-5 md:p-9">
        {/* Mobile Compact Header */}
        <div className="mb-5 grid grid-cols-[112px_1fr] items-center gap-4 md:hidden">
          <div className="relative h-[194px] w-[112px] overflow-hidden rounded-xl border border-border-line bg-[#161815]">
            <Image
              src="/images/pour.webp"
              alt="벌컥 생맥주 푸어링"
              fill
              priority
              className="object-cover object-[center_44%]"
            />
          </div>
          <div>
            <Image
              src="/brand/bulkuk-logo-stacked-duotone.svg"
              alt="BULKUK 벌컥"
              width={120}
              height={48}
              priority
              className="mb-3 h-12 w-auto"
            />
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#46332f] px-2 py-1 text-xs font-semibold text-status-rose">
              <ShieldAlert className="h-3.5 w-3.5" />
              접근 제한
            </span>
            <h1 className="mt-2 text-[21px] font-extrabold leading-tight tracking-tight text-ink-primary">
              비활성화된
              <br />
              계정입니다
            </h1>
          </div>
        </div>

        {/* Desktop Header */}
        <div className="hidden md:block">
          <Image
            src="/brand/bulkuk-logo-stacked-duotone.svg"
            alt="BULKUK 벌컥"
            width={156}
            height={64}
            priority
            className="mb-5 h-16 w-auto"
          />
          <span className="inline-flex items-center gap-1.5 rounded-md bg-[#46332f] px-2.5 py-1 text-xs font-semibold text-status-rose">
            <ShieldAlert className="h-3.5 w-3.5" />
            접근 제한 · 퇴사 처리
          </span>
          <h1 className="mt-3 text-[26px] font-extrabold leading-tight tracking-tight text-ink-primary">
            비활성화된 계정입니다
          </h1>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-ink-muted">
          퇴사 처리된 직원 계정({session.profile.name})은 보안 정책에 따라 과거
          급여 명세와 매장 가이드·운영 데이터를 포함한 모든 매장 정보에 접근할
          수 없습니다.
        </p>

        <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
          재입사 또는 오류라고 생각되시면 벌컥 사장님께 계정 복구를 요청해
          주세요.
        </p>

        <form action={signOutAction} className="mt-6">
          <button
            type="submit"
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#454a40] bg-[#2a2e27] px-4 text-sm font-semibold text-ink-primary transition-colors hover:bg-[#34392f]"
          >
            <LogOut className="h-4 w-4" />
            로그아웃
          </button>
        </form>
      </section>
    </div>
  );
}
