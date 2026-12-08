"use client";

import { useSyncExternalStore } from "react";
import { WifiOff } from "lucide-react";
import {
  getOnlineServerSnapshot,
  getOnlineSnapshot,
  subscribeOnlineStatus,
} from "@/lib/network/online-status";

/**
 * 화면 명세 §2.2 — 오프라인일 때 상단에 띄우는 경고 배너.
 * 저장 자체는 `runAction`이 요청 전에 막고, 이 배너는 그 이유를 미리 알려 줍니다.
 */
export function OfflineBanner() {
  const isOnline = useSyncExternalStore(
    subscribeOnlineStatus,
    getOnlineSnapshot,
    getOnlineServerSnapshot,
  );

  if (isOnline) return null;

  return (
    <div
      role="alert"
      className="flex items-center justify-center gap-2 border-t border-[#6b433b] bg-[#3b2622] px-4 py-[9px] text-center text-[13px] font-semibold leading-snug text-[#f3c1b0]"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        오프라인 상태입니다 · 출퇴근 체크와 오픈·마감 저장은 네트워크 연결이
        필요합니다.
      </span>
    </div>
  );
}
