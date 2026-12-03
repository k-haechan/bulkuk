"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function AppErrorBoundary({ error, reset }: ErrorBoundaryProps) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg-base px-4 py-10 text-ink-primary">
      <section className="w-full max-w-md rounded-[16px] border border-[#6b433b] bg-bg-surface p-6">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#46332f] text-status-rose">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-extrabold text-ink-primary">
              일시적인 연결 오류가 발생했습니다
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
              {error.message ||
                "계정 또는 매장 정보를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요."}
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover"
          >
            <RefreshCw className="h-4 w-4" />
            다시 시도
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
    </div>
  );
}
