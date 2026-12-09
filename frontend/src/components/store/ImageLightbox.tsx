"use client";

import { X } from "lucide-react";
import { SignedImage } from "@/components/store/SignedImage";

interface ImageLightboxProps {
  /**
   * 확대해 볼 사진의 Signed URL. 닫혀 있으면 `null`입니다. 주소가 만료되면 화면이
   * 새로 받은 주소로 바뀌어야 하므로, 호출하는 쪽은 주소를 state에 복사해 두지 말고
   * 현재 props에서 계산해 넘깁니다.
   */
  src: string | null;
  alt: string;
  onClose: () => void;
}

export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  if (!src) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="확대 사진 닫기"
        className="absolute right-4 top-[calc(1rem+env(safe-area-inset-top))] inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white hover:bg-black/80"
      >
        <X className="h-5 w-5" />
      </button>
      <SignedImage
        src={src}
        alt={alt}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88vh] max-w-full rounded-[12px] object-contain shadow-2xl"
        fallbackClassName="max-w-[340px]"
      />
    </div>
  );
}
