# AGENTS.md — 벌컥(Bulkuk) AI 코딩 에이전트 규칙

이 파일은 **‘벌컥(Bulkuk)’** 레포지토리에서 작업하는 모든 AI 코딩 에이전트가 따라야 하는 단일 원본(Source of Truth) 규칙입니다.

---

## 1. 작업 전 필수 문서 읽기 순서

작업을 시작하기 전 아래 순서대로 문서를 확인하고, 현재 작업 중인 마일스톤 범위 밖의 기능을 임의로 선구현하지 마세요.

1. [`docs/intent.md`](docs/intent.md) — 왜 만드는가(Why), 매장 현장 특성, 절대 원칙(제로 코스트·소유권 이관·세무 경계)
2. [`docs/context.md`](docs/context.md) — 전체 시스템 아키텍처, 기술 스택, 디렉터리 구조, 2단계 환경(`dev`/`prod`), 통합 RBAC/RLS, 이관 Runbook
3. [`docs/plan.md`](docs/plan.md) — 전체 마일스톤 로드맵 및 GitHub Milestones·Issues 실행 인덱스
4. 현재 대상 마일스톤 명세 (기본: **M1**)
   - [`docs/milestones/m1/brd.md`](docs/milestones/m1/brd.md) (비즈니스 범위·KPI)
   - [`docs/milestones/m1/prd.md`](docs/milestones/m1/prd.md) (기능·UX·예외·IA)
   - [`docs/milestones/m1/trd.md`](docs/milestones/m1/trd.md) (DB 스키마·RLS·서버 인터페이스·NFR)
   - [`docs/milestones/m1/screen-spec.md`](docs/milestones/m1/screen-spec.md) · [`DESIGN.md`](DESIGN.md) (14개 화면 상태·입력 검증·디자인 토큰 SSOT 및 `design/pages/` 기준 UI)
5. *(결정 근거 확인 필요 시)* [`docs/adr/README.md`](docs/adr/README.md) — 주요 아키텍처·보안·도메인 결정 배경 및 기각 대안 기록(ADR)
6. *(인프라·배포·환경변수·CI/CD 작업 시)* [`docs/infra/README.md`](docs/infra/README.md) — Cloudflare Workers, Supabase, GitHub Actions, Kakao OAuth, Discord Webhook 설정·운영 가이드

---

## 2. 기술 스택 및 표준 명령어

- **App & Server (`frontend/`):** Next.js (App Router, TypeScript — UI + Server Actions + `/api/*` Route Handlers), Tailwind CSS, PWA (`frontend/public/manifest.json`)
- **Database & BaaS (`backend/`):** Supabase (PostgreSQL, Auth + Kakao OAuth, Storage — `backend/supabase/`, **Edge Functions 미사용**)
- **Hosting / CI:** Cloudflare Workers / Pages (`@opennextjs/cloudflare`, Root directory: `frontend`, 상업 이용 무료 허용), GitHub Actions

```bash
# 앱 & 서버 (frontend/ 기준 실행)
npm --prefix frontend run dev           # Next.js 개발 서버 실행 (Supabase dev 연결)
npm --prefix frontend run build         # 프로덕션 빌드 검증
npm --prefix frontend run lint          # ESLint 검사
npm --prefix frontend run typecheck     # Next 타입 생성 + TypeScript 타입 검사
npm --prefix frontend run test          # Vitest 단위 테스트

# Supabase DB 마이그레이션 (backend/ 워크디렉터리 · dev 프로젝트 연결 기준)
supabase --workdir backend migration new <migration_name>  # 새 마이그레이션 SQL 파일 생성
supabase --workdir backend db push                         # 미적용 마이그레이션을 연결된 dev DB에 반영
bash backend/supabase/tests/run_db_tests.sh                # 빈 PostgreSQL 17 DB에 마이그레이션 적용 + SQL 회귀 테스트 (dev·prod DB에 실행 금지)
```

---

## 3. 코딩 및 UI/UX 컨벤션

### 코드 작성 규칙
- TypeScript `strict` 모드를 전제로 하며 `any` 남용을 금지합니다.
- 모든 서버 비즈니스 로직·외부 API 호출(GPS 검증, 디스코드 발송, 봇 조회 API, M4 AI/구글 시트 연동)은 **Next.js App Router 서버(Server Actions / `/api/*` Route Handlers)** 단일 런타임으로 통합하며, 별도 Deno Edge Function을 추가하지 않습니다.
- 모든 시간 기록(출근·퇴근·오픈·마감·보정)은 클라이언트 시계가 아닌 **서버 타임스탬프(PostgreSQL `now()` / Next.js 서버 시각)**를 기준으로 저장합니다.
- 자정을 넘긴 새벽 마감도 전날 오픈한 영업일(`daily_operations.business_date`) 1건에 귀속되도록 처리합니다. 날짜 문자열로 임의 분리하지 마세요.
- GPS 거리 계산(Haversine)과 허용 반경(30~50m, 기본 40m) 검증은 반드시 Next.js 서버(`/api/attendance/verify-gps` 및 공용 헬퍼 `lib/gps/verify.ts`)에서 수행합니다.
- 직원 신원(`profiles`)과 민감 급여·연락처·계좌(`employee_pay_profiles`)는 별도 테이블로 분리 유지하며, `profiles`에 PII를 추가하지 않습니다.
- RLS 헬퍼 함수(`current_profile_id()`, `current_store_id()`, `current_user_role()`)는 무한 재귀(`42P17`) 방지와 퇴사자 차단을 위해 반드시 `SECURITY DEFINER STABLE SET search_path = public` 및 `is_active = true` 조건으로 작성합니다.
- 급여 확정 데이터(`payroll_snapshots`)는 생성 후 수정하지 않는 **불변 스냅샷**으로 취급합니다.
- 관리자가 근태를 보정할 때는 반드시 상태(`ADJUSTED`), 보정자(`adjusted_by`), 보정 시각(`adjusted_at`), 보정 사유(`adjustment_reason`) 감사 로그를 함께 남깁니다.
- 디스코드 알림 발송은 반드시 서버 전용 내부 모듈(`frontend/src/lib/discord/notify.ts`의 `notifyDiscord`)을 경유하며, 공개 HTTP 엔드포인트로 노출하지 않고 DB 커밋 완료 후 Next.js `after()`(Cloudflare `ctx.waitUntil`)로 **비동기(Non-Blocking / Best-Effort)** 호출합니다.

### UI/UX 규칙
- **다크 모드 퍼스트:** 송리단길 타치노미 매장 환경을 고려해 [`DESIGN.md`](DESIGN.md) 단일 원본 팔레트를 유지합니다.
  - Background: `#151715`
  - Card / Surface: `#20221F`
  - Primary Accent (맥주 앰버): `#F7BA55`
- 모바일 세로 화면(PWA)을 우선 설계하고, 바쁜 오픈·마감 동선에서 탭 횟수와 입력 부담을 최소화합니다.
- 역할(`OWNER` / `MANAGER` / `CREW`)에 따라 노출 가능한 화면과 액션을 엄격히 분기하며, UI 분기 외에 DB RLS로 2차 강제합니다.
- **도메인 표준 용어(Ubiquitous Language):** UI 문구·문서·디스코드 채널·봇 프롬프트에서는 한국 매장 현장에 자연스러운 표준 표현을 일관되게 사용합니다.
  - 근태: **`출퇴근 체크`** (`출근 체크` / `퇴근 체크` / `퇴근 미체크`, `타각` 금지)
  - 근무 일정: **`근무표`** / **`근무 일정`** / **`근무 예정자`** / **`대타·근무 변경`** (`시프트` 표현 금지, DB·코드 영문 식별자 `shifts`/`is_open_shift`만 허용)
  - 오픈: **`오픈 권한`**은 크루가 그 영업일에 매장을 오픈할 수 있게 사장·매니저가 근무 일정에서 주는 권한(`is_open_shift`)이고, **`오픈 담당`**은 그 영업일에 실제로 매장을 오픈한 사람(`opened_by`)입니다. 두 용어를 섞어 쓰지 않습니다. 매니저는 출근 체크 후 항상 오픈할 수 있어 `오픈 권한`을 따로 주지 않습니다.

---

## 4. 절대 금지 사항 (No-Go Rules)

1. **시크릿 커밋 금지:** `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ACCESS_TOKEN`, `DB_PASSWORD`, `KAKAO_CLIENT_SECRET`, `CRON_SECRET`, `SESSION_FORWARD_SECRET`, `GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `DISCORD_WEBHOOK_*`, `DISCORD_BOT_*_TOKEN`, `DISCORD_BOT_*_PUBLIC_KEY`, `BOT_QUERY_TOKEN_*` 등 민감 키는 절대 Git에 커밋하지 않습니다.
2. **스키마 수동 변경 금지:** Supabase 대시보드에서 테이블/RLS/View를 직접 수정하고 끝내지 않습니다. 모든 DB 변경은 반드시 `backend/supabase/migrations/*.sql` 파일로 커밋합니다.
3. **RLS 미적용 테이블 생성 금지:** 모든 도메인 테이블은 `ENABLE ROW LEVEL SECURITY` 및 역할·`store_id` 기반 정책을 함께 작성합니다.
4. **제로 코스트 원칙 위반 금지:** 유료 플랜을 강제하거나 상업 매장 운영이 약관상 제한되는 무료 플랜(예: Vercel Hobby 비상업 전용, Firebase Spark 외 유료 전환 필요 서비스, 별도 유료 OCR 서버, 상시 유료 WebSocket 봇 호스팅)을 앱 본체 필수 의존성으로 도입하지 않습니다.
5. **세무 법적 경계 및 외부 AI 에이전트 경량 CQRS 격리 위반 금지:**
   - 세무 에이전트 및 디스코드 채널 상주형 AI 에이전트(Orca Bot / OpenClaw 등)에게 운영 DB 접속 키(`DB_PASSWORD`, `SUPABASE_SERVICE_ROLE_KEY`), Supabase 공식 MCP, 코어 테이블 직접 접근·쓰기(Command) 권한을 절대 부여하지 않습니다.
   - 실시간 운영·서포트 봇(M1.5 Bot Add-on)은 **전용 Read-Only API(`POST /api/bot-query`, `X-Bot-Query-Token` + Allowlist 액션)**를 통해 PII가 제거된 본인 스코프 전용 정규화 `v_bot_*` View만 조회하며, 세무 봇(M4)은 **Google Sheets MCP(물리 분리 Read Store)**만 사용합니다.
   - 홈택스 자동 신고 대행 기능은 구현하지 않습니다.
   - 모든 세무·손익 합계 계산은 LLM이 아닌 PostgreSQL 집계 View에서 결정론적으로 계산합니다.
6. **외부 연동 장애 시 흐름 차단 금지:**
   - Gemini API(M4) 429 한도 초과 또는 오류 시 에러 화면으로 중단하지 말고 반드시 수동 입력 폼으로 폴백합니다.
   - 디스코드 API 장애·타임아웃·429 Rate Limit 시에도 출퇴근 체크·오픈·마감·근무 변경 저장은 절대 실패하지 않고 정상 완료되어야 합니다.
7. **디스코드 PII 전송 금지:** 직원의 시급·월급여액·계좌번호·연락처 등 민감정보(PII)는 디스코드 어떤 채널에도 전송하지 않습니다.

---

## 5. 작업 완료 및 문서 동기화 규칙

- 세부 Phase 실행 체크리스트·리뷰 후속·QA 버그는 **GitHub Milestones & Issues**를 단일 원본(SSOT)으로 관리하며, PR 본문에 `Closes #N` 또는 `Refs #N`을 연결합니다. 마일스톤/Phase 단위 완료 상태가 바뀔 때만 [`docs/plan.md`](docs/plan.md)의 상태 표를 갱신합니다.
- 요구사항이나 스키마가 변경되면 코드만 수정하지 말고 해당 마일스톤의 `prd.md` 또는 `trd.md`를 함께 업데이트합니다.
- 공통 원칙·아키텍처·보안·이관 절차가 바뀌면 `docs/intent.md` 또는 `docs/context.md`의 단일본만 수정하여 중복 불일치를 방지합니다.
- 중요한 아키텍처·보안·도메인 정책이 새로 결정되거나 변경되면 [`docs/adr/`](docs/adr/README.md)에 새 ADR을 추가하고(기존 결정을 대체하는 경우 기존 ADR 상태를 `Superseded by ADR-XXXX`로 갱신), 기존 ADR 본문은 임의로 덮어쓰지 않습니다.
- 디스코드 이벤트 포맷·채널·권한 경계가 바뀌면 [`docs/bots/`](docs/bots/README.md)의 해당 봇 페르소나 문서도 함께 동기화합니다.
- Cloudflare·Supabase·GitHub Actions·Kakao OAuth·Discord Webhook 설정이나 환경 변수 키가 바뀌면 [`docs/infra/`](docs/infra/README.md)의 해당 인프라 문서를 함께 동기화합니다.

---

## 6. PR 리뷰 및 머지 통과 조건 체크리스트 (Merge Gate)

PR을 생성·리뷰·머지할 때는 [`pull_request_template.md`](.github/pull_request_template.md)와 아래 통과 조건 체크리스트를 기준으로 검증하고, 미충족 항목은 머지 전에 해결하거나 명시적으로 합의합니다.

- [ ] **자동 검증:** `typecheck`, `lint`(에러·경고 0), `test`(핵심 변경 단위·회귀 테스트 포함), `build` 및 GitHub PR 체크(`frontend-verify`, `db-verify`, Preview 등) 전체 통과
- [ ] **시크릿·PII 차단:** 민감 키·토큰 미커밋, `profiles` PII 0% 유지, 미사용 민감 필드(`phone`, `bank_account`, 급여 등)의 클라이언트 RSC payload·API 응답·디스코드 노출 0건
- [ ] **권한·라우팅 경계:** `OWNER`/`MANAGER`/`CREW` 권한 및 퇴사자(`is_active = false`) 서버·RLS 이중 강제, `/api/*` Route Handler가 `proxy.ts` 리다이렉트에 가로채이지 않음, OAuth/리다이렉트 오픈 리다이렉트 차단 및 Supabase Redirect URL allowlist 호환
- [ ] **DB·마이그레이션:** 모든 스키마·RLS·RPC 변경이 `backend/supabase/migrations/*.sql`에 포함되고 도메인 테이블 RLS 활성화 유지 (`backend/supabase/tests/` 회귀 검증 포함)
- [ ] **도메인·장애 비차단:** 서버 타임스탬프(`now()`)·오전 06:00 KST `business_date` 귀속·불변 급여 스냅샷·감사 로그 준수, 외부 연동(디스코드 `after()`, Gemini 폴백) 장애 시 핵심 흐름 정상 완료
- [ ] **범위·용어·문서·이슈 동기화:** 대상 마일스톤/Phase 범위 준수, 도메인 표준 용어(`출퇴근 체크`, `근무표` 등) 준수, GitHub Issue(`Closes #N`/`Refs #N`) 및 관련 명세/ADR/인프라 문서 동기화 완료


