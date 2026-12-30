# 시스템 컨텍스트 및 아키텍처 (context.md)

이 문서는 **‘벌컥(Bulkuk)’** 전체 시스템의 큰 그림, 기술 스택, 환경 분리, 공통 권한·보안·데이터 모델 관계 및 소유권 이관 절차를 단일 원본으로 정리합니다. 마일스톤별 세부 스키마와 기능 명세는 `docs/milestones/m1~m4/` 문서를 참조하세요.

---

## 1. 시스템 전체 아키텍처

```text
[App & Server Layer — Next.js App Router (frontend/)]
  └─ Hosted on Cloudflare Workers / Pages (@opennextjs/cloudflare, Commercial Free Tier ₩0)
      ├─ PWA UI (Dark Mode, 'Bulkuk' Branding, Kakao OAuth, High-Accuracy GPS, Camera Upload)
      ├─ Server Actions (M1~M4 Domain State Transitions + Atomic PG RPC Invocation)
      ├─ Internal Server Module: lib/discord/notify.ts (Non-Blocking Webhook -> Bot REST, No Public Endpoint)
      └─ Route Handlers (/api/*)
          ├─ POST /api/attendance/verify-gps   (M1: Server Haversine 30~50m Check & Stamp)
          ├─ POST /api/cron/daily-sync         (M1: Keep-Alive -> M4: Google Sheets Sync via X-Cron-Secret)
          ├─ POST /api/bot-query               (M1.5 Bot Add-on: Scoped Read-Only Allowlist API -> v_bot_* Views)
          ├─ POST /api/discord/interactions    (Future M3~M4: Serverless HTTP Interactions for Buttons)
          └─ POST /api/receipts/parse          (M4: Gemini OCR -> Structured JSON, Manual Fallback)

[Database & BaaS Layer — Supabase (backend/supabase/, Edge Functions 0개)]
  ├─ PostgreSQL Core Tables (All RLS Enabled)
  │   ├─ M1: stores, profiles (공용 신원·PII 0%), employee_pay_profiles (급여·PII 격리),
  │   │       employee_pay_terms, invite_codes, invite_code_attempts, shifts, daily_operations, attendance_logs, payroll_runs, payroll_snapshots,
  │   │       support_inquiries, recipes, operation_manuals, supply_requests
  │   ├─ M2: inventory_items, daily_sales_logs, daily_inventory_counts
  │   ├─ M3: purchase_orders, purchase_order_items, purchase_price_history
  │   └─ M4: fixed_cost_templates, monthly_fixed_costs, expense_receipts
  ├─ PostgreSQL Atomic RPCs (최소한의 다중 테이블 원자 트랜잭션)
  │   ├─ M1 쓰기: create_staff_profile, update_staff_pay_profile, deactivate_staff, reissue_invite_code, redeem_invite_code,
  │   │           record_attendance, open_store, close_store, adjust_attendance, create_shift, update_shift, delete_shift,
  │   │           mark_shift_absent, request_shift_change, review_shift, confirm_payroll
  │   └─ M1 서버 전용 읽기(service_role, 컬럼 고정): get_staff_break_defaults, get_store_operation_states,
  │                get_confirmed_payroll_months (사장·매니저의 급여 확정 월 잠금 표시),
  │                lookup_invite_code (초대 코드 미리보기, 틀린 코드는 invite_code_attempts에 실패 기록)
  ├─ PostgreSQL Read Models (Lightweight CQRS, PII Excluded)
  │   ├─ M1.5 (Bot Add-on): v_bot_attendance_logs, v_bot_shifts, v_bot_daily_operations,
  │   │                     v_bot_support_inquiries, v_bot_store_diagnostics
  │   ├─ M3: v_bot_purchase_orders, v_bot_price_history
  │   └─ M4: v_monthly_* Aggregation Views (5종) -> Direct App Dashboard Read & Google Sheets Sync
  ├─ Supabase Auth (Kakao OAuth + @supabase/ssr Cookie Session)
  └─ Supabase Storage (Private Buckets)
      ├─ M1: inquiry-screenshots (Developer support screenshots)
      ├─ M1: recipe-images (Drink pouring & food recipe images)
      ├─ M1: manual-images (Open/close manual reference photos)
      └─ M4: expense-receipts (Expense receipt images)

[External Services Integration]
  ├─ Kakao Developers OAuth (M1: Personal Biz App)
  ├─ Discord Admin Control Room (OWNER / MANAGER / DEVELOPER)
  │   ├─ Layer 1 (M1, Serverless ₩0): Channel Webhooks (#출퇴근-근무표, #오픈-마감, #개발자-문의) -> Bot REST / HTTP Interactions (M3~M4)
  │   └─ Layer 2 (M1.5+ Optional External): Resident AI Agent Bots (e.g., Orca Bot / OpenClaw)
  │       ├─ Ops & Support Bots -> POST /api/bot-query (X-Bot-Query-Token -> v_bot_* Views) + Channel History (+ GitHub Repo)
  │       └─ Tax Bot (M4)       -> Google Sheets MCP (Physical CQRS Read Store + Workspace Tabs, No Prod DB Access)
  ├─ Gemini API Free Tier (M4: Receipt OCR & Extraction, Fallback to Manual)
  └─ Google Sheets (M4: Tax Bridge & Backup)
      ├─ Automated Aggregation Tabs (Read-only for Users, Overwritten by Sync)
      └─ Tax Agent Workspace Tabs <---> Tax AI Agent (Google Sheets MCP) -> Tax Accountant Output

[DevOps & Source of Truth]
  └─ GitHub Single Repository (bulkuk)
      ├─ AGENTS.md, CLAUDE.md, docs/, frontend/ (Next.js Full-Stack), backend/supabase/ (SQL Migrations)
      └─ GitHub Actions
          ├─ CI (PR·push: frontend-verify 타입·린트·테스트·빌드, db-verify PostgreSQL 17 마이그레이션·SQL 회귀)
          ├─ DB Deploy Pipelines (dev -> dev DB push, main -> prod DB push; App은 Cloudflare Git 연동 배포)
          └─ Cron Job (4시간마다 -> POST /api/cron/daily-sync: Keep-Alive, M4 Sheet Sync는 하루 1번)
```

---

## 2. 기술 스택 선정 및 채택 근거

> 기술 선정 배경, 기각 대안(Vercel Hobby·Supabase Edge Functions·Firebase Spark 등) 및 트레이드오프 상세는 [`docs/adr/README.md`](adr/README.md) ([ADR-0001](adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md) · [ADR-0005](adr/0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md))를 참조합니다.

| 영역 | 채택 기술 | 핵심 역할 |
| :--- | :--- | :--- |
| App & Server | Next.js (App Router, TypeScript) + PWA + Tailwind CSS | UI·Server Actions·`/api/*` Route Handlers **단일 TypeScript 런타임** 및 다크 모드 PWA ([ADR-0001](adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md)) |
| Hosting | Cloudflare Workers / Pages (`@opennextjs/cloudflare`, `nodejs_compat`) | 상업 매장 운영 무료 티어(일 10만 요청), 브랜치별(`dev`/`main`) 자동 배포 및 단일 런타임 Secrets ([ADR-0001](adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md)) |
| Database & BaaS | Supabase (PostgreSQL, Auth, Storage — **Edge Functions 미사용**) | 관계형 스키마·RLS·최소 원자적 RPC·집계 View 및 무중단 조직 소유권 이관 ([ADR-0001](adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md) · [ADR-0002](adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)) |
| Auth | Supabase Auth + Kakao OAuth (`@supabase/ssr`) | 국내 현장 크루 진입 장벽 최소화, 개인 개발자 비즈 앱 구성 |
| Notification / Ops Bot | Discord Webhook (M1, 내부 `notifyDiscord` 모듈) + HTTP Interactions (M3~M4) + 선택형 상주 AI 봇(M1.5+) | iOS PWA 웹 푸시 제약 보완(월 0원) 및 경량 CQRS Read Model 격리 ([ADR-0005](adr/0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md)) |
| OCR / AI (M4) | Gemini API 무료 티어 (착수 시점 최신 Gemini Flash / Flash-Lite 모델) | 영수증 인식 + JSON 구조화 + 계정과목 추천 (429/오류 시 수동 입력 폴백) |
| Tax Bridge (M4) | Google Sheets REST API v4 (`fetch` + Web Crypto JWT) + Google Sheets MCP | 운영 DB와 세무 에이전트 물리 격리, Workers 3MB 번들 제한 준수 ([ADR-0001](adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md) · [ADR-0005](adr/0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md)) |
| CI/CD & Batch | GitHub Actions | 스키마 마이그레이션 자동 배포(`db push`) 및 4시간마다 `/api/cron/daily-sync` 실행 |

---

## 3. 레포지토리 디렉터리 구조

```text
bulkuk/
├── README.md
├── AGENTS.md                        # AI 코딩 에이전트 규칙 단일 원본
├── CLAUDE.md                        # AGENTS.md 참조 파일
├── DESIGN.md                        # 송리단길 타치노미 올리브-차콜 다크 & 메뉴판 크림지 디자인 시스템 SSOT
├── design/                          # M1 역할별 시나리오 와이어프레임(index.html)·인터랙티브 목업(mockup.html, pages/*.html)·캡처(31종)
├── docs/
│   ├── intent.md                    # 프로젝트 의도, 매장 특성, 이해관계자, 비협상 원칙
│   ├── context.md                   # 시스템 아키텍처, 스택, 환경, 공통 RBAC/RLS/보안/이관 Runbook
│   ├── plan.md                      # 전체 로드맵 및 GitHub Milestones·Issues 인덱스
│   ├── backlog.md                   # 마일스톤 외 신규 아이디어 및 조건부 보류 백로그
│   ├── adr/                         # 아키텍처·보안·도메인 결정 근거 기록 (ADR-0001~)
│   ├── bots/                        # 디스코드 채널별 독립 AI 봇 페르소나, M1.5 /api/bot-query 명세 & System Prompt
│   ├── infra/                       # 클라우드 인프라·CI/CD·외부 연동 설정 및 운영 가이드 (Cloudflare, Supabase 등)
│   └── milestones/
│       ├── m1/                      # brd.md, prd.md, trd.md, screen-spec.md (1차 선물 버전)
│       ├── m2/                      # brd.md, prd.md, trd.md (매출·재고 실사)
│       ├── m3/                      # brd.md, prd.md, trd.md (발주·매입 관리)
│       └── m4/                      # brd.md, prd.md, trd.md (경영 대시보드·세무 자동화)
├── frontend/                        # Next.js App Router 풀스택 PWA (Cloudflare Root directory)
│   ├── src/
│   │   ├── app/
│   │   │   ├── (pages...)           # App Router 페이지 및 역할별 레이아웃
│   │   │   ├── actions/             # 도메인 Server Actions (openStore, closeStore, adjustAttendance 등)
│   │   │   └── api/
│   │   │       ├── attendance/verify-gps/   # M1: 서버 Haversine GPS 검증·출퇴근 체크
│   │   │       ├── cron/daily-sync/         # M1 Keep-Alive -> M4 구글 시트 동기화
│   │   │       ├── bot-query/               # M1.5: 봇별 Scoped Read-Only Allowlist API
│   │   │       ├── discord/interactions/    # Future M3~M4: HTTP Interactions
│   │   │       └── receipts/parse/          # M4: 영수증 Gemini AI 파싱
│   │   ├── components/              # 도메인/공통 UI 컴포넌트
│   │   ├── lib/
│   │   │   ├── supabase/            # @supabase/ssr 브라우저·서버·서비스 클라이언트
│   │   │   ├── auth/                # 세션·역할 가드
│   │   │   ├── gps/verify.ts        # 서버 공용 Haversine 거리 검증 헬퍼 (verify-gps·openStore·closeStore 공유)
│   │   │   ├── discord/notify.ts    # 서버 전용 내부 디스코드 발송 모듈 (Non-Blocking)
│   │   │   ├── operations/server-lookups.ts  # 서버 전용 읽기 조회 호출 (ADR-0011)
│   │   │   ├── config/app-url.ts    # NEXT_PUBLIC_APP_URL 기반 절대 링크 기준
│   │   │   ├── actions/run-action.ts # Server Action 호출 공용 래퍼 (실패 시 인라인 오류)
│   │   │   └── (admin, payroll, time, storage, network, navigation, cron, format ...)  # 도메인별 순수 로직·유틸
│   │   ├── types/                   # 공용 타입
│   │   └── proxy.ts                 # 세션 갱신·역할별 페이지 접근 제어 (`/api/*` 제외)
│   ├── public/                      # PWA 정적 자산 (Next.js 규약 경로). 하위 폴더를 추가하면 `proxy.ts` 매처 제외 목록에도 추가
│   │   ├── brand/                   # 벌컥(Bulkuk) 원본 및 다크 모드용 SVG 로고 자산
│   │   ├── images/                  # 송리단길 매장 외관·생맥주 푸어·메뉴판 맥주잔 WebP 실사 자산
│   │   ├── manifest.json            # PWA 매니페스트
│   │   └── icons/                   # PWA 아이콘 (icon-192.png, icon-512.png, apple-touch-icon.png)
│   ├── .env.example                 # 로컬 환경 변수 키 목록 (값 미포함)
│   ├── package.json
│   ├── next.config.ts
│   ├── open-next.config.ts          # @opennextjs/cloudflare 어댑터 설정
│   ├── vitest.config.mts
│   └── wrangler.jsonc               # @opennextjs/cloudflare 배포 설정 (nodejs_compat 필수)
├── backend/                         # Supabase DB 전용 워크디렉터리 (CLI --workdir backend 기준)
│   └── supabase/
│       ├── migrations/              # 모든 스키마·RLS·RPC·View 변경 단일 원본 SQL
│       ├── tests/                   # SQL 회귀·동시성·권한 테스트 (run_db_tests.sh, PostgreSQL 17)
│       ├── config.toml
│       └── seed.sql                 # dev 전용 시드 (prod 실행 금지)
└── .github/
    ├── pull_request_template.md     # 머지 게이트 체크리스트
    └── workflows/
        ├── ci.yml                   # frontend-verify · db-verify
        ├── deploy-dev.yml
        ├── deploy-prod.yml
        └── daily-maintenance-sync.yml
```

---

## 4. 2단계 환경 분리 및 스키마 동기화 전략

> `local` Docker를 배제하고 2단계 클라우드 환경(`dev`/`prod`)을 채택한 결정 근거는 [ADR-0002](adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)를, 서비스별 실제 대시보드 설정·배포 명령어·트러블슈팅 상세는 [`docs/infra/README.md`](infra/README.md)([Cloudflare](infra/cloudflare.md) · [Supabase](infra/supabase.md) · [CI/CD·외부 연동](infra/integrations.md))를 참조합니다.

| 환경 | 실행 위치 | 소유 계정 | 용도 | 데이터 성격 |
| :--- | :--- | :--- | :--- | :--- |
| `dev` | Supabase 클라우드 프로젝트 + Cloudflare Preview/Dev | 개발자 개인 무료 계정 | 일상 스키마·RLS·Next.js 서버 개발(`npm --prefix frontend run dev` 연동), 스마트폰 실기기 GPS(30~50m) 및 카카오 OAuth HTTPS 검증 | 테스트 데이터 (`backend/supabase/seed.sql`) |
| `prod` | Supabase 클라우드 프로젝트 + Cloudflare Prod | Supabase: ‘벌컥’ 전용 무료 조직(친구 Owner) / 앱 배포: 개발자 관리 | 실제 매장 운영 서비스 | 실제 출퇴근·매출·재고·급여 데이터 |

### 스키마 버전 동기화 원칙
* **단일 원본(Source of Truth):** 모든 테이블, 인덱스, RLS 정책, RPC, 집계 View 변경은 반드시 `backend/supabase/migrations/*.sql` 파일로 작성해 Git에 커밋한다. (`dev` 대시보드에서 직접 수동 변경 금지)
* **동기화 명령 흐름:**
  1. 마이그레이션 SQL 작성: `supabase --workdir backend migration new <migration_name>` 후 SQL 작성
  2. `dev` 반영 및 검증: `supabase --workdir backend db push` (또는 `dev` 브랜치 푸시 시 GitHub Actions 자동 `db push`)로 `dev` 프로젝트에 반영해 실기기 검증
  3. 운영 배포: `main` 브랜치 머지 시 GitHub Actions가 `prod` 프로젝트에 미적용 마이그레이션을 반영하고, Cloudflare가 `frontend/`를 자동 배포
* **스키마와 데이터 분리:** `db push`는 스키마 구조만 동기화하며 실제 운영 행 데이터는 복사하지 않는다.

---

## 5. 전체 도메인 데이터 모델 맵

모든 매장 데이터는 `stores.id` (`store_id`) 기준으로 격리한다. 신규 출근·오픈의 영업일 경계는 한국시간 오전 6시다. 퇴근·마감은 처음 기록된 영업일을 따른다. 오픈 전 근태와 관리자가 확인한 미오픈 근태는 `operation_id`가 비어 있을 수 있다. [M1 영업일·정산 명세](milestones/m1/trd.md#1-m1-데이터베이스-스키마-backendsupabasemigrations)

```text
stores (매장 기준 좌표·허용 반경)
 ├── profiles (M1: 공용 신원 — auth.users 매핑, 이름·역할·재직여부, PII 0%)
 │    ├── employee_pay_profiles (M1: 입·퇴사일, 연락처, 계좌번호)
 │    ├── employee_pay_terms (M1: 영업일 적용일별 시급·월급·절사 단위)
 │    ├── invite_codes (M1: 6자리 1회용 초대 코드 — Day-0 OWNER 부트스트랩 포함)
 │    ├── shifts (M1: 근무표, is_open_shift, 대타·시간 변경 결재, 미근무/결근 기록)
 │    ├── payroll_snapshots (M1: 월별 확정 급여 불변 스냅샷 — 시급/월급·선택 조정 금액 포함)
 │    └── support_inquiries (M1: 개발자 문의, 4유형, 진단 메타, 스크린샷, 처리 상태)
 ├── recipes (M1: 주류/음식 레시피북 — 생맥주 푸어링 4종·사케·안주, 이미지·정형 재료·설명)
 ├── operation_manuals (M1: 오픈·마감 매뉴얼 — 필수/선택 체크리스트, 참고 사진, 순서)
 ├── supply_requests (M1: 현장 필요 물품 보드 — 보통/긴급, 필요함/구매 완료)
 ├── payroll_runs (M1: 매장·정산월 확정 및 잠금)
 ├── daily_operations (M1: business_date Unique, OPENED/CLOSED, 인수인계, 체크리스트 스냅샷)
 │    ├── attendance_logs (M1: GPS 출퇴근 및 보정 감사 로그)
 │    ├── daily_sales_logs (M2: 일일 매출 마감)
 │    └── daily_inventory_counts (M2: 케그·안주·부자재 실사 수량)
 ├── inventory_items (M2: 품목 마스터, 안전재고, 최근 매입가)
 │    ├── purchase_orders / purchase_order_items (M3: DRAFT/CONFIRMED)
 │    └── purchase_price_history (M3: 직전 단가 대비 변동률)
 └── fixed_cost_templates / monthly_fixed_costs / expense_receipts (M4)

auth.users (Supabase Auth 로그인 계정)
 └── invite_code_attempts (M1: 계정별 초대 코드 실패 횟수, 15분에 5회 제한, 매장에 속하지 않아 store_id 없음)

[Lightweight CQRS Read Models (PII Excluded Normalized Views)]
 ├── M1.5 Bot Add-on (/api/bot-query 전용):
 │    ├── ATTENDANCE: v_bot_attendance_logs, v_bot_shifts
 │    ├── OPERATIONS: v_bot_daily_operations (M2 매출·재고 확장)
 │    └── SUPPORT:    v_bot_support_inquiries, v_bot_store_diagnostics
 ├── M3 Bot Add-on (/api/bot-query 전용):
 │    └── ORDERS:     v_bot_purchase_orders, v_bot_price_history
 └── M4 경영·세무 집계 (5종): v_monthly_sales ~ v_monthly_pnl_summary -> App Dashboard & Google Sheets
```

---

## 6. 통합 역할별 접근 권한 매트릭스 (RBAC, 단일본)

| 기능 영역 | 마일스톤 | 사장 (`OWNER`) | 매니저 (`MANAGER`) | 크루 (`CREW`) |
| :--- | :--- | :--- | :--- | :--- |
| 카카오 로그인 · 6자리 초대 코드 온보딩 | M1 | O (Day-0 선물 코드 바인딩) | O | O |
| 초대 코드 실패 기록 (`invite_code_attempts` — 계정별 15분 5회 제한) | M1 | X (`SECURITY DEFINER` 함수 전용) | X | X |
| 본인 GPS 출퇴근 체크 · 본인 급여/근무표 조회 | M1 | O | O | O |
| 매장 레시피북 (`/store/recipes` — 주류/음식, 이미지·재료·설명) | M1 | O (등록·조회·수정·삭제) | O (조회 전용) | O (조회 전용) |
| 오픈·마감 매뉴얼 (`/store/manuals` + 오픈·마감 체크리스트 연동) | M1 | O (등록·조회·수정·삭제) | O (조회·체크 전용) | O (조회·오픈 시 체크) |
| 매장 필요 물품 (`/store/supplies` — 현장 소모품·장보기 보드) | M1 | O (전체 등록·완료·수정·삭제) | O (등록·구매 완료·미완료 건 수정·본인 미완료 삭제) | O (등록·본인 미완료 수정/삭제) |
| 매장 오픈 처리 및 전일 마감 전달사항 확인 | M1 | O (출근 체크 불필요) | O (출근 체크 후) | 오픈 권한 지정 시 O |
| 직원 등록 · 급여(시급/월급)·직급 설정 · 초대 코드 발급 | M1 | O | X | X |
| 전체 근무표 조회 · 대타/근무 변경 결재 | M1 | O | O | X (본인 요청만) |
| 일일 근태 마감 (출퇴근 필수 확인·보정 · 미근무 처리 · 마감 전달사항 작성) | M1 | O | O (마감 시 본인 동시 퇴근 체크 지원) | X |
| 앱 내 개발자 문의 작성 · 스크린샷 첨부 · 문의 상태 조회 | M1 | O (전체 조회·상태 갱신) | O (본인 문의) | O (본인 문의) |
| 디스코드 관리자 관제실 알림 수신 (`#출퇴근-근무표`, `#오픈-마감`) | M1 | O | O | X (앱 전용) |
| 디스코드 `#개발자-문의` 채널 열람 (`DEVELOPER` 포함) | M1 | O | 선택 | X (앱 내 상태 조회) |
| 일일 매출 · 재고 실사 마감 | M2 | O | O | X |
| 발주 초안 확인 · 수량 조정 · 최종 승인 · `#발주-매입` 수신 | M3 | O | 조회/초안 작성 · 채널 수신 | X |
| 매입 단가 변동 알림 확인 | M3 | O | O | X |
| 월간 고정비 템플릿 · 비정기 영수증 등록 | M4 | O | 영수증 등록 허용(선택) | X |
| 경영 손익/부가세 대시보드 · 세무 시트 수동 최신화 · `#경영-세무` 수신 | M4 | O | X | X |

### 디스코드 관리자 관제실 연동 원칙 (상세 매핑 및 M1.5 명세는 `docs/bots/README.md` 단일본 참조)

* 디스코드 서버는 **`OWNER` + `MANAGER` + `DEVELOPER` 전용 관리자 관제실**로 운영한다(`CREW` 미참여, 앱 전용).
* **Layer 1 (M1, 무서버 · 월 0원):** Next.js 서버 내부 모듈(`lib/discord/notify.ts`)을 통한 채널별 Webhook 발송 → 추후 M3~M4 Bot REST / `/api/discord/interactions` 확장.
* **Layer 2 (M1.5 Bot Add-on, 선택형 외부 상주 AI 봇 — 경량 CQRS 격리):** Orca Bot / OpenClaw 등 상주형 에이전트는 M1 런칭과 분리된 외부 레이어로 결합한다. 실시간 운영·서포트 봇은 `POST /api/bot-query`(정규화 `v_bot_*` View)만 조회하고, 세무 봇은 Google Sheets 물리 분리 Read Store만 사용한다.
* **5개 채널(`#출퇴근-근무표`, `#오픈-마감`, `#개발자-문의`, `#발주-매입`, `#경영-세무`) × 독립 봇 매핑·CQRS 계약·반응 정책·열람 권한·프롬프트 단일본:** [`docs/bots/README.md`](bots/README.md) 참조.

---

## 7. 공통 보안 · RLS · 시크릿 관리

> `profiles`/`employee_pay_profiles` 분리 및 퇴사자 차단 근거는 [ADR-0003](adr/0003-profiles-pii-분리-및-퇴사자-rls-차단.md), 외부 AI 봇 경량 CQRS 격리 근거는 [ADR-0005](adr/0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md), 환경별 변수·Secrets 등록 매트릭스는 [`docs/infra/README.md`](infra/README.md#4-통합-환경-변수-및-secrets-매트릭스)를 참조합니다.

### PostgreSQL RLS 기본 원칙
* 모든 테이블에 RLS를 기본 활성화하며, 소속 매장(`store_id`) 밖 데이터 접근을 차단한다.
* **RLS 헬퍼 함수 보안 및 퇴사자(`is_active = false`) 완전 차단:**
  * `current_profile_id()`, `current_store_id()`, `current_user_role()`은 `profiles` RLS 무한 재귀(`42P17`)를 방지하기 위해 반드시 `SECURITY DEFINER STABLE SET search_path = public`으로 정의한다.
  * 모든 헬퍼 함수는 `WHERE auth_user_id = auth.uid() AND is_active = true`를 강제한다. 퇴사 처리(`is_active = false`)된 직원은 과거 급여 명세를 포함해 앱 전체 접근이 즉시 차단되며(Next.js 세션 가드에서 안내 화면 리다이렉트), 필요 시 사장이 급여 내역을 별도 전달한다.
* **신원(`profiles`)과 급여·PII(`employee_pay_profiles`) 테이블 분리:**
  * `profiles`는 이름·역할·재직 여부만 담아 PII가 0%이므로 소속 매장 재직자 전원(`OWNER`/`MANAGER`/`CREW`)의 `SELECT`를 안전하게 허용한다(별도 공용 View 우회 불필요).
  * `employee_pay_profiles`와 `employee_pay_terms`는 급여 정보와 민감정보를 격리한다. 사장과 본인만 조회하며 급여 변경은 사장 권한 검증을 거치는 서버 경로에서 수행한다.
* **`CREW`:** 본인 급여 조건·근태·근무 일정·급여 스냅샷·문의 조회 및 문의 작성 허용. 본인 근무 변경 신청은 `request_shift_change` RPC를 사용한다. 매장 공용 `recipes`·`operation_manuals` 조회 전용, `supply_requests` 조회·등록 및 본인 미완료(`NEEDED`) 건만 제한 수정(`status = 'NEEDED'` 불변 `WITH CHECK`)·삭제 허용. 당일 `shifts.is_open_shift = true`인 경우에만 직전 마감 전달사항 조회 및 서버 경유 오픈 허용(마감하지 못한 채 06:00을 넘긴 영업일은 그 영업일의 오픈 권한 크루가 계속 조회. 지난·앞날 배정은 조회 불가, [ADR-0023](adr/0023-크루-영업일-조회를-오늘-또는-열린-영업일-배정으로-한정.md)). 매장 영업일 상태(상태·오픈/마감 시각)는 서버 전용 읽기 조회로만 받는다.
* **`MANAGER`:** 매장 전체 `daily_operations`, `attendance_logs`, `shifts`, `recipes`·`operation_manuals`(조회 전용), `supply_requests`(조회·등록·구매 완료/재오픈·미완료 건 수정·본인 미완료 삭제), 재고(M2), 발주 초안(M3) 접근 허용. `support_inquiries`는 본인 작성 행 조회·작성. 타인 `employee_pay_profiles`·`payroll_snapshots` 및 경영 손익 대시보드·고정비 조회(M4) 차단. 근태 확정에 필요한 다른 직원의 급여 형태·기본 휴게 분은 금액을 제외한 서버 전용 읽기 조회로만 받는다.
* **`OWNER`:** 소속 매장(`store_id`)의 전체 데이터 및 집계 View 조회와 기능별 관리자 작업을 허용한다.
* **핵심 쓰기.** 영업일·근태·급여 확정·근무 일정·직원 프로필·초대 코드·급여 조건 데이터는 사장을 포함한 직원 세션에 읽기 권한만 부여한다. 쓰기는 Next.js가 인증과 역할을 검증해 호출하는 서버 전용(`service_role`) RPC에서 처리한다(세션 기반 RPC는 `redeem_invite_code`, `request_shift_change`만 허용). [M1 쓰기 권한](milestones/m1/trd.md#21-rls-헬퍼-함수-및-security-definer-가드)
* **서버 전용 읽기 조회.** RLS 세션으로는 해당 역할에 보이지 않지만 화면에 필요한 최소 값은, 반환 컬럼을 고정한 서버 전용(`service_role`) 함수로 읽는다. 금액·연락처·계좌·마감 전달사항은 이 경로에 싣지 않는다. [ADR-0011](adr/0011-m1-서버-전용-읽기-조회.md)
* **초대 코드 시도 제한.** 한 로그인 계정이 15분 안에 틀리거나 만료·사용된 초대 코드를 5번 넣으면 미리보기와 등록을 모두 거부한다. 실패 횟수는 `invite_code_attempts` 테이블에 계정(`auth_user_id`) 단위로 둔다. 이 테이블은 RLS를 켜고 클라이언트 권한을 모두 회수해 `SECURITY DEFINER` 함수 안에서만 읽고 쓴다. 미리보기는 서버 전용(`service_role`) 함수 `lookup_invite_code`로 읽으며, 등록(`redeem_invite_code`)과 같은 카운터를 쓴다. 이 함수가 없거나 호출이 실패하면 미리보기는 테이블을 직접 읽지 않고 재시도 안내만 돌려준다(시도 제한을 거치지 않는 조회 경로 없음). [ADR-0013](adr/0013-초대-코드-계정당-시도-제한.md)

### 시크릿 격리 및 외부 AI 에이전트 경량 CQRS 보안 경계
* **시크릿 단일화 관리:** `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_FORWARD_SECRET`, `CRON_SECRET`, `DISCORD_WEBHOOK_ATTENDANCE`, `DISCORD_WEBHOOK_OPERATIONS`, `DISCORD_WEBHOOK_SUPPORT`, `DISCORD_DEVELOPER_USER_ID`, (M1.5) `BOT_QUERY_TOKEN_ATTENDANCE`, `BOT_QUERY_TOKEN_OPERATIONS`, `BOT_QUERY_TOKEN_SUPPORT`, (M3~M4) `DISCORD_WEBHOOK_ORDERS`, `DISCORD_WEBHOOK_TAX`, `BOT_QUERY_TOKEN_ORDERS`, `DISCORD_BOT_*_TOKEN`, `DISCORD_BOT_*_PUBLIC_KEY`, `GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON` 등은 Git 커밋을 금지(`.gitignore`)하고 **Cloudflare Workers/Pages 환경 변수(Secrets, `dev`/`prod` 분리)**에 일원화하여 저장한다. 공개 가능한 Plaintext 변수(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_URL`)도 같은 곳의 Runtime·Build 변수 양쪽에 환경별로 등록한다. 카카오 `KAKAO_CLIENT_SECRET`은 앱이 읽지 않으며 Supabase Auth 대시보드(Kakao Provider)에만 입력한다. CI/CD용 `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID_DEV`/`_PROD`, `SUPABASE_DB_PASSWORD_DEV`/`_PROD`, `PROD_APP_URL`, `CRON_SECRET`은 GitHub Actions Secrets에 보관한다. 키별 상세는 [`infra/README.md` 4절](infra/README.md)을 따른다.
* **디스코드 PII 및 환경 격리:** 앱은 직원의 시급·월급여액·계좌번호·연락처·JWT 토큰 등 민감정보(PII)를 저장된 필드에서 읽어 디스코드에 싣지 않는다(`support_inquiries.device_context` 포함). 예외는 사람이 직접 적는 문구다. 문의 본문·보정 사유·대타 사유·마감 전달사항은 가리지 않고 알림에 실리므로 거기에 적힌 내용은 채널에 올라간다. 이 문구에 연락처·계좌·급여를 적지 않는 것을 운영 원칙으로 한다([ADR-0029](adr/0029-디스코드-알림-자유-문구-현행-유지.md)). `dev` 환경에는 테스트 전용 채널(또는 테스트 서버) Webhook URL만 연결해 실운영 채널 오염을 방지한다.
* **외부 AI 에이전트 경량 CQRS 격리:** 어떤 AI 에이전트 봇(Orca Bot / OpenClaw 등)에도 운영 DB 비밀번호, `SUPABASE_SERVICE_ROLE_KEY`, Supabase 공식 MCP, 코어 테이블 직접 접근·쓰기(Command) 권한을 절대 부여하지 않는다.
  * **실시간 운영·서포트 봇 (M1.5, `근태봇`/`운영봇`/`서포트봇`/`발주봇`):** Next.js Read-Only API(`POST /api/bot-query`, `X-Bot-Query-Token` 헤더 검증 + 허용된 Allowlist 읽기 액션만 실행, 임의 SQL 금지)를 통해 PII가 제외된 본인 스코프의 정규화 `v_bot_*` View만 조회한다.
  * **세무 봇 (M4, `세무봇`):** 운영 DB 접근 경로 자체가 0이며, PII가 제거된 Google Sheets 물리 분리 Read Store(Google Sheets MCP)에만 접근한다.

---

## 8. 소유권 무중단 이관 Runbook

> 사업 자산과 배포 파이프라인의 소유권 경계 및 Day-0 `OWNER` 선물 부트스트랩 결정 근거는 [ADR-0002](adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)를, 서비스별 실제 설정 및 이관 체크리스트는 [`docs/infra/`](infra/README.md)([Supabase](infra/supabase.md#6-소유권-무중단-이관-체크리스트--트러블슈팅) · [Kakao/Discord](infra/integrations.md))를, 인계 전 `prod` 데이터를 실제 매장 값으로 채우는 순서와 SQL 템플릿은 [`infra/handover-data.md`](infra/handover-data.md)를 참조합니다.

선물 전달 시점에 URL·API 키·Redirect URI 변경이나 서비스 중단 없이 핵심 사업 자산의 소유권을 친구(`OWNER`)에게 이전하고, 앱 배포·CI/CD 운영 경계를 명확히 분리한다.

### 소유권 · 운영 경계
* **친구(`OWNER`) 소유권 이관 대상 (핵심 사업 자산):** Supabase `prod` 조직(실데이터·Storage), 카카오 디벨로퍼스 앱(인증), 디스코드 관리자 관제실 서버 & Bot Team(알림), 구글 시트(M4 세무 장부).
* **개발자(`DEVELOPER`) 유지보수 관리 대상 (배포 파이프라인):** GitHub 레포지토리, Cloudflare Workers/Pages 호스팅 및 런타임 환경 변수(`dev`/`prod` 배포). 추후 친구가 호스팅까지 완전 독립을 원할 경우 Cloudflare 프로젝트와 환경 변수 이관으로 무중단 전환 가능.

### 초기 개발 준비 (선물 전)
1. **Supabase:** ‘벌컥(Bulkuk)’ 전용 무료 조직 생성 → `prod` 프로젝트 1개 생성. 본인 개인 무료 조직에 `dev` 프로젝트 1개 생성. (본인 무료 플랜 2개 프로젝트 슬롯 확보, M2~M4 개발 지속 가능)
2. **카카오 디벨로퍼스:** 본인 계정으로 앱 생성 → 개인 개발자 비즈 앱 전환(이메일 필수 동의 활성화).
3. **디스코드 관리자 관제실:** ‘벌컥(Bulkuk)’ 전용 디스코드 서버 생성 → `#출퇴근-근무표`, `#오픈-마감`, `#개발자-문의` 채널 및 Webhook 발급(`dev`용 테스트 채널 별도 분리). 추후 커스텀 Bot 도입 시 Discord Developer Portal에서 **‘벌컥(Bulkuk)’ 전용 Team 1개** 아래에 모든 독립 Bot 앱을 생성한다.
4. **앱 호스팅 (Cloudflare):** 개발자 계정 Cloudflare 무료 티어(`@opennextjs/cloudflare`, `nodejs_compat`)에서 GitHub 연동 배포(`dev`/`main` 환경 분리).
5. **Day-0 `OWNER` 부트스트랩 & 현장 좌표 측정:** `prod`에 매장 1행(`stores`, 매장명 + 임시 좌표) + 친구용 `OWNER` 프로필(`auth_user_id = NULL`) + 1회용 선물 초대 코드(`created_by = NULL`)를 시딩한다. 매장의 실제 좌표와 허용 반경은 인계 당일 친구가 매장에서 관리자 화면으로 측정해 저장한다. (개발자 카카오 계정을 `prod` 친구 `OWNER` 행에 바인딩하지 않음)

### 선물 및 소유권 인계 시점
1. **Supabase:** 친구 계정 생성 및 무료 슬롯 확인 → 벌컥 조직 초대 → 친구를 `Owner`로 승격 → 본인은 `Developer`로 하향(`Admin` 유지 금지).
2. **카카오 디벨로퍼스:** [팀 관리]에서 친구 초대 → `Owner` 이양 → 본인은 `Editor` 잔류. (REST API Key·Redirect URI 무변경)
3. **디스코드:** 친구 계정을 벌컥 서버에 초대 → 서버 소유권 이전(Transfer Ownership) 실행. 추후 Developer Portal Team에 봇이 연결된 경우 Team `Owner` 1회 이양(본인 `Developer` 유지). (Webhook URL 무변경)
4. **구글 시트 (M4 시점):** 친구 구글 드라이브(또는 공유 폴더) 소유권 설정 및 서비스 계정 편집 권한 부여.
5. **Day-0 친구 온보딩 및 인계 검증:** 친구 폰에서 카카오 로그인 → 선물 6자리 초대 코드 입력으로 `OWNER` 즉시 바인딩 → 프로젝트 Ref, API URL, Anon Key, 카카오 Redirect URI, 디스코드 Webhook 무변경 및 실서비스 GPS 출근 체크·디스코드 알림 수신 정상 동작 점검. 매장 현장 검증은 인계 뒤 첫 주 운영으로 대신합니다([ADR-0030](adr/0030-매장-현장-검증을-인계-후-prod-첫-주-운영으로-대신.md)). AI 에이전트가 단계별로 안내할 때는 [`infra/handover-agent-runbook.md`](infra/handover-agent-runbook.md)를 씁니다.

---

## 9. 공통 비기능 요구사항 (NFR)

* **성능:** GPS 출퇴근 체크 및 오픈·마감 저장 API 응답 **1.5초 이내**, 앱 경영 대시보드 초기 로딩 **2초 이내**(M4).
* **외부 알림 장애 격리 (Non-Blocking):** 디스코드 발송 요청은 Next.js `after()`(Cloudflare `ctx.waitUntil`) 내부에서 최대 **3초 타임아웃**으로 비동기(Best-Effort) 실행하며, 디스코드 API 장애·429 Rate Limit·Webhook 만료 시에도 핵심 업무 저장 API는 실패하지 않고 정상 응답(`200`)을 반환한다.
* **가용성 및 휴면 방지:** 4시간마다 도는 GitHub Actions Cron(`/api/cron/daily-sync`) 실행 성공 여부 모니터링(실패 시 GitHub 이메일 알림)으로 Supabase 무료 플랜 7일 미사용 정지를 `prod`·`dev` 각각 막는다. 공개 저장소에 60일 동안 커밋이 없으면 GitHub이 이 Cron을 끄므로 커밋이 뜸한 기간에는 켜져 있는지 확인한다([`infra/supabase.md` 5절](infra/supabase.md#5-무료-플랜-7일-휴면-방지-keep-alive)).
* **데이터 백업 및 감사 추적:**
  1. 월말 급여 확정 데이터 불변 스냅샷(`payroll_snapshots`) 보관
  2. 관리자 근태 보정 시 보정자·사유·시각 감사 로그 영구 보존
  3. M4 구글 시트 일일 덮어쓰기 시 생성되는 구글 드라이브 버전 기록 활용
* **비용 상한 통제:** Gemini 무료 티어 한도 초과 시 자동 유료 과금 방지를 위해 결제 미연결 무료 키로 시작하며, 유료 전환 시에도 선불 크레딧($5) 및 월간 상한 경보 설정. 상주형 AI 봇(Orca Bot 등)은 선택형 외부 레이어로 분리해 앱 본체 월 0원 운영에 영향을 주지 않는다.
