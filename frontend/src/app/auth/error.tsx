"use client";

import { SessionRetryCard } from "@/components/shell/SessionRetryCard";

interface AuthErrorBoundaryProps {
  error: Error & { digest?: string };
  retry: () => void;
}

export default function AuthErrorBoundary({
  error,
  retry,
}: AuthErrorBoundaryProps) {
  return (
    <SessionRetryCard
      title="계정 상태를 확인하지 못했습니다"
      message={
        error.message ||
        "일시적인 서버 또는 네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
      }
      onRetry={retry}
    />
  );
}
