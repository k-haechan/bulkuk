"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type MouseEventHandler,
  type ReactNode,
} from "react";
import { ImageOff } from "lucide-react";
import { isAppReachable } from "@/lib/network/reachability";
import {
  isSignedImageBroken,
  shouldAutoReloadSignedUrl,
  signedUrlReloadGate,
} from "@/lib/storage/signed-url-reload";

interface SignedImageProps {
  /** 서버가 발급한 Signed URL. 발급하지 못했으면 `null`입니다. */
  src: string | null;
  alt: string;
  className?: string;
  /**
   * 사진을 불러오지 못했을 때 기본 자리표시(안내 + `다시 불러오기` 버튼) 대신 보여 줄
   * 내용입니다. 링크 안의 목록 카드처럼 버튼을 넣을 수 없는 자리에 씁니다.
   */
  fallback?: ReactNode;
  /** 기본 자리표시에 덧붙일 클래스. */
  fallbackClassName?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  /** 정상 사진을 감쌀 때 씁니다(확대 버튼 등). 자리표시는 감싸지 않습니다. */
  children?: (image: ReactNode) => ReactNode;
}

type ReloadState = "idle" | "checking" | "unreachable";

/**
 * 비공개 버킷 사진을 Signed URL로 보여 줍니다 (GitHub Issue #33 · M-9).
 *
 * Signed URL은 5분 뒤 만료됩니다. 화면을 오래 열어 둔 뒤 처음 그려지는 사진은 깨진
 * 이미지 아이콘 대신 자리표시를 보여 주고, 서버 화면을 다시 받아 새 주소를 얻습니다.
 * 처음 한 번은 자동으로 시도하고, 그래도 안 되면 `다시 불러오기` 버튼을 남깁니다.
 */
export function SignedImage({
  src,
  alt,
  className,
  fallback,
  fallbackClassName,
  onClick,
  children,
}: SignedImageProps) {
  const router = useRouter();
  const imageRef = useRef<HTMLImageElement>(null);
  const hasAutoReloaded = useRef(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [reloadState, setReloadState] = useState<ReloadState>("idle");
  const [isRefreshing, startRefresh] = useTransition();

  const reload = useCallback(
    async (trigger: "auto" | "manual") => {
      setReloadState("checking");
      // 서버에 닿지 않을 때 router.refresh()를 부르면 Next가 전체 페이지 이동으로
      // 폴백해 입력 중인 폼이 사라집니다. 닿는 것을 확인한 뒤에만 갱신합니다.
      const isReachable = await isAppReachable();
      if (!isReachable) {
        if (trigger === "auto") signedUrlReloadGate.release();
        setReloadState(trigger === "manual" ? "unreachable" : "idle");
        return;
      }
      setReloadState("idle");
      startRefresh(() => {
        router.refresh();
      });
    },
    [router],
  );

  const handleError = useCallback(() => {
    setFailedSrc(src);
    const shouldReload = shouldAutoReloadSignedUrl({
      hasAutoReloaded: hasAutoReloaded.current,
      gate: signedUrlReloadGate,
      now: Date.now(),
    });
    hasAutoReloaded.current = true;
    if (shouldReload) void reload("auto");
  }, [src, reload]);

  // 서버가 그린 사진이 하이드레이션 전에 이미 실패했다면 onError를 받지 못합니다.
  useEffect(() => {
    const element = imageRef.current;
    if (element && element.complete && element.naturalWidth === 0) {
      handleError();
    }
  }, [handleError]);

  if (isSignedImageBroken(src, failedSrc)) {
    if (fallback !== undefined) return <>{fallback}</>;

    const isBusy = reloadState === "checking" || isRefreshing;
    return (
      <div
        role="group"
        aria-label={alt}
        onClick={onClick}
        className={`flex min-h-[132px] w-full flex-col items-center justify-center gap-2 rounded-[11px] border border-dashed border-border-line bg-bg-elevated p-4 text-center ${fallbackClassName ?? ""}`}
      >
        <ImageOff aria-hidden="true" className="h-6 w-6 text-ink-muted" />
        <p role="status" className="text-xs leading-relaxed text-ink-muted">
          {isBusy
            ? "사진을 다시 불러오는 중이에요…"
            : reloadState === "unreachable"
              ? "서버에 연결하지 못했어요. 네트워크를 확인한 뒤 다시 시도해 주세요."
              : "사진을 불러오지 못했어요."}
        </p>
        <button
          type="button"
          disabled={isBusy}
          onClick={(event) => {
            event.stopPropagation();
            void reload("manual");
          }}
          className="inline-flex min-h-[40px] items-center justify-center rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3.5 text-xs font-bold text-accent-amber disabled:opacity-45"
        >
          다시 불러오기
        </button>
      </div>
    );
  }

  const image = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={imageRef}
      src={src ?? undefined}
      alt={alt}
      onError={handleError}
      onClick={onClick}
      className={className}
    />
  );

  return children ? children(image) : image;
}
