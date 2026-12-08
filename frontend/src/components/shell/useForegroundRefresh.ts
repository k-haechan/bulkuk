"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { shouldRefreshOnForeground } from "@/lib/navigation/foreground-refresh";
import { getOnlineSnapshot } from "@/lib/network/online-status";
import { isAppReachable } from "@/lib/network/reachability";

/**
 * 앱이 백그라운드에서 돌아오거나 네트워크가 복구되면 현재 화면의 서버 데이터를
 * 다시 받아 옵니다. `router.refresh()`는 클라이언트 state를 유지하므로 입력 중인
 * 폼은 그대로 남습니다.
 *
 * 갱신 요청이 네트워크 오류로 실패하면 Next가 전체 페이지 이동으로 폴백해 화면이
 * 사라지므로, 서버에 닿는 것을 먼저 확인한 뒤에만 갱신합니다.
 */
export function useForegroundRefresh(): void {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    let isActive = true;
    let isChecking = false;
    let lastRefreshAt = Date.now();

    async function refreshIfStale() {
      // 연달아 오는 복귀 이벤트가 확인 요청을 여러 번 보내지 않게 합니다.
      if (isChecking) return;

      const shouldRefresh = shouldRefreshOnForeground({
        now: Date.now(),
        lastRefreshAt,
        isVisible: document.visibilityState === "visible",
        isOnline: getOnlineSnapshot(),
        pathname,
      });
      if (!shouldRefresh) return;

      isChecking = true;
      const isReachable = await isAppReachable();
      isChecking = false;

      // 닿지 않으면 시각을 기록하지 않아, 다음 복귀·복구 이벤트에서 바로 다시 시도합니다.
      if (!isActive || !isReachable) return;
      if (document.visibilityState !== "visible") return;

      lastRefreshAt = Date.now();
      router.refresh();
    }

    function handleForeground() {
      void refreshIfStale();
    }

    function handlePageShow(event: PageTransitionEvent) {
      // bfcache에서 복원된 화면만 대상입니다. 일반 로드는 이미 최신입니다.
      if (event.persisted) handleForeground();
    }

    document.addEventListener("visibilitychange", handleForeground);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("online", handleForeground);

    return () => {
      isActive = false;
      document.removeEventListener("visibilitychange", handleForeground);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("online", handleForeground);
    };
  }, [router, pathname]);
}
