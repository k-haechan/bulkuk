"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  HelpCircle,
  ImagePlus,
  Lightbulb,
  MessageSquareText,
  Siren,
} from "lucide-react";
import {
  createSupportInquiryAction,
  type InquiryCategory,
  type InquiryStatus,
} from "@/app/actions/support";
import { runAction } from "@/lib/actions/run-action";
import { useUnsavedUploads } from "@/components/store/useUnsavedUploads";
import { uploadImageToPrivateBucket } from "@/lib/storage/images";
import { formatKstDateTime } from "@/lib/time/format";

export interface SupportInquiryListItem {
  id: string;
  category: InquiryCategory;
  title: string;
  status: InquiryStatus;
  reporterName: string;
  createdAt: string;
  hasScreenshot: boolean;
}

interface SupportClientProps {
  storeName: string;
  storeId: string;
  profileId: string;
  isOwner: boolean;
  initialTab: "new" | "list";
  inquiries: SupportInquiryListItem[];
}

const CATEGORY_OPTIONS: {
  key: InquiryCategory;
  label: string;
  desc: string;
  icon: typeof Bug;
}[] = [
  { key: "BUG", label: "버그 신고", desc: "오류·멈춤·화면 깨짐", icon: Bug },
  {
    key: "FEATURE",
    label: "기능 제안",
    desc: "편의 기능·개선 요청",
    icon: Lightbulb,
  },
  {
    key: "HOWTO",
    label: "사용법 문의",
    desc: "운영 절차·기능 질문",
    icon: HelpCircle,
  },
  {
    key: "URGENT",
    label: "긴급 장애",
    desc: "매장 영업 차단 즉시 알림",
    icon: Siren,
  },
];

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

export function SupportClient({
  storeName,
  storeId,
  profileId,
  isOwner,
  initialTab,
  inquiries,
}: SupportClientProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"new" | "list">(initialTab);
  const [category, setCategory] = useState<InquiryCategory>("BUG");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [screenshotPath, setScreenshotPath] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // 접수하지 않은 스크린샷은 교체·제거하거나 화면을 떠날 때 지웁니다 (Issue #33 · M-9).
  const uploads = useUnsavedUploads("inquiry-screenshots", null);

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const openCount = inquiries.filter((i) => i.status !== "RESOLVED").length;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    // 같은 파일을 다시 골라도 change 이벤트가 오도록 선택을 비웁니다.
    input.value = "";
    if (!file) return;
    setErrorMsg(null);
    setUploading(true);
    const uploaded = await uploadImageToPrivateBucket({
      bucket: "inquiry-screenshots",
      storeId,
      profileId,
      file,
    });
    setUploading(false);

    if (!uploaded.ok) {
      setErrorMsg(uploaded.message);
      return;
    }

    // 올리는 사이 화면을 떠났으면 방금 올린 파일은 이미 버렸습니다.
    if (!uploads.attach(uploaded.path)) return;
    setScreenshotPath(uploaded.path);
    setPreviewUrl(URL.createObjectURL(file));
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending || uploading) return;
    setErrorMsg(null);

    const isStandalone =
      typeof window !== "undefined" &&
      window.matchMedia?.("(display-mode: standalone)").matches;

    const deviceContext = {
      routePath:
        typeof window !== "undefined" ? window.location.pathname : "/support",
      viewport:
        typeof window !== "undefined"
          ? `${window.innerWidth}x${window.innerHeight}`
          : undefined,
      platform:
        typeof navigator !== "undefined" ? navigator.platform : undefined,
      appMode: (isStandalone ? "standalone" : "browser") as
        | "standalone"
        | "browser",
      online: typeof navigator !== "undefined" ? navigator.onLine : true,
    };

    startTransition(async () => {
      const res = await runAction(() => createSupportInquiryAction({
        category,
        title,
        description,
        screenshotPath,
        deviceContext,
      }));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      uploads.commit(screenshotPath);
      setTitle("");
      setDescription("");
      setScreenshotPath(null);
      setPreviewUrl(null);
      setToast("개발자 문의를 접수했어요 (#개발자-문의 알림 전송).");
      setActiveTab("list");
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-[840px] flex-col gap-5 pb-10">
      <header>
        <p className="text-xs font-semibold text-accent-amber">{storeName}</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-primary">
          개발자 문의
        </h1>
      </header>

      {/* Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-[12px] border border-border-line bg-bg-surface p-1">
        <button
          type="button"
          onClick={() => setActiveTab("new")}
          className={`min-h-[42px] rounded-[8px] text-xs font-extrabold transition-colors ${
            activeTab === "new"
              ? "bg-accent-amber text-accent-amber-ink"
              : "text-ink-muted hover:text-ink-primary"
          }`}
        >
          문의 작성
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("list")}
          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-[8px] text-xs font-extrabold transition-colors ${
            activeTab === "list"
              ? "bg-accent-amber text-accent-amber-ink"
              : "text-ink-muted hover:text-ink-primary"
          }`}
        >
          <span>{isOwner ? "전체 문의" : "내 문의 내역"}</span>
          {openCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                activeTab === "list"
                  ? "bg-accent-amber-ink/20 text-accent-amber-ink"
                  : "bg-[#473b25] text-status-gold"
              }`}
            >
              {openCount}건 진행 중
            </span>
          )}
        </button>
      </div>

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

      {activeTab === "new" && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-[15px] border border-border-line bg-bg-surface p-5"
        >
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 4 Category Cards */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-ink-primary">
              문의 유형 <span className="text-status-rose">*</span>
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CATEGORY_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = category === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setCategory(opt.key)}
                    className={`flex flex-col items-start rounded-[11px] border p-3 text-left transition-colors ${
                      active
                        ? opt.key === "URGENT"
                          ? "border-[#b56657] bg-[#46332f] text-status-rose"
                          : "border-accent-amber bg-[#3c3324] text-[#ffd283]"
                        : "border-border-line bg-bg-elevated text-ink-muted hover:text-ink-primary"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="mt-2 text-xs font-extrabold">
                      {opt.label}
                    </span>
                    <span className="mt-0.5 text-[10px] opacity-80">
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1.5">
            <div className="flex justify-between">
              <span className="text-xs font-semibold text-ink-primary">
                제목 <span className="text-status-rose">*</span>
              </span>
              <span className="text-[11px] tabular-nums text-ink-muted">
                {title.length} / 80
              </span>
            </div>
            <input
              type="text"
              required
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 출근 체크 시 GPS 반경 오류가 반복됩니다"
              className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex justify-between">
              <span className="text-xs font-semibold text-ink-primary">
                상세 내용 <span className="text-status-rose">*</span>
              </span>
              <span className="text-[11px] tabular-nums text-ink-muted">
                {description.length} / 1,000
              </span>
            </div>
            <textarea
              rows={5}
              required
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="발생한 상황과 기대 동작을 편하게 적어 주세요."
              className="w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] p-3 text-sm leading-relaxed text-ink-primary focus:border-accent-amber focus:outline-none"
            />
          </label>

          {/* Screenshot upload */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-ink-primary">
              스크린샷 첨부 (선택 · JPEG/PNG/WebP · 최대 5MB · 비공개 저장)
            </span>
            {previewUrl && (
              <div className="relative overflow-hidden rounded-[11px] border border-border-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl}
                  alt="첨부 스크린샷 미리보기"
                  className="max-h-48 w-full object-cover"
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    // 접수 요청이 가는 중에는 그 요청에 실린 첨부를 건드리지 않습니다.
                    if (isPending) return;
                    uploads.detach();
                    setScreenshotPath(null);
                    setPreviewUrl(null);
                  }}
                  className="absolute right-2 top-2 rounded bg-black/75 px-2.5 py-1 text-[11px] font-bold text-status-rose disabled:opacity-45"
                >
                  첨부 제거
                </button>
              </div>
            )}
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3.5 text-xs font-semibold text-ink-primary">
              <ImagePlus className="h-4 w-4 text-accent-amber" />
              <span>{uploading ? "리사이즈 및 업로드 중…" : "스크린샷 선택"}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                disabled={uploading || isPending}
                className="hidden"
              />
            </label>
          </div>

          <p className="rounded-[9px] border border-border-line bg-bg-elevated px-3 py-2 text-[11px] text-ink-muted">
            화면 경로·해상도·앱 실행 모드 등 비식별 진단 정보만 함께 첨부됩니다
            (개인정보·계좌·급여 미포함).
          </p>

          <button
            type="submit"
            disabled={isPending || uploading}
            className="inline-flex min-h-[48px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] disabled:opacity-45"
          >
            {isPending ? "문의 접수 중…" : "개발자 문의 접수하기"}
          </button>
        </form>
      )}

      {activeTab === "list" && (
        <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-accent-amber" />
            <h2 className="text-base font-extrabold text-ink-primary">
              {isOwner ? "전체 문의 목록" : "내 문의 내역"} ({inquiries.length}건)
            </h2>
          </div>

          {inquiries.length === 0 ? (
            <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-6 text-center text-xs text-ink-muted">
              접수된 개발자 문의가 없습니다.
            </p>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {inquiries.map((item) => {
                const badge = STATUS_BADGES[item.status];
                return (
                  <li key={item.id}>
                    <Link
                      href={`/support/${item.id}`}
                      prefetch={false}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-border-line bg-bg-elevated p-4 transition-colors hover:border-[#5b5138]"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${CATEGORY_BADGE_CLASSES[item.category]}`}
                          >
                            {item.category}
                          </span>
                          <span className="text-sm font-extrabold text-ink-primary">
                            {item.title}
                          </span>
                        </div>
                        <p className="text-[11px] tabular-nums text-ink-muted">
                          작성: {item.reporterName} ·{" "}
                          {formatKstDateTime(item.createdAt)}
                          {item.hasScreenshot ? " · 스크린샷 첨부" : ""}
                        </p>
                      </div>
                      <span
                        className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
