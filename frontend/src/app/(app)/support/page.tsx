import type { Metadata } from "next";
import { PlaceholderSection } from "@/components/shell/PlaceholderSection";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { requireActiveSession } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "개발자 문의",
};

export default async function SupportPage() {
  const session = await requireActiveSession();
  const roleLabel = ROLE_LABELS[session.profile.role];

  return (
    <PlaceholderSection
      title="개발자 문의"
      subtitle={`${session.storeName} · ${session.profile.name} (${roleLabel})`}
      phaseLabel="Phase 6 예정"
      summary="버그 신고, 기능 제안, 사용법 문의, 긴급 매장 장애 접수 및 처리 상태 조회 기능이 Phase 6에서 연결됩니다."
      highlights={[
        "4유형(BUG / FEATURE / HOWTO / URGENT) 문의 작성 및 비식별 진단 정보 자동 첨부",
        "스크린샷 리사이즈 후 비공개 Storage(inquiry-screenshots) 직접 업로드",
        "디스코드 #개발자-문의 채널 비동기 알림 및 앱 내 처리 상태·답변 메모 확인",
      ]}
    />
  );
}
