# ADR-0001: Next.js App Router 단일 백엔드 및 Cloudflare Workers/Pages 채택

- **상태:** Accepted
- **결정일:** 2026-12-01
- **관련 문서:** [`docs/intent.md`](../intent.md#51-제로-코스트-원칙) · [`docs/context.md`](../context.md#2-기술-스택-선정-및-채택-근거) · [`docs/milestones/m1/trd.md`](../milestones/m1/trd.md#3-nextjs-app-router-서버-인터페이스-및-내부-모듈-명세)

---

## 배경 (Context)

‘벌컥(Bulkuk)’은 실제 송리단길 상업 매장에서 매일 사용하는 운영 플랫폼이지만 **월 고정 인프라 비용 0원(제로 코스트)**을 비협상 원칙으로 삼고 있습니다. 또한 초기 설계에서 Next.js 서버와 Supabase Deno Edge Functions를 혼용할 경우, 언어/런타임 파편화·인증 이중화·내부 알림 엔드포인트 노출 등 불필요한 복잡도가 발생했습니다.

## 결정 (Decision)

1. **단일 서버 런타임:** 모든 서버 비즈니스 로직·외부 API 호출(GPS Haversine 검증, 내부 `notifyDiscord`, M1.5 `/api/bot-query`, M4 Gemini OCR·구글 시트 동기화)을 **Next.js App Router(Server Actions + `/api/*` Route Handlers, TypeScript)** 단일 런타임으로 통합합니다.
2. **Supabase Edge Functions 미사용:** Supabase는 PostgreSQL(RLS·최소 원자적 RPC·집계 View), Auth(Kakao OAuth), Storage에만 집중합니다.
3. **상업 무료 호스팅:** Next.js 호스팅은 **Cloudflare Workers / Pages (`@opennextjs/cloudflare`, `wrangler.jsonc` `nodejs_compat` 필수)**로 표준화합니다.
4. **번들 경량화:** Cloudflare Workers 무료 티어 3MB 번들 제한을 준수하기 위해, M4 구글 시트 연동 시 무거운 `googleapis` SDK 대신 Web Crypto(`crypto.subtle`) 기반 JWT 서명 + REST API v4 경량 `fetch()`를 사용합니다.

## 검토한 대안 (Considered Alternatives)

- **Vercel Hobby 플랜:** Next.js 호환성은 최상이지만 약관상 **비상업(Non-Commercial) 전용**이며 상업 매장 운영 시 Pro(월 $20) 전환이 필요해 제로 코스트 원칙에 위배되어 기각.
- **Supabase Edge Functions (Deno) 병행:** Next.js Server Actions와 별도의 Deno 런타임·시크릿·JWT 검증 계층을 이중 관리해야 하며, 내부 디스코드 알림이 공개 HTTP 함수로 노출될 위험이 있어 기각.
- **Firebase Spark 플랜:** Cloud Functions·Storage 확장 시 Blaze 유료 전환이 필요하고, 관계형 급여·재고·세무 집계 View 작성에 불리해 기각.

## 결과 및 트레이드오프 (Consequences)

- **장점:**
  - 상업 매장 운영이 약관상 허용되는 무료 티어(일 10만 요청)로 월 0원 운영 가능.
  - UI·Server Actions·Route Handlers·`@supabase/ssr` 세션 검증을 단일 TypeScript 코드베이스와 Cloudflare 런타임 Secrets로 일원화.
  - 내부 모듈(`import "server-only"`)로 디스코드 발송을 은폐해 클라이언트 위조 호출 원천 차단.
- **제약 / 주의사항:**
  - Node 전용 네이티브 모듈 사용을 피하고 `nodejs_compat` 호환 API 및 경량 `fetch()`를 우선 사용해야 함.
  - Next.js `after()`가 Cloudflare `ctx.waitUntil`로 정상 완료되는지 `dev` 실배포 환경에서 실검증 필수.
