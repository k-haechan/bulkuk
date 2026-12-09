"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, LogOut } from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { clearAllAdjustmentDrafts } from "@/lib/admin/payroll-adjustment-draft";
import { runAction } from "@/lib/actions/run-action";

export function SignOutButton() {
  const router = useRouter();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSignOut() {
    if (isPending) return;
    setErrorMessage(null);

    startTransition(async () => {
      const res = await runAction(() => signOutAction());
      if (!res.ok) {
        setErrorMessage(res.message);
        return;
      }
      // 공용 기기에서 다음 사람이 같은 탭의 급여 조정 초안(금액·사유)을 읽지 못하게 지운다.
      clearAllAdjustmentDrafts();
      router.replace("/auth");
      router.refresh();
    });
  }

  return (
    <div className="mt-6 space-y-3">
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] px-3.5 py-2.5 text-xs leading-relaxed text-[#f0b49f]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}
      <button
        type="button"
        onClick={handleSignOut}
        disabled={isPending}
        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#454a40] bg-[#2a2e27] px-4 text-sm font-semibold text-ink-primary transition-colors hover:bg-[#34392f] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <LogOut className="h-4 w-4" />
        {isPending ? "로그아웃 중…" : "로그아웃"}
      </button>
    </div>
  );
}
