"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface SessionRetryCardProps {
  title: string;
  message: string;
  onRetry?: () => void;
  fullScreen?: boolean;
}

export function SessionRetryCard({
  title,
  message,
  onRetry,
  fullScreen = false,
}: SessionRetryCardProps) {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();

  function handleRetry() {
    if (onRetry) {
      onRetry();
      return;
    }
    startTransition(() => {
      router.refresh();
    });
  }

  const card = (
    <section className="mx-auto w-full max-w-md rounded-[16px] border border-[#6b433b] bg-bg-surface p-6 text-ink-primary">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#46332f] text-status-rose">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-extrabold text-ink-primary">{title}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
            {message}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={handleRetry}
          disabled={isRefreshing}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
          />
          {isRefreshing ? "다시 확인 중…" : "다시 시도"}
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-[#454a40] bg-[#2a2e27] px-4 text-sm font-semibold text-ink-primary transition-colors hover:bg-[#34392f]"
        >
          새로고침
        </button>
      </div>
    </section>
  );

  if (!fullScreen) {
    return card;
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg-base px-4 py-10">
      {card}
    </div>
  );
}
