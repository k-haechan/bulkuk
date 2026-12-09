import type { Metadata, Viewport } from "next";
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
    statusBarStyle: "black-translucent",
    title: "벌컥",
  },
};

export const viewport: Viewport = {
  themeColor: "#151715",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Android Chrome: 키보드가 올라오면 레이아웃 높이를 줄여 하단 시트의 저장 버튼이 키보드 위에 남게 한다.
  // iOS Safari는 이 값을 무시한다.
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
        {children}
      </body>
    </html>
  );
}
