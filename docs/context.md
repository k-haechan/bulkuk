# 시스템 컨텍스트 및 아키텍처 (context.md)

이 문서는 **‘벌컥(Bulkuk)’** 전체 시스템의 큰 그림, 기술 스택, 환경 분리, 공통 권한·보안·데이터 모델 관계 및 소유권 이관 절차를 단일 원본으로 정리합니다. 마일스톤별 세부 스키마와 기능 명세는 `docs/milestones/m1~m4/` 문서를 참조하세요.

---

## 1. 시스템 전체 아키텍처

```text
[Client Layer]
  └─ Next.js PWA (Dark Mode, 'Bulkuk' Branding)
      ├─ Hosted on Cloudflare Pages (or Vercel)
      └─ Features: Kakao OAuth Login / High-Accuracy GPS / Camera Upload

[Backend & Database Layer (Supabase)]
  ├─ PostgreSQL Core Tables
  │   ├─ M1: stores, profiles, invite_codes, shifts, daily_operations, attendance_logs, payroll_snapshots, support_inquiries
  │   ├─ M2: inventory_items, daily_sales_logs, daily_inventory_counts
  │   ├─ M3: purchase_orders, purchase_order_items, purchase_price_history
  │   └─ M4: fixed_cost_templates, monthly_fixed_costs, expense_receipts
  ├─ PostgreSQL Read Models (Lightweight CQRS, PII Excluded)
  │   ├─ M1: v_store_members, v_bot_attendance, v_bot_operations, v_bot_support
  │   ├─ M3: v_bot_orders
  │   └─ M4: v_monthly_* Aggregation Views (5종) -> Direct App Dashboard Read & Google Sheets Sync
  ├─ Supabase Storage
  │   ├─ M1: inquiry-screenshots (Developer support screenshots)
  │   └─ M4: expense-receipts (Expense receipt images)
  └─ Edge Functions
      ├─ verify-attendance-gps (M1: Haversine 30~50m Distance Check & Stamp)
      ├─ notify-discord (M1: Channel-routed Non-Blocking Discord Alerts, Webhook -> Bot Adapter)
      ├─ bot-query (M1+: Scoped Read-Only Allowlist API for Layer 2 Bots -> v_bot_* Views, No Writes)
      ├─ parse-receipt-gemini (M4: Image Tokenization -> Structured JSON)
      ├─ sync-tax-google-sheets (M4: Aggregation Views -> Google Sheets Overwrite)
      └─ discord-bot-* (Future M3~M4: Serverless HTTP Interactions for Buttons/Slash Commands)

[External Services Integration]
  ├─ Kakao Developers OAuth (M1: Personal Biz App)
  ├─ Discord Admin Control Room (OWNER / MANAGER / DEVELOPER)
  │   ├─ Layer 1 (Serverless, ₩0): Channel Webhooks (M1: #근태-시프트, #오픈-마감, #개발자-문의) -> Domain Bots REST/HTTP Interactions (M3~M4)
  │   └─ Layer 2 (Optional External): Resident AI Agent Bots (e.g., Orca Bot / OpenClaw)
  │       ├─ Ops & Support Bots -> bot-query (Scoped Read-Only v_bot_* Views) + Channel History (+ GitHub Repo for Support)
  │       └─ Tax Bot (M4)       -> Google Sheets MCP (Physical CQRS Read Store + Workspace Tabs, No Prod DB Access)
  ├─ Gemini API Free Tier (M4: Receipt OCR & Extraction, Fallback to Manual)
  └─ Google Sheets (M4: Tax Bridge & Backup)
      ├─ Automated Aggregation Tabs (Read-only for Users, Overwritten by Sync)
      └─ Tax Agent Workspace Tabs <---> Tax AI Agent (Google Sheets MCP) -> Tax Accountant Output

[DevOps & Source of Truth]
  └─ GitHub Single Repository (bulkuk)
      ├─ AGENTS.md, CLAUDE.md, docs/, Application Code, SQL Migrations, Edge Functions
      └─ GitHub Actions
          ├─ CI/CD Pipelines (dev -> dev instance, main -> prod instance)
          └─ Daily Cron Job (06:00 KST: Keep-Alive + M4 Sheet Sync Trigger)
```

---

## 2. 기술 스택 선정 및 채택 근거

| 영역 | 채택 기술 | 선정 근거 |
| :--- | :--- | :--- |
| Frontend | Next.js (App Router, TypeScript) + PWA + Tailwind CSS | 단일 코드베이스로 iOS/Android 모바일 웹·홈 화면 앱 경험 동시 제공. 다크 모드 및 빠른 UI 구현 |
| Hosting | Cloudflare Pages (대안: Vercel) | 무료 티어 대역폭 넉넉함, GitHub 브랜치별 프리뷰(`dev`) 및 실서비스(`main`) 자동 배포 |
| BaaS / DB | Supabase (PostgreSQL, Auth, Storage, Edge Functions) | 관계형 데이터(급여·재고·손익 집계 View)와 RLS 보안에 최적. 무료 조직 권한 이양으로 소유권 이전 용이 |
| Auth | Supabase Auth + Kakao OAuth | 국내 현장 크루 진입 장벽 최소화. 개인 개발자 비즈 앱으로 사업자등록증 없이 초기 세팅 가능 |
| Notification / Ops Bot | Discord Webhook (M1) + HTTP Interactions (M3~M4) + 선택형 상주 AI 봇(Orca Bot 등) | iOS PWA 웹 푸시 제약을 월 0원으로 보완. `notify-discord` 어댑터 추상화로 추후 독립 Bot 확장 용이. 상주 AI 봇은 경량 CQRS Read Model(`bot-query` / Google Sheets)로 격리해 무중단·최소 권한 보장 |
| OCR / AI (M4) | Gemini API 무료 티어 (착수 시점 최신 Gemini Flash / Flash-Lite 모델) | 전용 OCR 서버 불필요. 사진 1회 호출로 텍스트 인식 + JSON 구조화 + 계정과목 추천 동시 해결 |
| Tax Bridge (M4) | Google Sheets API + Google Sheets MCP | 운영 DB와 세무 에이전트 물리 격리, 커스텀 MCP 개발 공수 제거, 무료 버전 히스토리 자동 백업 효과 |
| CI/CD & Batch | GitHub Actions | 스키마·함수 자동 배포, 매일 새벽 배치 동기화 및 Supabase 무료 플랜 7일 휴면 방지 통합 처리 |
| 미채택 기술 | Firebase (Spark) | 무료 플랜에서 Cloud Functions 배포 불가, Cloud Storage 결제 계정 필수화(2026.02~), ML Kit PWA 미지원, 이관 플랫폼 증가 사유로 제외 |

---

## 3. 레포지토리 디렉터리 구조

```text
bulkuk/
├── README.md
├── AGENTS.md                        # AI 코딩 에이전트 규칙 단일 원본
├── CLAUDE.md                        # AGENTS.md 참조 파일
├── docs/
│   ├── intent.md                    # 프로젝트 의도, 매장 특성, 이해관계자, 비협상 원칙
│   ├── context.md                   # 시스템 아키텍처, 스택, 환경, 공통 RBAC/RLS/보안/이관 Runbook
│   ├── plan.md                      # 전체 로드맵 및 현재 마일스톤 실행 체크리스트
│   ├── bots/                        # 디스코드 채널별 독립 AI 봇 페르소나 & 복붙용 System Prompt
│   └── milestones/
│       ├── m1/                      # brd.md, prd.md, trd.md (1차 선물 버전)
│       ├── m2/                      # brd.md, prd.md, trd.md (매출·재고 실사)
│       ├── m3/                      # brd.md, prd.md, trd.md (발주·매입 관리)
│       └── m4/                      # brd.md, prd.md, trd.md (경영 대시보드·세무 자동화)
├── frontend/                        # Next.js PWA 프론트엔드 (Cloudflare Pages Root directory)
│   ├── src/
│   │   ├── app/                     # Next.js App Router 페이지 및 레이아웃
│   │   ├── components/              # 도메인/공통 UI 컴포넌트
│   │   └── lib/                     # Supabase 클라이언트, 비즈니스 로직, 유틸
│   ├── public/                      # PWA 정적 자산 (Next.js 규약 경로)
│   │   ├── brand/                   # 벌컥(Bulkuk) 원본 및 다크 모드용 SVG 로고 자산
│   │   ├── manifest.json            # PWA 매니페스트
│   │   ├── icon.png                 # 벌컥 브랜드 아이콘
│   │   └── splash.png               # 다크 스플래시 이미지
│   ├── package.json
│   └── next.config.ts
├── backend/                         # Supabase 백엔드 (CLI --workdir backend 기준)
│   └── supabase/
│       ├── migrations/              # 모든 스키마·RLS·View 변경 단일 원본 SQL
│       ├── functions/
│       │   ├── verify-attendance-gps/   # M1: GPS 거리 검증 및 출퇴근 체크
│       │   ├── notify-discord/          # M1: 디스코드 채널별 Non-Blocking 발송 (Webhook -> Bot 어댑터)
│       │   ├── bot-query/               # M1+: 봇별 Scoped Read-Only Allowlist 조회 API (v_bot_* 전용)
│       │   ├── parse-receipt-gemini/    # M4: 영수증 AI 파싱
│       │   └── sync-tax-google-sheets/  # M4: 구글 시트 단방향 덮어쓰기 동기화
│       ├── config.toml
│       └── seed.sql
└── .github/
    └── workflows/
        ├── deploy-dev.yml
        ├── deploy-prod.yml
        └── daily-maintenance-sync.yml
```

---

## 4. 2단계 환경 분리 및 스키마 동기화 전략

| 환경 | 실행 위치 | 소유 계정 | 용도 | 데이터 성격 |
| :--- | :--- | :--- | :--- | :--- |
| `dev` | Supabase 클라우드 프로젝트 | 개발자 개인 무료 계정 | 일상 스키마·RLS·Edge Function 개발(`npm --prefix frontend run dev` 연동), 스마트폰 실기기 GPS(30~50m) 및 카카오 OAuth HTTPS 검증 | 테스트 데이터 (`backend/supabase/seed.sql`) |
| `prod` | Supabase 클라우드 프로젝트 | ‘벌컥(Bulkuk)’ 전용 무료 조직 (선물 시 친구 Owner) | 실제 매장 운영 서비스 | 실제 출퇴근·매출·재고·급여 데이터 |

### 스키마 버전 동기화 원칙
* **단일 원본(Source of Truth):** 모든 테이블, 인덱스, RLS 정책, 집계 View 변경은 반드시 `backend/supabase/migrations/*.sql` 파일로 작성해 Git에 커밋한다. (`dev` 대시보드에서 직접 수동 변경 금지)
* **동기화 명령 흐름:**
  1. 마이그레이션 SQL 작성: `supabase --workdir backend migration new <migration_name>` 후 SQL 작성
  2. `dev` 반영 및 검증: `supabase --workdir backend db push` (또는 `dev` 브랜치 푸시 시 GitHub Actions 자동 `db push` 및 `functions deploy`)로 `dev` 프로젝트에 반영해 실기기 검증
  3. 운영 배포: `main` 브랜치 머지 시 GitHub Actions가 `prod` 프로젝트에 미적용 마이그레이션 및 Edge Function을 순차 반영
* **스키마와 데이터 분리:** `db push`는 스키마 구조만 동기화하며 실제 운영 행 데이터는 복사하지 않는다.

---

## 5. 전체 도메인 데이터 모델 맵

모든 매장 데이터는 `stores.id` (`store_id`) 기준으로 격리되며, 일일 운영 데이터는 영업일 마스터인 `daily_operations.id` (`operation_id`)에 종속된다.

```text
stores (매장 기준 좌표·허용 반경)
 ├── profiles (auth.users 매핑, 역할·시급·PII)
 │    ├── invite_codes (M1: 6자리 1회용 초대 코드)
 │    ├── shifts (M1: 근무 스케줄, is_open_shift, 대타 결재)
 │    ├── payroll_snapshots (M1: 월별 확정 급여 불변 스냅샷)
 │    └── support_inquiries (M1: 개발자 문의, 4유형, 진단 메타, 스크린샷, 처리 상태)
 ├── daily_operations (M1: business_date Unique, OPENED/CLOSED, 인수인계)
 │    ├── attendance_logs (M1: GPS 출퇴근 및 보정 감사 로그)
 │    ├── daily_sales_logs (M2: 일일 매출 마감)
 │    └── daily_inventory_counts (M2: 케그·안주·부자재 실사 수량)
 ├── inventory_items (M2: 품목 마스터, 안전재고, 최근 매입가)
 │    ├── purchase_orders / purchase_order_items (M3: DRAFT/CONFIRMED)
 │    └── purchase_price_history (M3: 직전 단가 대비 변동률)
 └── fixed_cost_templates / monthly_fixed_costs / expense_receipts (M4)

[Lightweight CQRS Read Models (PII Excluded Views)]
 ├── M1 앱 공용: v_store_members
 ├── M1~M3 실시간 운영·서포트 봇 (bot-query 전용): v_bot_attendance, v_bot_operations, v_bot_support, v_bot_orders(M3)
 └── M4 경영·세무 집계 (5종): v_monthly_sales ~ v_monthly_pnl_summary -> App Dashboard & Google Sheets
```

---

## 6. 통합 역할별 접근 권한 매트릭스 (RBAC, 단일본)

| 기능 영역 | 마일스톤 | 사장 (`OWNER`) | 매니저 (`MANAGER`) | 크루 (`CREW`) |
| :--- | :--- | :--- | :--- | :--- |
| 카카오 로그인 · 6자리 초대 코드 온보딩 | M1 | O (초기 생성) | O | O |
| 본인 GPS 출퇴근 체크 · 본인 급여/시프트 조회 | M1 | O | O | O |
| 매장 오픈 처리 및 전일 마감 전달사항 확인 | M1 | O (출근 체크 불필요) | O (출근 체크 후) | 오픈 시프트 배정 시 O |
| 직원 등록 · 시급/직급 설정 · 초대 코드 발급 | M1 | O | X | X |
| 시프트 전체 조회 · 대타/변경 결재 | M1 | O | O | X (본인 요청만) |
| 일일 근태 마감 (출퇴근 필수 확인·보정 · 마감 전달사항 작성) | M1 | O | O | X |
| 앱 내 개발자 문의 작성 · 스크린샷 첨부 · 문의 상태 조회 | M1 | O (전체 조회·상태 갱신) | O (본인 문의) | O (본인 문의) |
| 디스코드 관리자 관제실 알림 수신 (`#근태-시프트`, `#오픈-마감`) | M1 | O | O | X (앱 전용) |
| 디스코드 `#개발자-문의` 채널 열람 (`DEVELOPER` 포함) | M1 | O | 선택 | X (앱 내 상태 조회) |
| 일일 매출 · 재고 실사 마감 | M2 | O | O | X |
| 발주 초안 확인 · 수량 조정 · 최종 승인 · `#발주-매입` 수신 | M3 | O | 조회/초안 작성 · 채널 수신 | X |
| 매입 단가 변동 알림 확인 | M3 | O | O | X |
| 월간 고정비 템플릿 · 비정기 영수증 등록 | M4 | O | 영수증 등록 허용(선택) | X |
| 경영 손익/부가세 대시보드 · 세무 시트 수동 최신화 · `#경영-세무` 수신 | M4 | O | X | X |

### 디스코드 관리자 관제실 연동 원칙 (상세 매핑은 `docs/bots/README.md` 단일본 참조)

* 디스코드 서버는 **`OWNER` + `MANAGER` + `DEVELOPER` 전용 관리자 관제실**로 운영한다(`CREW` 미참여, 앱 전용).
* **Layer 1 (앱 무서버 · 월 0원):** M1 채널별 Webhook(`notify-discord` 어댑터 추상화) → 추후 M3~M4 독립 Bot REST / HTTP Interactions 확장.
* **Layer 2 (선택형 외부 상주 AI 봇 — 경량 CQRS 격리):** Orca Bot / OpenClaw 등 상주형 에이전트는 앱 본체와 분리된 외부 레이어로 결합한다. 실시간 운영·서포트 봇은 `bot-query` Read-Only API(`v_bot_*` View)만 조회하고, 세무 봇은 Google Sheets 물리 분리 Read Store만 사용한다.
* **5개 채널(`#근태-시프트`, `#오픈-마감`, `#개발자-문의`, `#발주-매입`, `#경영-세무`) × 독립 봇 매핑·CQRS 경로·반응 정책·열람 권한·프롬프트 단일본:** [`docs/bots/README.md`](bots/README.md) 참조.

---

## 7. 공통 보안 · RLS · 시크릿 관리

### PostgreSQL RLS 기본 원칙
* 모든 테이블에 RLS를 기본 활성화하며, 소속 매장(`store_id`) 밖 데이터 접근을 차단한다.
* **`profiles` PII 보호:** `profiles` 직접 조회는 `OWNER`와 본인 행으로 제한하며, 동료 이름·역할 조회는 시급·연락처·계좌번호가 제외된 공용 View(`v_store_members`)를 사용한다.
* **`CREW`:** 본인 `attendance_logs`, `shifts`(변경 요청은 전용 `request_shift_change` RPC만 허용), `payroll_snapshots`, `support_inquiries` 조회 및 제한적 쓰기 허용. 당일 `shifts.is_open_shift = true`인 경우에만 직전 마감 전달사항 조회 및 서버 경유 오픈 허용.
* **`MANAGER`:** 매장 전체 `daily_operations`, `attendance_logs`, `shifts`, 재고(M2), 발주 초안(M3) 접근 허용. `support_inquiries`는 본인 작성 행 조회·작성. 타인 급여·PII 조회/수정 및 경영 손익 대시보드·고정비 조회(M4) 차단.
* **`OWNER`:** 소속 매장(`store_id`) 전체 데이터(`support_inquiries` 상태 갱신 포함) 및 집계 View 접근 허용.

### 시크릿 격리 및 외부 AI 에이전트 경량 CQRS 보안 경계
* **시크릿 격리:** `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ACCESS_TOKEN`, `DB_PASSWORD`, `KAKAO_CLIENT_SECRET`, `GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `DISCORD_WEBHOOK_ATTENDANCE`, `DISCORD_WEBHOOK_OPERATIONS`, `DISCORD_WEBHOOK_SUPPORT`, `DISCORD_DEVELOPER_USER_ID`, `BOT_QUERY_TOKEN_ATTENDANCE`, `BOT_QUERY_TOKEN_OPERATIONS`, `BOT_QUERY_TOKEN_SUPPORT`, 추후 `DISCORD_WEBHOOK_ORDERS`, `DISCORD_WEBHOOK_TAX`, `BOT_QUERY_TOKEN_ORDERS`, `DISCORD_BOT_*_TOKEN`, `DISCORD_BOT_*_PUBLIC_KEY` 등은 Git 커밋을 금지(`.gitignore`)하고 GitHub Actions Secrets, Supabase Edge Function Secrets, Cloudflare Pages 환경 변수에만 저장한다.
* **디스코드 PII 및 환경 격리:** 직원의 시급·월급여액·계좌번호·연락처·JWT 토큰 등 민감정보(PII)는 디스코드 어떤 채널에도 전송하지 않는다(`support_inquiries.device_context` 포함). `dev` 프로젝트 Secrets에는 테스트 전용 채널(또는 테스트 서버) Webhook URL만 연결해 실운영 채널 오염을 방지한다.
* **외부 AI 에이전트 경량 CQRS 격리:** 어떤 AI 에이전트 봇(Orca Bot / OpenClaw 등)에도 운영 DB 비밀번호, `SUPABASE_SERVICE_ROLE_KEY`, Supabase 공식 MCP, 코어 테이블 직접 접근·쓰기(Command) 권한을 절대 부여하지 않는다.
  * **실시간 운영·서포트 봇 (`근태봇`/`운영봇`/`서포트봇`/`발주봇`):** `bot-query` Read-Only Edge Function(봇별 `BOT_QUERY_TOKEN_*` + 허용된 Allowlist 읽기 액션만 실행, 임의 SQL 금지)을 통해 PII가 제외된 본인 전용 `v_bot_*` View 1개만 조회한다.
  * **세무 봇 (`세무봇`, M4):** 운영 DB 접근 경로 자체가 0이며, PII가 제거된 Google Sheets 물리 분리 Read Store(Google Sheets MCP)에만 접근한다.

---

## 8. 소유권 무중단 이관 Runbook

선물 전달 시점에 URL·API 키·Redirect URI 변경이나 서비스 중단 없이 소유권을 이전한다.

### 초기 개발 준비 (선물 전)
1. **Supabase:** ‘벌컥(Bulkuk)’ 전용 무료 조직 생성 → `prod` 프로젝트 1개 생성. 본인 개인 무료 조직에 `dev` 프로젝트 1개 생성. (본인 무료 플랜 2개 프로젝트 슬롯 확보, M2~M4 개발 지속 가능)
2. **카카오 디벨로퍼스:** 본인 계정으로 앱 생성 → 개인 개발자 비즈 앱 전환(이메일 필수 동의 활성화).
3. **디스코드 관리자 관제실:** ‘벌컥(Bulkuk)’ 전용 디스코드 서버 생성 → `#근태-시프트`, `#오픈-마감`, `#개발자-문의` 채널 및 Webhook 발급(`dev`용 테스트 채널 별도 분리). 추후 커스텀 Bot 도입 시 Discord Developer Portal에서 **‘벌컥(Bulkuk)’ 전용 Team 1개** 아래에 모든 독립 Bot 앱을 생성한다.
4. **프론트엔드 호스팅:** 본인 계정의 Cloudflare Pages(또는 Vercel) 무료 티어에서 GitHub 연동 배포. 기본 무료 도메인으로 시작하며 필요 시 커스텀 도메인 연결.
5. **현장 좌표 보정:** 선물 전 매장 현장 방문 시 [현재 내 위치로 매장 좌표 설정]으로 기준 위도·경도 2~3회 보정.

### 선물 및 소유권 인계 시점
1. **Supabase:** 친구 계정 생성 및 무료 슬롯 확인 → 벌컥 조직 초대 → 친구를 `Owner`로 승격 → 본인은 `Developer`로 하향(`Admin` 유지 금지).
2. **카카오 디벨로퍼스:** [팀 관리]에서 친구 초대 → `Owner` 이양 → 본인은 `Editor` 잔류. (REST API Key·Redirect URI 무변경)
3. **디스코드:** 친구 계정을 벌컥 서버에 초대 → 서버 소유권 이전(Transfer Ownership) 실행. 추후 Developer Portal Team에 봇이 연결된 경우 Team `Owner` 1회 이양(본인 `Developer` 유지). (Webhook URL 무변경)
4. **구글 시트 (M4 시점):** 친구 구글 드라이브(또는 공유 폴더) 소유권 설정 및 서비스 계정 편집 권한 부여.
5. **인계 검증:** 프로젝트 Ref, API URL, Anon Key, 카카오 Redirect URI, 디스코드 Webhook 유지 여부 확인 후 실서비스 로그인·GPS 출근 체크·디스코드 알림 수신 정상 동작 점검.

---

## 9. 공통 비기능 요구사항 (NFR)

* **성능:** GPS 출퇴근 체크 및 오픈·마감 저장 API 응답 **1.5초 이내**, 앱 경영 대시보드 초기 로딩 **2초 이내**(M4).
* **외부 알림 장애 격리 (Non-Blocking):** 디스코드 발송 요청은 최대 **3초 타임아웃**으로 비동기(Best-Effort) 실행하며, 디스코드 API 장애·429 Rate Limit·Webhook 만료 시에도 핵심 업무 저장 API는 실패하지 않고 정상 응답(`200`)을 반환한다.
* **가용성 및 휴면 방지:** 매일 06:00 KST GitHub Actions Cron 실행 성공 여부 모니터링(실패 시 GitHub 이메일 알림)으로 Supabase 무료 플랜 7일 미사용 정지를 원천 방지.
* **데이터 백업 및 감사 추적:**
  1. 월말 급여 확정 데이터 불변 스냅샷(`payroll_snapshots`) 보관
  2. 관리자 근태 보정 시 보정자·사유·시각 감사 로그 영구 보존
  3. M4 구글 시트 일일 덮어쓰기 시 생성되는 구글 드라이브 버전 기록 활용
* **비용 상한 통제:** Gemini 무료 티어 한도 초과 시 자동 유료 과금 방지를 위해 결제 미연결 무료 키로 시작하며, 유료 전환 시에도 선불 크레딧($5) 및 월간 상한 경보 설정. 상주형 AI 봇(Orca Bot 등)은 앱 본체와 분리된 선택형 외부 레이어로 운영해 월 0원 코어 인프라 원칙을 훼손하지 않는다.
