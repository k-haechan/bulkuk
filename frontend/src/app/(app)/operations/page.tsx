import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PlaceholderSection } from "@/components/shell/PlaceholderSection";
import { canAccessRouteForRole, ROLE_LABELS } from "@/lib/auth/guards";
import { hasTodayOpenShift, requireActiveSession } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "오픈·마감",
};

export default async function OperationsPage() {
  const session = await requireActiveSession();
  const { profile } = session;

  const isCrewOpenShiftToday =
    profile.role === "CREW"
      ? await hasTodayOpenShift(profile.storeId, profile.id)
      : false;

  if (
    !canAccessRouteForRole("/operations", profile.role, {
      isCrewOpenShiftToday,
    })
  ) {
    redirect("/?notice=forbidden");
  }

  return (
    <PlaceholderSection
      title="오픈·마감"
      subtitle={`${session.storeName} · ${ROLE_LABELS[profile.role]} 접근 허용`}
      phaseLabel="Phase 4 예정"
      summary="일일 매장 오픈, 전일 마감 전달사항 확인, 오픈·마감 매뉴얼 체크리스트 및 관리자 일일 마감 흐름이 Phase 4에서 연결됩니다."
      highlights={[
        "전일 마감 전달사항 확인 및 오픈 필수 매뉴얼 체크 후 매장 오픈(open_store)",
        "관리자 2단계 일일 마감: 출퇴근 확인·보정·미근무 처리 + 매니저 동시 퇴근(close_store)",
        "자정을 넘긴 새벽 마감도 전날 오픈한 영업일(business_date) 1건에 통합 귀속",
      ]}
    />
  );
}
