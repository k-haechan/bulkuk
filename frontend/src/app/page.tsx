import Image from "next/image";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-between px-5 py-10">
      <section className="overflow-hidden rounded-[15px] border border-border-line bg-bg-surface">
        <div className="relative h-44 w-full overflow-hidden border-b border-border-line">
          <Image
            src="/images/storefront.webp"
            alt="송리단길 벌컥 매장 외관"
            fill
            priority
            className="object-cover object-center opacity-75"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-bg-surface via-bg-surface/40 to-transparent" />
          <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#2e4033] px-2 py-1 text-xs font-semibold text-status-green">
                <span className="h-1.5 w-1.5 rounded-full bg-status-green" />
                M1 부트스트랩 준비 완료
              </span>
              <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-ink-primary">
                송리단길 벌컥
              </h1>
              <p className="text-xs text-ink-muted">
                서울 송파구 백제고분로41길 36 101호
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <Image
              src="/brand/bulkuk-wordmark-ko-amber.svg"
              alt="벌컥 로고"
              width={92}
              height={28}
              className="h-7 w-auto"
            />
            <span className="rounded-md bg-bg-elevated px-2.5 py-1 text-xs font-semibold text-ink-muted">
              PWA · Dark First
            </span>
          </div>

          <p className="text-sm leading-relaxed text-ink-muted">
            출퇴근 체크, 일일 오픈·마감, 근무표, 급여 정산, 매장 레시피·매뉴얼·필요
            물품 관리를 하나로 통합하는 벌컥 전용 매장 운영 앱입니다.
          </p>

          <div className="rounded-xl border border-border-line bg-bg-elevated/60 p-4 text-xs text-ink-muted">
            <p className="font-semibold text-ink-primary">Phase 0 · 1 기반 구성 완료</p>
            <p className="mt-1 leading-relaxed">
              카카오 로그인 및 6자리 초대 코드 온보딩 화면(`/auth`)과 역할별 운영
              화면은 다음 Phase 2~6 단계에서 연결됩니다.
            </p>
          </div>
        </div>
      </section>

      <footer className="mt-8 text-center text-xs text-ink-muted">
        Bulkuk Store Operations Platform · M1
      </footer>
    </main>
  );
}
