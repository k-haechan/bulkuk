"use client";

import { SessionRetryCard } from "@/components/shell/SessionRetryCard";

interface RootErrorBoundaryProps {
  error: Error & { digest?: string };
  retry: () => void;
}

export default function RootErrorBoundary({
  error,
  retry,
}: RootErrorBoundaryProps) {
  return (
    <SessionRetryCard
      title="일시적인 연결 오류가 발생했습니다"
      message={
        error.message ||
        "계정 또는 매장 정보를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요."
      }
      onRetry={retry}
      fullScreen
    />
  );
}
