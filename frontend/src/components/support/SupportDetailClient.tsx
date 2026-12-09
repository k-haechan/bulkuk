"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Expand,
  Shield,
} from "lucide-react";
import {
  updateInquiryStatusAction,
  type InquiryCategory,
  type InquiryStatus,
  type SanitizedDeviceContext,
} from "@/app/actions/support";
import { runAction } from "@/lib/actions/run-action";
import { ImageLightbox } from "@/components/store/ImageLightbox";
import { SignedImage } from "@/components/store/SignedImage";
import { formatKstDateTime } from "@/lib/time/format";

export interface SupportInquiryDetailData {
  id: string;
  category: InquiryCategory;
  title: string;
  description: string;
  status: InquiryStatus;
  reporterName: string;
  createdAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  screenshotUrl: string | null;
  deviceContext: Partial<SanitizedDeviceContext>;
}

interface SupportDetailClientProps {
  isOwner: boolean;
  inquiry: SupportInquiryDetailData;
}

const STATUS_BADGES: Record<
  InquiryStatus,
  { label: string; className: string }
> = {
  OPEN: { label: "접수됨", className: "bg-[#473b25] text-status-gold" },
  IN_PROGRESS: { label: "확인 중", className: "bg-[#273742] text-status-blue" },
  RESOLVED: { label: "해결됨", className: "bg-[#2e4033] text-status-green" },
};

// DESIGN.md "Functional Status States"의 문의 유형별 배지 색.
const CATEGORY_BADGE_CLASSES: Record<InquiryCategory, string> = {
  BUG: "bg-[#46332f] text-status-rose",
  FEATURE: "bg-[#473b25] text-status-gold",
  HOWTO: "bg-[#33362f] text-[#c0c3b7]",
  URGENT: "bg-[#383542] text-status-violet",
};

export function SupportDetailClient({
  isOwner,
  inquiry,
}: SupportDetailClientProps) {
  const router = useRouter();
  const [status, setStatus] = useState<InquiryStatus>(inquiry.status);
  const [resolutionNote, setResolutionNote] = useState(
    inquiry.resolutionNote ?? "",
  );
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const badge = STATUS_BADGES[inquiry.status];

  function handleSaveStatus(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => updateInquiryStatusAction({
        id: inquiry.id,
        status,
        resolutionNote,
      }));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setToast("문의 처리 상태 및 답변 메모를 저장했어요.");
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-[780px] flex-col gap-5 pb-12">
      <Link
        href="/support?tab=list"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-ink-primary"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        문의 목록으로 돌아가기
      </Link>

      {toast && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[11px] border border-[#3d6347] bg-[#1e2d22] px-4 py-3 text-xs font-semibold text-status-green"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" />
            {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-ink-muted"
          >
            닫기
          </button>
        </div>
      )}

      {/* Main Card */}
      <article className="space-y-4 rounded-[15px] border border-border-line bg-bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 text-xs font-bold ${CATEGORY_BADGE_CLASSES[inquiry.category]}`}
            >
              {inquiry.category}
            </span>
            <span
              className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${badge.className}`}
            >
              {badge.label}
            </span>
          </div>
          <span className="text-xs tabular-nums text-ink-muted">
            {inquiry.reporterName} · {formatKstDateTime(inquiry.createdAt)}
          </span>
        </div>

        <h1 className="text-xl font-extrabold text-ink-primary">
          {inquiry.title}
        </h1>

        <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#e8e9e2]">
          {inquiry.description}
        </p>

        {/* Signed Screenshot (5-min private URL) */}
        {inquiry.screenshotUrl && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-ink-muted">
              첨부 스크린샷 (비공개 단기 서명 링크)
            </p>
            <SignedImage
              src={inquiry.screenshotUrl}
              alt="문의 첨부 스크린샷"
              className="max-h-72 w-auto object-cover"
              fallbackClassName="max-w-[320px]"
            >
              {(image) => (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  className="relative overflow-hidden rounded-[12px] border border-border-line"
                >
                  {image}
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[11px] font-semibold text-white">
                    <Expand className="h-3 w-3" />
                    크게 보기
                  </span>
                </button>
              )}
            </SignedImage>
          </div>
        )}

        {/* Non-PII Diagnostic Context */}
        <div className="rounded-[11px] border border-border-line bg-bg-elevated p-3.5 text-xs">
          <p className="font-bold text-ink-primary">비식별 진단 정보</p>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-ink-muted">
            <div>
              <dt className="text-[10px]">화면 경로</dt>
              <dd className="font-mono text-ink-primary">
                {inquiry.deviceContext.routePath ?? "-"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px]">화면 크기</dt>
              <dd className="font-mono text-ink-primary">
                {inquiry.deviceContext.viewport ?? "-"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px]">실행 모드</dt>
              <dd className="text-ink-primary">
                {inquiry.deviceContext.appMode ?? "-"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px]">플랫폼</dt>
              <dd className="text-ink-primary">
                {inquiry.deviceContext.platform ?? "-"}
              </dd>
            </div>
          </dl>
        </div>

        {/* Resolution Note Display */}
        {inquiry.resolutionNote && (
          <div className="rounded-[12px] border border-[#3c5743] bg-[#1c261f] p-4">
            <div className="flex items-center justify-between text-xs font-bold text-status-green">
              <span>처리 답변 메모</span>
              {inquiry.resolvedAt && (
                <span className="tabular-nums font-normal text-ink-muted">
                  해결 시각: {formatKstDateTime(inquiry.resolvedAt)}
                </span>
              )}
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-primary">
              {inquiry.resolutionNote}
            </p>
          </div>
        )}
      </article>

      {/* OWNER Status / Resolution Update Form */}
      {isOwner && (
        <form
          onSubmit={handleSaveStatus}
          className="space-y-4 rounded-[15px] border border-border-line bg-bg-surface p-5"
        >
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-accent-amber" />
            <h2 className="text-base font-extrabold text-ink-primary">
              사장 · 개발자 처리 상태 관리
            </h2>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: "OPEN", label: "접수됨" },
                { key: "IN_PROGRESS", label: "확인 중" },
                { key: "RESOLVED", label: "해결됨" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setStatus(opt.key)}
                className={`min-h-[40px] rounded-[9px] border text-xs font-bold ${
                  status === opt.key
                    ? "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                    : "border-[#454a40] bg-[#1a1d19] text-ink-muted"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-ink-primary">
              답변 · 조치 메모 (선택)
            </span>
            <textarea
              rows={3}
              maxLength={1000}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder="조치 완료 내용이나 안내 사항을 적어 주세요."
              className="w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] p-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={isPending}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink disabled:opacity-45"
          >
            {isPending ? "저장 중…" : "상태 및 답변 저장"}
          </button>
        </form>
      )}

      <ImageLightbox
        src={lightboxOpen ? inquiry.screenshotUrl : null}
        alt="문의 첨부 스크린샷"
        onClose={() => setLightboxOpen(false)}
      />
    </div>
  );
}
