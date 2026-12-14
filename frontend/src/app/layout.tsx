import type { Metadata, Viewport } from "next";
import { VisualViewportSync } from "@/components/shell/VisualViewportSync";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "벌컥 (Bulkuk)",
    template: "%s | 벌컥 (Bulkuk)",
  },
  description: "송리단길 타치노미 맥주집 벌컥(Bulkuk) 매장 운영 PWA",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/brand/bulkuk-favicon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    // black-translucent를 쓰면 iOS 27 홈 화면 앱에서 시스템이 상태바 아래 헤더까지 흐림을 덮는다.
    // default에서는 앱이 상태바 아래에서 시작하고 상태바가 헤더와 이어지는 어두운 색으로 채워진다.
    // 이 값은 홈 화면에 추가할 때 저장되므로 이미 추가한 아이콘은 지웠다가 다시 추가해야 바뀐다.
    statusBarStyle: "default",
    title: "벌컥",
  },
};

export const viewport: Viewport = {
  themeColor: "#151715",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Android Chrome: 키보드가 올라오면 레이아웃 높이를 줄인다.
  // iOS Safari는 이 값을 무시하므로 `VisualViewportSync`가 보이는 영역의 높이를 CSS 변수로 내보낸다.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className="dark">
      <body className="min-h-dvh bg-bg-base text-ink-primary antialiased">
        <VisualViewportSync />
        {children}
      </body>
    </html>
  );
}
