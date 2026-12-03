import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PlaceholderSection } from "@/components/shell/PlaceholderSection";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { requireActiveSession } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "내 급여",
};

export default async function PayrollPage() {
  const session = await requireActiveSession();

  if (session.profile.role === "OWNER") {
    redirect("/admin?tab=pay");
  }

  return (
    <PlaceholderSection
      title="내 급여"
      subtitle={`${session.profile.name}님 (${ROLE_LABELS[session.profile.role]}) · 본인 급여 전용`}
      phaseLabel="Phase 5 예정"
      summary="본인 출퇴근 기록 기준 실시간 예상 급여(시급제/월급제)와 월말 확정 불변 급여 스냅샷 조회 기능이 Phase 5에서 연결됩니다."
      highlights={[
        "시급제: 근무일별 유효 시급과 실제 휴게시간을 반영해 월 합계에서 1회 절사",
        "월급제: 고정 월급과 실제 근무일수·총 근무시간 및 월말 조정 내역 확인",
        "확정 완료 월은 불변 스냅샷(payroll_snapshots)으로 영구 보관",
      ]}
    />
  );
}
