# M4 TRD — 경영 대시보드 · 세무 자동화 기술 요구사항 (초안)

* **마일스톤:** M4 (Milestone 4)
* **상태:** 초안 (착수 시점 상세 DDL·Next.js 서버 API 계약 확정 예정)
* **연관 문서:** [M4 BRD](brd.md) · [M4 PRD](prd.md) · [`context.md`](../../context.md)

---

## 1. M4 확장 데이터 모델 및 집계 Views

### 1.1 도메인 테이블
* **`fixed_cost_templates` / `monthly_fixed_costs`:** 정액(자동 반영) 및 변동(월말 입력) 고정비 관리.
* **`expense_receipts`:** Storage 이미지 경로, 날짜, 상호, 총액, 계정과목, 추출 방식(`AI_PARSED` / `MANUAL_FALLBACK`), 사용자 수정 여부.

### 1.2 세무·경영 집계용 DB Views (결정론적 계산 + PII 완전 제외)
* **`v_monthly_sales`:** 월별 매출 합계, 공급가액·부가세(10%) 분리.
* **`v_monthly_payroll`:** 월별 확정 인건비 총액 및 근무 시간 요약 (개인식별·계좌정보 등 PII 제외).
* **`v_monthly_purchases`:** 월별 정기 매입 원가 및 품목군별 합계.
* **`v_monthly_expenses`:** 월별 고정비 + 비정기 경비 영수증 계정별 합계.
* **`v_monthly_pnl_summary`:** 앱 경영 대시보드 및 구글 시트 요약 탭용 월별 예상 순이익·전월 대비 증감률·부가세 적립 권장액.

---

## 2. 외부 연동 파이프라인 명세 (Next.js App Router)

### 2.1 Gemini API 영수증 인식 파이프라인 (`POST /api/receipts/parse`)
* **클라이언트 전처리:** 업로드 전 프론트엔드에서 이미지를 약 `1000 x 1500px` 수준으로 리사이즈·압축하여 전송량과 이미지 타일 토큰(약 1,300 입력 토큰 + 200 출력 토큰)을 최소화한다.
* **서버 호출:** Next.js Route Handler(`POST /api/receipts/parse`)가 세션·역할 검증 후 Storage 업로드 이미지를 읽어 Gemini API(착수 시점 최신 Gemini Flash / Flash-Lite 무료 티어 모델)에 Structured Output(JSON Schema 강제)으로 요청한다.
* **응답 스키마:** `date` (`YYYY-MM-DD`), `merchant`, `total_amount`, `suggested_category`, `confidence` (`high` | `medium` | `low`).
* **예외 폴백:** HTTP 429(일일 무료 한도 초과) 또는 5xx/타임아웃 시 `FALLBACK_MANUAL` 반환 → 프론트엔드 즉시 수동 입력 모드 전환.

### 2.2 구글 시트 단방향 동기화 (`POST /api/cron/daily-sync` & `syncTaxSheets` Server Action)
* **실행 시점:**
  1. 매일 새벽 1회 자동 배치 (GitHub Actions `daily-maintenance-sync.yml` → `POST /api/cron/daily-sync` 호출, M1 Keep-Alive와 통합). M1 Keep-Alive는 2026-12-27부터 4시간마다 이 엔드포인트를 부르므로, 시트 동기화가 하루 1번만 실행되도록 별도 스케줄이나 요청 구분값을 둔다.
  2. 앱 대시보드 내 `[세무 시트 최신화]` 버튼 수동 즉시 실행 (`OWNER` 세션 검증, `syncTaxSheets` Server Action)
  3. 선택적 일일 마감 확정 후 비동기 트리거 (`after()`)
* **구현 경량화 (Cloudflare Workers 무료 티어 3MB 번들 제한 준수):** 무거운 `googleapis` npm SDK를 설치하지 않고 Web Crypto(`crypto.subtle`) 기반 Service Account JWT 서명 + Google Sheets REST API v4 경량 `fetch()` 호출로 구현한다.
* **멱등성 전략:** Append 금지. 매 실행 시 집계 View 5종 전체를 조회해 시스템 전용 집계 탭을 통째로 덮어쓰기(Clear + Update).
* **탭 보호:** 집계 탭(`매출_집계`, `인건비_집계`, `매입_집계`, `고정비_경비_집계`, `월별_손익_요약`)은 Google Sheets API로 편집 잠금 적용. 세무 에이전트 작업 탭(`세무_점검`, `손익계산서_초안`)은 동기화 로직이 덮어쓰지 않음.

### 2.3 디스코드 `#경영-세무` 세무봇 연동 (`notifyDiscord` → `FINANCE_TAX`)
* **Layer 1 (앱 무서버 발송):** 구글 시트 동기화 배치 완료, 영수증 429 폴백, 월말 손익 요약 시 Next.js 내부 `notifyDiscord` 모듈을 통해 `OWNER` 단독 비공개 채널(`#경영-세무`)로 Non-Blocking 발송한다(`DISCORD_WEBHOOK_TAX` 또는 독립 Bot `DISCORD_BOT_TAX_TOKEN`).
* **Layer 2 (외부 상주 AI 에이전트 격리):** Orca Bot / OpenClaw 등 상주형 AI 에이전트 봇은 앱 인프라와 분리된 외부 호스트에서 실행하며, **Supabase 접속 키 없이** Google Sheets MCP(`매출_집계`~`월별_손익_요약` 읽기, `세무_점검`·`손익계산서_초안` 쓰기) 및 `#경영-세무` 채널 컨텍스트만 사용한다.

---

## 3. 보안 · 시크릿 · NFR

* **시크릿 추가:** `GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `DISCORD_WEBHOOK_TAX` (추후 `DISCORD_BOT_TAX_TOKEN`, `DISCORD_BOT_TAX_PUBLIC_KEY`) — Git 커밋 금지, Cloudflare 런타임 Secrets 전용 ([`context.md` 7절](../../context.md#7-공통-보안--rls--시크릿-관리)).
* **세무 및 상주 AI 에이전트 격리:** 운영 DB 접속 키나 Supabase MCP를 부여하지 않고, PII가 제외된 구글 시트(Google Sheets MCP)와 비공개 채널 컨텍스트에만 접근.
* **성능:** 앱 경영 대시보드 초기 로딩 **2초 이내**.
* **비용 상한 통제:** Gemini 결제 미연결 무료 키로 시작하며, 유료 전환 시 선불 크레딧($5) 및 월간 상한 경보 설정. 상주형 AI 봇은 선택형 외부 레이어로 분리해 앱 본체 월 0원 운영에 영향을 주지 않는다.
* **백업:** 구글 시트 일일 덮어쓰기 시 생성되는 구글 드라이브 버전 기록 활용.
