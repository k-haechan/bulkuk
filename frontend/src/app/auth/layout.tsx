import Image from "next/image";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg-base text-ink-primary">
      <header className="sticky top-0 z-10 border-b border-[#2e312c] bg-[#181a17] pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center justify-between px-4 md:h-16 md:px-10">
          <Link
            href="/auth"
            className="inline-flex items-center gap-2"
            aria-label="벌컥 시작 화면"
          >
            <Image
              src="/brand/bulkuk-wordmark-ko-amber.svg"
              alt="벌컥"
              width={56}
              height={22}
              priority
              className="h-[22px] w-auto"
            />
            <Image
              src="/brand/bulkuk-wordmark-en-white.svg"
              alt="BULKUK"
              width={76}
              height={15}
              priority
              className="h-[15px] w-auto opacity-90"
            />
          </Link>
          <span className="rounded-md bg-[#292b27] px-2.5 py-1 text-xs font-semibold text-ink-muted">
            송리단길 타치노미
          </span>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[820px] flex-1 flex-col justify-center px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6 md:px-6 md:py-10">
        {children}
      </main>
    </div>
  );
}
