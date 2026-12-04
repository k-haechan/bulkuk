import type { Metadata } from "next";
import { PlaceholderSection } from "@/components/shell/PlaceholderSection";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { requireActiveSession } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "근무표",
};

export default async function ShiftsPage() {
  const session = await requireActiveSession();
  const roleLabel = ROLE_LABELS[session.profile.role];

  return (
    <PlaceholderSection
      title="근무표"
      subtitle={`${session.storeName} · ${roleLabel}`}
      phaseLabel="Phase 5 예정"
      summary="주간 근무표 조회, 오픈 담당 지정, 크루 대타·근무 시간 변경 요청 및 관리자 결재 기능이 Phase 5에서 연결됩니다."
      highlights={[
        "주간 근무 일정 캘린더 및 당일 오픈 담당 배정 표시",
        "크루·매니저 본인 예정 근무 대타·근무 변경 요청(request_shift_change)",
        "사장·매니저 원터치 변경 결재(review_shift) 및 디스코드 비동기 알림",
      ]}
    />
  );
}
