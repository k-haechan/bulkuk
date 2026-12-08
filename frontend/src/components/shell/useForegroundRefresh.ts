"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { shouldRefreshOnForeground } from "@/lib/navigation/foreground-refresh";
import { getOnlineSnapshot } from "@/lib/network/online-status";

/**
 * 앱이 백그라운드에서 돌아오거나 네트워크가 복구되면 현재 화면의 서버 데이터를
 * 다시 받아 옵니다. `router.refresh()`는 클라이언트 state를 유지하므로 입력 중인
 * 폼·위저드는 그대로 남습니다.
 */
export function useForegroundRefresh(): void {
  const router = useRouter();

  useEffect(() => {
    let lastRefreshAt = Date.now();

    function refreshIfStale() {
      const now = Date.now();
      const shouldRefresh = shouldRefreshOnForeground({
        now,
        lastRefreshAt,
        isVisible: document.visibilityState === "visible",
        isOnline: getOnlineSnapshot(),
      });
      if (!shouldRefresh) return;

      lastRefreshAt = now;
      router.refresh();
    }

    function handlePageShow(event: PageTransitionEvent) {
      // bfcache에서 복원된 화면만 대상입니다. 일반 로드는 이미 최신입니다.
      if (event.persisted) refreshIfStale();
    }

    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("online", refreshIfStale);

    return () => {
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("online", refreshIfStale);
    };
  }, [router]);
}
