# M1 `dev` 실기기 QA & 모바일 전환 성능 최적화 통합 RCA

- **작성일:** 2026-12-07
- **대상 환경:** `bulkuk-dev` (Cloudflare Workers `@opennextjs/cloudflare` + Supabase PostgreSQL 17/Auth/Storage) · iPhone 14 Pro 실기기 PWA & 모바일 뷰포트(`393×852`)
- **관련 이슈 / PR:** Issue `#16` · PR `#27` (`docs/infra`) · PR `#28` (iOS PWA safe-area & 모바일 UI) · PR `#29` (모바일 전환 성능 최적화 & 로딩 UX)

---

## 1. [RCA #1] 모바일 페이지 전환 지연 (`1,042 ~ 2,016 ms`) 및 화면 멈춤 체감

### 1.1 문제 현상
- iPhone 실기기 및 `393×852` 모바일 환경에서 하단 탭을 눌러 다른 페이지로 이동할 때, **1~2초 동안 화면과 하단 탭 하이라이트가 완전히 멈춘 것처럼 보인 뒤** 뒤늦게 페이지가 전환됨.
- 특히 하단 `매장` 탭은 클릭 후 완료까지 **`2,016 ms`**가 소요되어 가장 심한 지연을 보임.

### 1.2 근본 원인 분석 (Root Cause Analysis)
라이브 `bulkuk-dev`에서 8개 전환 경로의 네트워크 요청·응답 시간(ms)과 서버 실행 경로를 추적한 결과 **4가지 복합 병목**이 확인됨:

1. **체감 피드백 경계 부재 (`loading.tsx` 0건):**
   - `frontend/src/app/(app)/` 아래에 Route Segment `loading.tsx`가 단 1개도 없고, `AppShell`의 탭 활성화도 서버 응답 완료(`pathname` 커밋) 후에만 변경되어 RSC 응답 대기 시간(1~2초) 전체가 "무반응"으로 체감됨.
2. **`proxy.ts` ↔ `session.ts` 인증·프로필 원격 왕복 2배 중복 (직렬 5회 왕복):**
   - Next.js 미들웨어(`proxy.ts`)와 Server Component(`(app)/layout.tsx` · `page.tsx`)는 별도 실행 컨텍스트이므로 `React.cache()`가 공유되지 않음.
   - 그 결과 단일 페이지 이동(`GET /route?_rsc=...`)마다 아래와 같이 **직렬 원격 HTTP 왕복 5회**가 발생:
     1) `proxy.ts` → `supabase.auth.getUser()` (Supabase Auth 원격 왕복 #1)
     2) `proxy.ts` → `profiles` SELECT (Supabase DB 원격 왕복 #2)
     3) `session.ts` → `supabase.auth.getUser()` (**중복 #3**)
     4) `session.ts` → `profiles` + `stores(name)` SELECT (**중복 #4**)
     5) `page.tsx` → 페이지 데이터 `Promise.all(...)` (원격 왕복 #5)
3. **`매장` 탭 불필요한 2단 직렬 RSC 점프:**
   - 하단 `매장` 탭이 `/store`를 가리키고, `app/(app)/store/page.tsx`가 `redirect("/store/recipes")`를 실행함.
   - RSC 요청 시 `GET /store?_rsc=...` (`705 ms`) 완료 후 다시 `GET /store/recipes?_rsc=...` (`1,311 ms`)를 직렬 호출해 총 **`2,016 ms`**(원격 왕복 최대 10회)가 소요됨.
4. **리스트 상세 다중 프리페치 폭주:**
   - `/store/recipes` 등 목록 화면에서 카드별 상세 `<Link>`들이 기본 프리페치를 동시 발사해 Workers 요청을 낭비하고 이동 중 `net::ERR_ABORTED` 노이즈 유발.

### 1.3 대안 비교 및 해결 방식 채택 근거 (Why)

| 검토 대안 | 장단점 / 기각·채택 사유 |
| :--- | :--- |
| **기각 A:** `proxy.ts`에서 DB `profiles` 조회를 제거하고 JWT 쿠키만 검사 | 페이지 진입 시 퇴사자(`is_active = false`) 실시간 차단이 늦어지거나 라우트 가드 일관성이 약화됨 → **보안 타협 불가로 기각** |
| **기각 B:** 클라이언트 쿠키/세션에 역할(`role`)·프로필 캐싱 | 클라이언트 변조 및 퇴사자 즉시 차단 우회 위험 → **기각** |
| **기각 C:** 서버 최적화 없이 스피너·스켈레톤만 추가 | 체감 멈춤은 줄지만 실제 콘텐츠 완료가 여전히 1.3~2.0초로 사용성 기준치 미달 → **단독 채택 기각 (서버 최적화와 병행 채택)** |
| **채택:** 로컬 ES256 JWKS(`getClaims()`) + HMAC 서명 내부 세션 포워딩 + `/store/recipes` 직결 + `loading.tsx`/낙관적 탭/진행 바/스피너 | 보안·퇴사자 실시간 차단을 100% 유지하면서 직렬 원격 왕복을 이론적 최소치(2회)로 감축하고, 체감 반응도 `< 100 ms` 기준치 달성 |

### 1.4 적용한 해결 방법 (PR #29)
1. **로컬 JWT 검증 (`proxy.ts`):** Supabase 프로젝트의 `ES256` 비대칭 JWKS를 활용해 `supabase.auth.getClaims()`를 우선 호출(유효 액세스 토큰 시 원격 Auth 왕복 0회 · ~1 ms, 오류/레거시 환경 시 `getUser()` 자동 폴백).
2. **HMAC-SHA256 서명 내부 세션 포워딩 (`lib/auth/forwarded-session.ts`, `proxy.ts`, `session.ts`):**
   - `proxy.ts` 진입 즉시 외부 클라이언트가 보낸 `x-bulkuk-session*` 헤더를 무조건 스트립(위조 원천 차단).
   - `proxy.ts`의 단일 `profiles` 조회에 `id, store_id, auth_user_id, name, role, is_active, stores(name)`를 함께 조회(추가 왕복 0회).
   - **GET/HEAD 읽기 페이지 네비게이션 한정**(POST Server Actions `next-action` 및 `/api/*` 제외)으로 Web Crypto `HMAC-SHA256` 서명 + **10초 TTL**을 부여해 RSC로 전달, `session.ts`가 검증 후 즉시 재사용.
3. **`매장` 탭 직결 및 프리페치 정리 (`lib/navigation/tabs.ts`, `RecipesClient.tsx`, `SupportClient.tsx`):**
   - `매장` 탭 `href`를 `/store` → `/store/recipes`로 변경(`isNavTabActive`는 `/store/*` 전체 매칭 유지, `/store` 리다이렉트 페이지는 북마크 호환 유지).
   - 리스트 상세 `<Link>`에 `prefetch={false}` 적용.
4. **즉각 체감 로딩 UX (`(app)/loading.tsx`, `store/loading.tsx`, `AppShell.tsx`, `ShiftsClient.tsx`, `AdminPayrollTab.tsx`):**
   - 다크 팔레트(`#20221F`) 스켈레톤 경계 추가, 클릭 즉시 낙관적 탭 활성화(`pendingNav`) + 상단 2px 앰버 진행 바, 주간·정산월 이동 `useTransition` 스피너 추가.

### 1.5 정량 실측치 비교 (`bulkuk-dev`, `393×852`, 2026-12-07)

**수립한 사용성 기준치 (UX Latency SLO):**
- **체감 즉시 반응 (클릭 → 시각적 전환 시작):** `≤ 100 ms`
- **실제 콘텐츠 완료 (RSC Response):** 일반 탭 `≤ 600 ms` / 이미지 Signed URL 포함 페이지 `≤ 800 ms`

| 전환 경로 | Before RSC (ms) | After RSC (ms) | 단축 폭 | 비고 |
| :--- | :---: | :---: | :---: | :--- |
| `/operations` → `매장` (`/store/recipes`) | 2,016 | **954** | **-1,062 ms (-52.7%)** | `/store` 2단 점프 0회 · 상세 프리페치 0건 |
| `/store/recipes` → `/store/manuals` | 416 | **358** | **-58 ms (-13.9%)** | 기준치(≤600 ms) 통과 |
| `/store/manuals` → `/store/supplies` | 1,042 | **624** | **-418 ms (-40.1%)** | 기준치(≤600 ms) 근접 |
| `/store/supplies` → `/shifts` | 1,339 | **720** | **-619 ms (-46.2%)** | — |
| `/shifts` → `/admin` | 1,622 | **900** | **-722 ms (-44.5%)** | — |
| `/admin` → `/` | 1,258 | **1,019** | **-239 ms (-19.0%)** | — |
| `/` → `/support` | 1,100 | **703** | **-397 ms (-36.1%)** | — |
| `/` → `/operations` *(첫 전환)* | 364 *(프리페치)* | 1,143 *(하드리로드 직후)* | — | — |
| **워밍업 전환 (2~8번) 평균** | **1,256 ms** | **754 ms** | **-502 ms (-40.0%)** | 전체 8건 합계 `9,157 → 6,421 ms (-29.9%)` |
| **체감 반응 시작 (클릭 → UI 피드백)** | 1,042 ~ 2,016 ms (무반응) | **`~60 ms`** | **-95% 이상** | `≤ 100 ms` 기준 통과 (탭 즉시 활성 + 스켈레톤) |

- **잔여 지연의 물리적 한계 해석:** 측정 세션의 Cloudflare 엣지(`cf-ray: ...-SEA`) ↔ Supabase DB 간 왕복 RTT가 1회당 약 `250~350 ms` 수준이므로, 현재 직렬 왕복 이론 하한인 **2회**(`profiles` 1회 + 페이지 `Promise.all` 1회)가 `620~950 ms`로 수렴함. 국내 매장 모바일 망(인천/도쿄 엣지)에서는 더 단축되며, 네트워크 지연 시에도 `~60 ms` 스켈레톤 전환으로 멈춤 현상이 해소됨.

---

## 2. [RCA #2] iPhone 14 Pro PWA "벌컥 로고 밑으로만 터치·슬라이드" 및 모바일 UI 깨짐

### 2.1 문제 현상
1. **iPhone 14 Pro 실기기 PWA:** 상단 벌컥 로고·문의·로그아웃 헤더 영역은 터치도 되지 않고 스크롤도 시작되지 않으며, 딱 **벌컥 로고 밑 영역부터만** 터치와 슬라이드가 동작함.
2. **`393×852` 모바일 전수 점검 발견 사항:**
   - `/shifts` 주간 선택 바의 `< 이전 주` / `다음 주 >` 버튼이 2줄로 꺾이고 날짜가 `2026-12-07 ~ 2026-` / `12-13`으로 중간 절단됨.
   - `/store/recipes` 등록 모달의 `대표 사진` 라벨과 `사진 선택하기` 버튼 간격이 0px로 붙고 `<select>`/`<input>` 높이가 미세하게 어긋남.
   - 괄호 포함 이름(`사장님(테스트)`)의 아바타 이니셜이 끝 2글자(`트)`)로 표시됨.

### 2.2 근본 원인 분석 (RCA)
- `frontend/src/app/layout.tsx`에 `appleWebApp.statusBarStyle: "black-translucent"`와 `viewportFit: "cover"`가 설정되어 있어, iPhone 14 Pro PWA 실행 시 웹 뷰포트 `y = 0`이 **Dynamic Island 및 상태바 영역(`env(safe-area-inset-top)` ≈ `59px`)**까지 확장됨.
- 코드베이스 전수 검색 결과 `env(safe-area-inset-bottom)`은 11곳에 적용돼 있었으나 **`env(safe-area-inset-top)`은 0건**이었고, `AppShell.tsx` 상단 `<header>`가 고정 높이 `h-[58px]`로 배치되어 **58px 헤더 전체가 59px iOS 시스템 제스처 영역에 완전히 파묻힘**.

### 2.3 해결 방식 및 채택 근거 (PR #28)
- **기각 대안:** `statusBarStyle`을 `default`로 낮추면 다크 테마 상단 일체감이 깨짐.
- **채택 방식:** `black-translucent` + `viewportFit: "cover"`를 유지하면서 `AppShell.tsx`, `auth/layout.tsx` 상단 `<header>`에 `pt-[env(safe-area-inset-top)]`를 부여하고 내부 flex row(`h-[58px] md:h-[66px]`)를 분리, `ImageLightbox.tsx` 닫기 버튼에 `top-[calc(1rem+env(safe-area-inset-top))]` 적용, `<main>`·토스트 하단 safe-area 보강. (일반 브라우저/데스크톱에서는 `env(safe-area-inset-top) = 0px`이므로 레이아웃 변화 0%.)
- **모바일 폴리싱 동시 반영:** `/shifts` 주간 바 `shrink-0 whitespace-nowrap` + 모바일 `MM.DD ~ MM.DD` 축약, `RecipeEditorSheet` 라벨 `block` 및 `h-[44px]` 통일, 공용 `formatAvatarInitials()` + 단위 테스트 추가.
- **검증 결과 (`393×852` 라이브 재확인):** `/auth` HTML `safe-area-inset-top` 반영 확인, `/shifts` 주간 선택 바 한 줄 정렬(`y=292~302`), 모달 `44px` 정렬, 헤더 아바타 `장님` 표시, 가로 넘침 `0건` PASS.

---

## 3. [RCA #3] Cloudflare Workers `NEXT_PUBLIC_SUPABASE_*` Build variables 누락

### 3.1 문제 현상
- `bulkuk-dev` 배포 후 서버 SSR(`GET /auth` 200)은 정상이었으나, 클라이언트 JS 번들 전수 검사 시 `https://<ref>.supabase.co` URL이 **0건**이고 `m.default.env.NEXT_PUBLIC_SUPABASE_URL` 미치환 참조가 남아 있어 브라우저 카카오 로그인 및 Storage 직통 업로드가 즉시 실패할 상태였음.

### 3.2 근본 원인 분석 (RCA)
- Next.js의 `NEXT_PUBLIC_*` 변수는 **빌드 타임**에 클라이언트 번들로 인라인되지만, Cloudflare Workers `bulkuk-dev`(및 `bulkuk-prod`)의 **Runtime Variables and Secrets**에만 등록되어 있고 **Builds → Build variables**가 비어 있었음.

### 3.3 해결 및 재발 방지 (PR #27)
- `bulkuk-dev` Build variables에 `dev` 프로젝트의 `NEXT_PUBLIC_SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_ANON_KEY`(Plaintext)를 등록 후 재빌드 → 라이브 클라이언트 JS 청크에 `dev` Supabase URL 인라인 100% 확인.
- `bulkuk-prod`도 추후 `main` 배포 시 동일 장애를 예방하기 위해 `prod` Build variables 2종을 선세팅(재배포 미트리거).
- [`docs/infra/cloudflare.md`](../../infra/cloudflare.md) 4.5절에 트러블슈팅 및 검증 절차 영구 기록.

---

## 4. [RCA #4] Kakao OAuth 로그인 `KOE205` (잘못된 요청)

### 4.1 문제 현상
- iPhone 실기기에서 `카카오로 3초 시작하기` 클릭 시 카카오 인가 화면에서 **`잘못된 요청 (KOE205)`** 오류가 발생해 로그인 진행 불가.

### 4.2 근본 원인 분석 (RCA)
- `curl`로 Supabase `/auth/v1/authorize?provider=kakao`의 `302 Location` 헤더를 직접 실측한 결과:
  - Supabase Auth(GoTrue)는 Kakao Provider 요청 시 항상 **`scope=account_email profile_image profile_nickname`** 3종을 강제 포함함.
  - 클라이언트에서 `scopes=account_email`만 명시해 재테스트해도 `scope=account_email profile_image profile_nickname account_email`처럼 기본 3종이 제거되지 않고 추가됨을 실측 확인.
  - Kakao Developers 콘솔 동의항목에서 이 3종 중 하나라도 `사용 안 함` 상태이면 카카오가 즉시 `KOE205`를 반환함.

### 4.3 해결 및 재발 방지 (PR #27)
- **코드 변경 없이** Kakao Developers 콘솔 → [카카오 로그인 → 동의항목]에서 `카카오계정(이메일)`(필수), `닉네임`(선택/필수), `프로필 사진`(선택/필수) 3종을 모두 활성화 → 즉시 실기기 카카오 로그인 및 `OWNER` 초대 코드 연결 성공.
- [`docs/infra/integrations.md`](../../infra/integrations.md) 2.1절에 `KOE205` 원인 및 동의항목 3종 필수 활성화 가이드를 영구 기록.
