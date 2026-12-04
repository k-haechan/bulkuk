import type { Metadata } from "next";
import { PlaceholderSection } from "@/components/shell/PlaceholderSection";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { requireActiveSession } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "매장",
};

export default async function StoreHubPage() {
  const session = await requireActiveSession();
  const roleLabel = ROLE_LABELS[session.profile.role];

  return (
    <div className="space-y-5">
      {/* Store Hub 3-Segment Header Preview (ADR-0007) */}
      <div
        aria-label="매장 허브 메뉴 구성"
        className="grid max-w-[480px] grid-cols-3 gap-1 rounded-[11px] border border-border-line bg-[#1d201b] p-1"
      >
        <span className="flex min-h-[38px] items-center justify-center rounded-[8px] bg-[#373a31] text-sm font-semibold text-[#ffe1a5]">
          레시피
        </span>
        <span className="flex min-h-[38px] items-center justify-center rounded-[8px] text-sm font-semibold text-[#b4b8aa]">
          매뉴얼
        </span>
        <span className="flex min-h-[38px] items-center justify-center rounded-[8px] text-sm font-semibold text-[#b4b8aa]">
          필요 물품
        </span>
      </div>

      <PlaceholderSection
        title="매장 허브"
        subtitle={`${session.storeName} · ${roleLabel} (레시피 · 매뉴얼 · 필요 물품)`}
        phaseLabel="Phase 6 예정"
        summary="모바일 5탭 상한(ADR-0007)에 따라 매장 레시피북, 오픈·마감 매뉴얼, 현장 필요 물품 보드가 이 매장 허브에 통합됩니다."
        highlights={[
          "레시피북: 생맥주 4종 푸어링(퍼펙트·클래식·퓨어·밀코) 및 안주 레시피 조회(사장 편집)",
          "오픈·마감 매뉴얼: 필수/참고 절차 열람 및 오픈·마감 체크리스트 연동(사장 편집)",
          "필요 물품: 전 직원 3초 등록(보통/긴급) 및 사장·매니저 구매 완료 처리",
        ]}
      />
    </div>
  );
}
