"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, Check, KeyRound, LogIn, LogOut, RotateCcw } from "lucide-react";
import {
  previewInviteCode,
  redeemInviteCode,
  signOutAction,
} from "@/app/actions/auth";
import { clearAllAdjustmentDrafts } from "@/lib/admin/payroll-adjustment-draft";
import { runAction, type ActionTransportFailure } from "@/lib/actions/run-action";
import {
  AUTH_NEXT_COOKIE_NAME,
  ROLE_LABELS,
  sanitizeNextPath,
} from "@/lib/auth/guards";
import {
  isValidInviteCodeFormat,
  normalizeInviteCode,
  type InviteErrorCode,
  type InvitePreview,
} from "@/lib/auth/invite";
import { formatAvatarInitials } from "@/lib/format/avatar";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface AuthOnboardingClientProps {
  isAuthenticated: boolean;
  initialErrorMessage?: string | null;
  nextPath?: string;
}

function writeAuthNextCookie(path: string): void {
  const secureAttr = window.location.protocol === "https:" ? "; Secure" : "";
  if (path === "/") {
    document.cookie = `${AUTH_NEXT_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${secureAttr}`;
    return;
  }
  document.cookie = `${AUTH_NEXT_COOKIE_NAME}=${encodeURIComponent(path)}; Path=/; Max-Age=600; SameSite=Lax${secureAttr}`;
}

export function AuthOnboardingClient({
  isAuthenticated,
  initialErrorMessage = null,
  nextPath = "/",
}: AuthOnboardingClientProps) {
  const router = useRouter();
  const safeNextPath = sanitizeNextPath(nextPath);
  const [oauthPending, setOauthPending] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(
    initialErrorMessage,
  );

  const [codeInput, setCodeInput] = useState("");
  const [inviteError, setInviteError] = useState<{
    code: InviteErrorCode | ActionTransportFailure["code"];
    message: string;
  } | null>(null);
  const [preview, setPreview] = useState<InvitePreview | null>(null);

  const [isLookingUp, startLookup] = useTransition();
  const [isRedeeming, startRedeem] = useTransition();
  const [isSigningOut, startSignOut] = useTransition();

  async function handleKakaoLogin() {
    if (oauthPending) return;
    setOauthPending(true);
    setOauthError(null);

    try {
      // Supabase Redirect URLs Allowlist 정확 일치(/auth/callback)를 유지하기 위해
      // 복귀 경로(next)는 단기 SameSite=Lax 쿠키로 전달한다.
      writeAuthNextCookie(safeNextPath);

      const supabase = createSupabaseBrowserClient();
      const redirectTo = `${window.location.origin}/auth/callback`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "kakao",
        options: {
          redirectTo,
        },
      });

      if (error) {
        setOauthError("카카오 로그인을 완료하지 못했습니다. 다시 시도해 주세요.");
        setOauthPending(false);
      }
    } catch {
      setOauthError("카카오 로그인 연결 중 오류가 발생했습니다. 다시 시도해 주세요.");
      setOauthPending(false);
    }
  }

  function handleCodeChange(value: string) {
    const cleaned = value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6);
    setCodeInput(cleaned);
    if (inviteError) {
      setInviteError(null);
    }
  }

  function handleLookupSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isLookingUp || isRedeeming) return;

    const normalized = normalizeInviteCode(codeInput);
    if (!isValidInviteCodeFormat(normalized)) {
      setInviteError({
        code: "INVALID_FORMAT",
        message: "6자리 대문자 영숫자 초대 코드를 입력해 주세요.",
      });
      return;
    }

    setInviteError(null);
    startLookup(async () => {
      const res = await runAction(() => previewInviteCode(normalized));
      if (!res.ok) {
        setPreview(null);
        setInviteError({ code: res.code, message: res.message });
        return;
      }
      setPreview(res.preview);
    });
  }

  function handleConfirmRedeem() {
    if (!preview || isRedeeming) return;
    setInviteError(null);

    startRedeem(async () => {
      const res = await runAction(() => redeemInviteCode(preview.code));
      if (!res.ok) {
        setInviteError({ code: res.code, message: res.message });
        if (
          res.code === "INVALID_OR_EXPIRED" ||
          res.code === "PROFILE_ALREADY_LINKED" ||
          res.code === "INACTIVE_PROFILE"
        ) {
          setPreview(null);
        }
        return;
      }
      writeAuthNextCookie("/");
      router.push(safeNextPath);
      router.refresh();
    });
  }

  function handleSignOut() {
    if (isSigningOut) return;
    setOauthError(null);
    startSignOut(async () => {
      const res = await runAction(() => signOutAction());
      if (!res.ok) {
        setOauthError(res.message);
        return;
      }
      // 공용 기기에서 다음 사람이 같은 탭의 급여 조정 초안(금액·사유)을 읽지 못하게 지운다.
      clearAllAdjustmentDrafts();
      router.replace("/auth");
      router.refresh();
    });
  }

  return (
    <div className="overflow-hidden rounded-[16px] border border-border-line bg-bg-surface md:grid md:min-h-[500px] md:grid-cols-[280px_1fr]">
      {/* Desktop Left Visual */}
      <div className="relative hidden overflow-hidden bg-[#161815] md:block">
        <Image
          src="/images/pour.webp"
          alt="벌컥 생맥주 푸어링"
          fill
          priority
          className="object-cover object-[center_44%]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#151715]/10 to-[#151715]/45" />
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
            <div className="absolute inset-0 bg-gradient-to-b from-[#151715]/5 to-[#151715]/35" />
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
            <h1 className="text-[21px] font-extrabold leading-tight tracking-tight text-ink-primary">
              송리단길 벌컥
              <br />
              {isAuthenticated ? "초대 코드 연결" : "시작하기"}
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">
              {isAuthenticated
                ? "받은 6자리 대문자 영숫자 코드로 매장 계정을 연결해요."
                : "6자리 초대 코드로 1분 안에 매장 계정을 연결해요."}
            </p>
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
          <h1 className="text-[26px] font-extrabold leading-tight tracking-tight text-ink-primary">
            {isAuthenticated
              ? "6자리 초대 코드 연결"
              : "송리단길 벌컥 시작하기"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {isAuthenticated
              ? "사장님께 전달받은 6자리 초대 코드(또는 Day-0 사장님 선물 코드)를 입력해 본인 정보를 확인해 주세요."
              : "사장님께 받은 6자리 초대 코드로 1분 안에 매장 계정을 연결할 수 있어요."}
          </p>
        </div>

        {/* OAuth Error Banner */}
        {oauthError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-[#6b433b] bg-[#2e201d] px-3.5 py-3 text-[13px] leading-relaxed text-[#f0b49f]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{oauthError}</span>
          </div>
        )}

        {/* Step 1: Unauthenticated -> Kakao OAuth */}
        {!isAuthenticated && (
          <div className="mt-5">
            <button
              type="button"
              onClick={handleKakaoLogin}
              disabled={oauthPending}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-kakao px-4 py-3 text-[15px] font-bold text-[#251e0e] transition-colors hover:bg-[#ffea2e] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <LogIn className="h-[18px] w-[18px]" />
              {oauthPending ? "카카오 로그인 연결 중…" : "카카오로 3초 시작하기"}
            </button>
            <p className="mt-3 text-xs leading-relaxed text-ink-muted">
              최초 로그인 시 6자리 초대 코드 입력 단계로 자동 이동하며, 이미
              연결된 재직자는 바로 운영 홈으로 진입합니다.
            </p>
          </div>
        )}

        {/* Step 2: Authenticated & Unlinked -> 6-char Invite Code Lookup & Confirmation */}
        {isAuthenticated && (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between rounded-[10px] border border-border-line bg-[#1a1d19] px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs text-ink-muted">
                <span className="h-2 w-2 rounded-full bg-status-green" />
                <span>카카오 로그인 완료 · 프로필 연결 대기</span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={isSigningOut}
                className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted transition-colors hover:text-accent-amber disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                {isSigningOut ? "로그아웃 중…" : "로그아웃"}
              </button>
            </div>

            {inviteError && (
              <div
                role="alert"
                className="flex flex-col gap-2.5 rounded-[10px] border border-[#6b433b] bg-[#2e201d] px-3.5 py-3 text-[13px] leading-relaxed text-[#f0b49f]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{inviteError.message}</span>
                </div>
                {inviteError.code === "AUTH_USER_ALREADY_LINKED" && (
                  <Link
                    href={safeNextPath}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink"
                  >
                    운영 홈으로 이동
                  </Link>
                )}
              </div>
            )}

            {!preview ? (
              <form onSubmit={handleLookupSubmit} className="space-y-3.5">
                <label className="block">
                  <span className="text-sm font-semibold text-ink-primary">
                    6자리 초대 코드
                  </span>
                  <div className="relative mt-2">
                    <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    <input
                      name="code"
                      type="text"
                      value={codeInput}
                      onChange={(e) => handleCodeChange(e.target.value)}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      minLength={6}
                      maxLength={6}
                      required
                      placeholder="6자리 코드 입력"
                      aria-label="6자리 초대 코드"
                      className="min-h-[50px] w-full rounded-[10px] border border-[#4a4f45] bg-[#1a1d19] pl-10 pr-4 text-center font-mono text-xl font-bold tracking-[0.26em] text-accent-amber uppercase placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
                    />
                  </div>
                </label>

                <p className="text-xs leading-relaxed text-ink-muted">
                  영문 대문자와 숫자로 된 6자리 코드를 입력하면 매핑 대상 이름과
                  직급을 먼저 확인할 수 있습니다.
                </p>

                <button
                  type="submit"
                  disabled={isLookingUp || codeInput.length !== 6}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isLookingUp ? "초대 코드 확인 중…" : "초대 코드 확인"}
                </button>
              </form>
            ) : (
              <div className="space-y-4 rounded-[12px] border border-[#615232] bg-[#25241e] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-status-gold">
                    본인 정보가 맞나요?
                  </span>
                  <span className="rounded-md bg-[#33362f] px-2 py-0.5 font-mono text-xs font-bold tracking-[0.16em] text-accent-amber">
                    {preview.code}
                  </span>
                </div>

                <div className="flex items-center gap-3 rounded-[10px] border border-border-line bg-bg-surface p-3.5">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#514431] text-sm font-bold text-[#e8cea0]">
                    {formatAvatarInitials(preview.profileName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-base font-bold text-ink-primary">
                        {preview.profileName}
                      </strong>
                      <span className="inline-flex items-center rounded-md bg-[#473b25] px-2 py-0.5 text-xs font-semibold text-status-gold">
                        {ROLE_LABELS[preview.role]} ({preview.role})
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {preview.storeName} · 사전 등록된 프로필
                    </p>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-ink-muted">
                  확인 즉시 현재 카카오 계정이 위 프로필과 연결되며, 6자리 초대
                  코드는 1회 사용 처리됩니다.
                </p>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={handleConfirmRedeem}
                    disabled={isRedeeming}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" />
                    {isRedeeming
                      ? "계정 연결 중…"
                      : "내 정보 맞아요 · 시작하기"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setInviteError(null);
                    }}
                    disabled={isRedeeming}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-[10px] border border-[#454a40] bg-[#2a2e27] px-4 text-sm font-semibold text-ink-primary transition-colors hover:bg-[#34392f] disabled:opacity-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    다시 입력
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
