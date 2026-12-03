# 실행 계획 및 마일스톤 로드맵 (plan.md)

이 문서는 **‘벌컥(Bulkuk)’**의 전체 마일스톤 로드맵과 현재 진행 중인 마일스톤(**M1**)의 단계별 실행 체크리스트를 관리합니다.

* **현재 활성 마일스톤:** `M1 — 1차 선물 버전 (근태·오픈/마감·급여·매장 가이드)`
* **참고 공통 문서:** [`intent.md`](intent.md) · [`context.md`](context.md) · [`backlog.md`](backlog.md)

---

## 1. 전체 마일스톤 로드맵 및 문서 인덱스

| 마일스톤 | 목표 | 핵심 포함 범위 | 제외 / 보류 범위 | 명세 문서 | 상태 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M1** | 1차 선물 버전 (근태·오픈/마감·급여·매장 가이드) | 카카오 로그인 + 6자리 초대 코드(Day-0 `OWNER` 선물 부트스트랩 포함), GPS(30~50m) 출퇴근 체크, 일일 오픈·마감(출퇴근 필수 확인·보정·미근무 처리 + 매뉴얼 체크 + 인수인계), `business_date` 통합, 근무표·대타 결재·급여(시급제/월급제) 스냅샷, **매장 허브(`M1-F8` 레시피북 · `M1-F9` 오픈/마감 매뉴얼 · `M1-F10` 필요 물품)**, **디스코드 관리자 관제실 Layer 1 알림(`#출퇴근-근무표`, `#오픈-마감`, `#개발자-문의`)**, **앱 내 개발자 문의하기(`support_inquiries`)**, 다크 PWA, 7일 휴면 방지 Cron | 동적 QR 보조 출근(보류), 퇴근 미체크 웹 푸시(제외 — 디스코드 알림으로 대체), Layer 2 상주 AI 봇 조회 인프라(M1.5 분리) | [BRD](milestones/m1/brd.md) · [PRD](milestones/m1/prd.md) · [TRD](milestones/m1/trd.md) · [화면 정의서](milestones/m1/screen-spec.md) | 🟡 진행 예정 |
| **M1.5** | Bot Add-on *(선택 확장)* | Orca Bot / OpenClaw 등 Layer 2 상주 AI 봇 연동용 경량 CQRS 읽기 API(`POST /api/bot-query`), 정규화 `v_bot_*` Read Views 5종, 봇별 `X-Bot-Query-Token` 격리 | 운영 DB 직접 접근·쓰기(Command) 0%, 세무 봇(M4 Google Sheets MCP) | [Bot Guide & Spec](bots/README.md) | ⚪ 대기 |
| **M2** | 일일 마감 고도화 (매출·재고 실사) | M1 마감 흐름에 일일 매출 입력 및 생맥주 케그·안주·부자재 재고 실사 통합, `#오픈-마감` 마감 알림 및 `v_bot_daily_operations` 요약 확장 | 병·캔맥주 재고(미판매), 케그 자동 게이지(제외), 로스·서비스 별도 기록(제외) | [BRD](milestones/m2/brd.md) · [PRD](milestones/m2/prd.md) · [TRD](milestones/m2/trd.md) | ⚪ 대기 |
| **M3** | 발주·매입 관리 | 안전재고 미달 반자동 발주 초안→사장 확정, 직전 매입가 대비 단가 변동 알림 배지, `#발주-매입` 발주봇 연동 | 카톡/문자 발주서 복사·거래처 전송 연동(선물 후 도매처 방식 확인 뒤 결정) | [BRD](milestones/m3/brd.md) · [PRD](milestones/m3/prd.md) · [TRD](milestones/m3/trd.md) | ⚪ 대기 |
| **M4** | 경영 대시보드·세무 자동화 | 월간 고정비 템플릿, 영수증 촬영 + Gemini AI 인식(수동 폴백), 앱 내 경영 손익/부가세 대시보드, DB View → 구글 시트 단방향 동기화, `#경영-세무` 세무봇(사장 전용 비공개) + 선택형 상주 AI 에이전트 연계 | PDF/ZIP 하드코딩 추출(제외), 홈택스 자동 신고 대행(제외) | [BRD](milestones/m4/brd.md) · [PRD](milestones/m4/prd.md) · [TRD](milestones/m4/trd.md) | ⚪ 대기 |

---

## 2. M1 단계별 실행 계획 (Step-by-step Checklist)

> 상세 요구사항은 [`milestones/m1/prd.md`](milestones/m1/prd.md), 스키마 및 서버 인터페이스는 [`milestones/m1/trd.md`](milestones/m1/trd.md), 화면별 상태·UI 기준은 [`milestones/m1/screen-spec.md`](milestones/m1/screen-spec.md) 및 [`DESIGN.md`](../DESIGN.md)를 기준으로 구현한다.

### Phase 0. 프로젝트 부트스트랩 & 2단계 환경(`dev` / `prod`) 세팅
- [x] `frontend/`에 Next.js (App Router, TypeScript) + Tailwind CSS + `@opennextjs/cloudflare` (`wrangler.jsonc` `nodejs_compat` 포함) 설정 및 [`DESIGN.md`](../DESIGN.md) 다크 테마 토큰(`#151715`, `#20221F`, `#F7BA55`) 구성
- [x] 벌컥(Bulkuk) 전용 PWA 설정 (`frontend/public/manifest.json`, `frontend/public/brand/` SVG 로고, `frontend/public/icons/` PNG 아이콘, 다크 메타 태그)
- [x] `backend/`에 Supabase CLI 구조 초기화 (`backend/supabase/config.toml`, `backend/supabase/seed.sql`)
- [x] Supabase 클라우드 `dev`(개발자 개인 조직) 및 `prod`(‘벌컥’ 전용 무료 조직) 프로젝트 생성 + Storage 비공개 버킷 3종(`inquiry-screenshots`, `recipe-images`, `manual-images`) 생성
- [x] 카카오 디벨로퍼스 앱 생성 → 개인 개발자 비즈 앱 전환(이메일 필수 동의) 및 `dev`·`prod` Supabase Auth Kakao OAuth 제공자 연결 (`dev` 로컬·Cloudflare `dev`/`prod` Redirect URL 및 `prod` Site URL 등록 완료)
- [x] 기존 벌컥 디스코드 서버에 관리자 관제실 채널 3개와 `DEV 테스트` 채널 3개 구성 및 채널별 Webhook 발급
- [x] Cloudflare Workers `bulkuk-dev` / `bulkuk-prod` 무료 플랜 생성 및 환경별 런타임 변수·Secrets 8종(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `DISCORD_WEBHOOK_*` 3종, `DISCORD_DEVELOPER_USER_ID`) 등록
- [ ] Cloudflare Workers `bulkuk-dev` / `bulkuk-prod` GitHub(`dev`/`main` 브랜치) 자동 배포 연결 (Root directory: `frontend`, `@opennextjs/cloudflare` — PR 머지 및 `dev` 브랜치 생성 후 연결)
- [x] GitHub Actions 저장소 Secrets 7개 등록 (`SUPABASE_ACCESS_TOKEN`, 환경별 프로젝트 ID·DB 비밀번호, `CRON_SECRET`, `PROD_APP_URL`)
- [x] GitHub Actions 워크플로우 구성 (`ci.yml`, `deploy-dev.yml`, `deploy-prod.yml` DB `db push` + `daily-maintenance-sync.yml` 06:00 KST `/api/cron/daily-sync` Keep-Alive 호출 및 엔드포인트 구현)

### Phase 1. M1 데이터베이스 스키마 & RLS (`backend/supabase/migrations/`)
- [x] 초기 마이그레이션 작성(`20261203000100_m1_core_schema.sql`): `stores`, `profiles`(공용 신원·PII 0%), `employee_pay_profiles`(입·퇴사일·연락처·계좌), `employee_pay_terms`(적용일별 급여 조건·`default_break_minutes` 기본 0분, `OWNER` 미생성), `invite_codes`(`created_by` NULLABLE — Day-0 `OWNER` 부트스트랩 지원), `shifts`(근무표·대타/시간 변경 요청·미근무 기록), `daily_operations`(체크리스트 스냅샷 포함), `attendance_logs`(영업일·실제 휴게·미오픈 확인 결과), `payroll_runs`(확정 월 잠금), `payroll_snapshots`(시급/월급 스냅샷·선택 조정 금액 포함), `support_inquiries`, `recipes`, `operation_manuals`, `supply_requests` + 공용 `set_updated_at()` 트리거
- [x] 제약 조건 및 인덱스 검증 (`profiles(id, store_id)` Unique + `employee_pay_profiles` 복합 FK, `daily_operations`의 `(store_id, business_date)` Unique 및 단일 `OPENED` 부분 유니크 인덱스, `attendance_logs`의 `(store_id, business_date, profile_id)` Unique, `recipes` / `operation_manuals` / `supply_requests` 복합 인덱스, `stores.allowed_radius_m` 30~50m 범위, `profiles` 소프트 비활성화 전제 `ON DELETE RESTRICT` 등 — PostgreSQL 17 실엔진 검증 통과)
- [x] `SECURITY DEFINER STABLE SET search_path = public` 헬퍼 함수(`is_active = true` 퇴사자 차단 포함), 전 테이블 RLS(`supply_requests` `CREW` `WITH CHECK` 상태 불변 강제 포함), 원자적 RPC(`create_staff_profile`, `redeem_invite_code`, `record_attendance`, `open_store`, `close_store`, `adjust_attendance`, `request_shift_change`, `review_shift`, `confirm_payroll` 등) 및 Storage RLS 정책(`inquiry-screenshots`, `recipe-images`, `manual-images` 고유 UUID 경로) 작성 (`20261203000200`, `20261203000300`)
- [x] 영업일·근태·정산·근무 일정·직원·초대 코드 데이터에 직원 세션 직접 쓰기 및 서버 전용 RPC 직접 실행 권한 회수. 서버 경유 쓰기는 매장 단위 트랜잭션 잠금과 역할·상태 검증 적용 (PostgreSQL 17 인수 시나리오 8종 검증 통과)
- [ ] `dev` 테스트용 시드 데이터(`backend/supabase/seed.sql`) 작성 완료 — `dev` 클라우드 `db push` 반영·검증 (`dev` 브랜치 푸시 시 `deploy-dev.yml` 자동 반영 확인)

### Phase 2. 인증 & 6자리 초대 코드 온보딩 (`M1-F1`)
- [ ] 진입/온보딩 화면(`/auth`) 및 퇴사자 차단 화면(`/auth/inactive`) 구현: 다크 스플래시 → [카카오로 3초 시작하기]
- [ ] 사장님 직원 등록(`profiles` + `employee_pay_profiles` + `employee_pay_terms` 동시 생성, `[시급제 | 월급제]` 토글, 기본 휴게 `0분` 기본값) + 6자리 초대 코드 발급/재발급(기존 미사용 코드 자동 만료) + [카톡 공유용 복사] 구현
- [ ] 최초 접속자(Day-0 `OWNER` 선물 코드 포함) 6자리 코드 검증 → 이름·직급 확인 → `redeem_invite_code` RPC 즉시 매핑 플로우 구현
- [ ] 역할별 하단 탭 네비게이션 레이아웃 구성 (`CREW` 4탭 / `MANAGER` 5탭 / `OWNER` 5탭 — **`매장`** 허브 탭 `[레시피 | 매뉴얼 | 필요 물품]` + `근무표` 탭명 적용)

### Phase 3. GPS 위치 기반 출퇴근 체크 & 디스코드 내부 발송 모듈 (`M1-F2`, `M1-F6`)
- [ ] 서버 전용 디스코드 발송 내부 모듈 `frontend/src/lib/discord/notify.ts` 및 공통 서버 Haversine 검증 헬퍼 `frontend/src/lib/gps/verify.ts` 구현
- [ ] Next.js Route Handler `POST /api/attendance/verify-gps` 구현 (`@supabase/ssr` 세션·재직자 검증, Haversine 거리 계산, 오전 6시 영업일 경계, 이전 영업일 미마감·동일 영업일 마감·중복 출근 차단, 기존 영업일 퇴근, 서버 타임스탬프 출퇴근 기록 + `after(() => notifyDiscord(...))` `#출퇴근-근무표` 알림 연동)
- [ ] 클라이언트 고정밀 Geolocation(`enableHighAccuracy: true`, `maximumAge: 0`) 및 정확도 불량 시 재측정 UX 구현
- [ ] 홈 화면 출근·퇴근 원터치 카드, 상태 표시 및 **`필요 물품 N건 · 바로 등록` 퀵카드** 구현

### Phase 4. 일일 오픈 & 관리자 일일 마감 사이클 (`M1-F3`, `M1-F4`, `M1-F6`, `M1-F9`)
- [ ] 오픈 화면 및 `openStore` Server Action 구현: 전일 마감 전달사항 고정 노출 → [전달사항 확인 완료] 체크 + **오픈 매뉴얼 체크리스트(`is_required = true` 필수 체크 강제 + `open_checklist_snapshot` 저장)** → [매장 오픈 시작하기] 활성화 (`OWNER` 미출근 시 `openStore` 내부 GPS 직접 검증 + `#오픈-마감` `STORE_OPENED` 비동기 알림 연동)
- [ ] 역할별 오픈 권한 분기 (사장: 출근 체크 없이 GPS 반경 내 오픈 가능 / 매니저: 출근 체크 후 / 크루: 당일 `is_open_shift` 오픈 담당 배정 & 출근 체크 후 홈 카드 노출)
- [ ] 이전 영업일 미마감 경고와 중복 오픈·마감 차단, 오픈 전 근태 연결 및 지난 미연결 근태 관리자 확인 구현
- [ ] 관리자 일일 마감 STEP 1: 대상 영업일 출퇴근 확인 및 시급제 기본 휴게(`default_break_minutes`, 기본 `0분`) 자동 프리필·인라인 수정(별도 클릭 없이 `close_store` 일괄 확정), 퇴근 미체크 건 빨간 배지 강조 및 마감 차단, **매니저 단독 마감 시 본인 미퇴근 상태용 `[마감 완료 시 내 퇴근 동시 체크]` 옵션(GPS 검증 + `NORMAL` 동시 기록)**, [퇴근 시간 직접 기입] 바텀시트 + `adjustAttendance` Server Action(`ADJUSTED` 감사 로그, 급여 확정 월 보정 차단 가드, `#출퇴근-근무표` `ATTENDANCE_ADJUSTED` 비동기 알림 연동), 미출근 근무 예정자용 [미근무(결근/취소) 처리] 액션 구현
- [ ] 관리자 일일 마감 STEP 2: **마감 매뉴얼 체크리스트(`is_required = true` 필수 체크 강제 + `close_checklist_snapshot` 저장)** 확인 + 내일 오픈 전달사항 입력 또는 [전달할 특이사항 없음] 원터치 체크 → `closeStore` Server Action(`close_store` RPC로 시급제 `break_minutes` 일괄 확정 + `CLOSED` 종결, 자정 경과 새벽 마감 포함, `#오픈-마감` `STORE_CLOSED` 비동기 알림에 미처리 필요 물품 건수 요약 포함)

### Phase 5. 근무표·대타 결재 & 맞춤형 급여 정산 (`M1-F5`, `M1-F6`)
- [ ] 근무표 캘린더/리스트 조회·관리(`createShift`/`updateShift`/`deleteShift`, `is_open_shift` 오픈 담당 표시) 및 크루 대타·근무 시간 변경 요청(`requestShiftChange` Server Action + 자기 자신·퇴사자·과거/마감일 가드, `#출퇴근-근무표` `SHIFT_REQUESTED` 비동기 알림 연동)
- [ ] 사장·매니저 원터치 대타·변경 결재(`reviewShift` Server Action + `review_shift` RPC로 대타 담당자·변경 시각 원자 반영, `#출퇴근-근무표` `SHIFT_REVIEWED` 비동기 알림 연동)
- [ ] 기존 영업일 기준 월별 내부 정산 계산. 월중 퇴사자와 근태 0건인 월급제 지급 대상 포함. 시급은 근무일에 유효한 단가와 실제 휴게를 반영해 월 합계에서 절사
- [ ] 사장님 `[선택한 월 급여 확정]`에 미마감·미해결 근태·급여 조건 누락 검증, 월 확정·직원별 스냅샷의 원자적 생성 및 확정 월 잠금 적용

- [ ] 오전 6시 경계, 새벽 퇴근·마감, 월중 퇴사·시급 변경, 급여 확정과 보정의 동시 요청, 사장 세션의 직접 쓰기 거부 검증. [M1 인수 시나리오](milestones/m1/trd.md#51-영업일급여쓰기-권한-인수-시나리오)

### Phase 6. 매장 허브(`M1-F8`~`M1-F10`), 개발자 문의(`M1-F7`), 관리 탭(`/admin`), Keep-Alive & 현장 검증
- [ ] `[매장]` 허브 탭(`/store/*`) 상단 3분할 세그먼트(**`레시피`** | **`매뉴얼`** | **`필요 물품`**) 구현:
  - **레시피 (`/store/recipes`):** 카테고리(`전체`/`주류`/`음식`) 필터·검색, `OWNER` 전용 등록·수정·삭제(`recipe-images` 고유 UUID 직통 업로드·교체 시 이전 파일 정리), 정형 재료 리스트(`jsonb`, 빈 값 허용) 및 설명 고대비 다크 UI
  - **매뉴얼 (`/store/manuals`):** `오픈 매뉴얼` / `마감 매뉴얼` 구분 열람, `OWNER` 전용 항목 등록·수정·삭제·순서/필수 여부(`is_required`) 설정 및 참고 사진(`manual-images` 고유 UUID 직통 업로드·정리)
  - **필요 물품 (`/store/supplies`):** 전 직원 빠른 등록(물품명·수량 메모·보통/긴급), `긴급(URGENT)` 등록 시 `#오픈-마감` 비동기 알림(`SUPPLY_URGENT_REQUESTED`), `OWNER`/`MANAGER` 원터치 `[구매 완료]` 처리 및 완료 이력 분리(기본 접힘·최근 30일/30건 페이징)
- [ ] 전 직원 공통 `[개발자 문의하기]` 화면(`/support`) 및 `createSupportInquiry` Server Action 구현: 4유형(`BUG`/`FEATURE`/`HOWTO`/`URGENT`) 선택, 자동 진단 메타 수집, 클라이언트 리사이즈 후 Supabase Storage 직통 업로드(고유 UUID 경로) + `screenshot_path` 저장 + `#개발자-문의` 비동기 알림(앱 내 상세 링크 `/support/<id>` 포함, `URGENT` 시 개발자 멘션)
- [ ] 앱 내 `[내 문의 내역]` 및 상세 화면(`/support/<id>`) 처리 상태(`OPEN`/`IN_PROGRESS`/`RESOLVED`)·답변 메모·신선한 Signed URL 이미지 열람 구현 (`OWNER`는 전체 문의 조회·`updateInquiryStatus` 갱신)
- [ ] `POST /api/cron/daily-sync` Route Handler (`X-Cron-Secret` 검증 + Supabase Keep-Alive 쿼리) 구현 및 GitHub Actions 스케줄 검증
- [ ] `/admin` 3대 서브 섹션 완성: 직원·초대 코드 관리(입·퇴사일과 급여 조건 적용일 관리, 초대 코드 재발급, 퇴사 비활성화 + `OWNER` 본인 비활성화 자폭 차단) / 월말 급여 정산 & 확정(조정 금액·메모 포함) / 매장 기본 설정([현재 내 위치로 매장 좌표 설정], GPS 허용 반경 30~50m 슬라이더)
- [ ] 송리단길 매장 실기기 테스트 (Cloudflare `dev` 배포 환경): iOS/Android PWA 설치, 실내 GPS 30~50m 정확도, 카카오 로그인·새벽 마감(매니저 단독 마감 동시 퇴근 포함)·매장 허브(레시피·매뉴얼·필요 물품)·`after()` 기반 디스코드 9종 알림(`#출퇴근-근무표`, `#오픈-마감`, `#개발자-문의`) 및 장애 비차단 실검증
- [ ] `prod` 배포, Day-0 `OWNER` 선물 초대 코드 시딩 및 [`context.md`](context.md#8-소유권-무중단-이관-runbook) 기준 소유권 이관 준비 완료

---

## 3. 향후 마일스톤 착수 체크리스트 (요약)

### M1.5 — Bot Add-on *(선택 확장: 상주 AI 봇 연결 시)*
- [ ] 정규화 Read-Only Views 5종 마이그레이션 (`v_bot_attendance_logs`, `v_bot_shifts`, `v_bot_daily_operations`, `v_bot_support_inquiries`, `v_bot_store_diagnostics` + `REVOKE ALL` 잠금)
- [ ] Next.js Route Handler `POST /api/bot-query` 구현 (`X-Bot-Query-Token` 봇별 스코프 검증, Allowlist 읽기 액션, `statement_timeout = 3s`, 임의 SQL·쓰기 0%)
- [ ] [`docs/bots/README.md`](bots/README.md) 체크리스트 기준 Orca Bot / OpenClaw 3봇(`서포트봇`·`근태봇`·`운영봇`) 페르소나 연동

### M2 — 일일 마감 고도화 (매출·재고 실사)
- [ ] M1 현장 운영 피드백 수렴 및 [`milestones/m2/prd.md`](milestones/m2/prd.md) 상세화
- [ ] `inventory_items`, `daily_sales_logs`, `daily_inventory_counts` 마이그레이션, 마감 스텝 통합, `v_bot_daily_operations` 및 `#오픈-마감` 마감 알림 매출·재고 요약 확장

### M3 — 발주·매입 관리
- [ ] 친구와 실제 거래처 발주 방식 확인 후 [`milestones/m3/prd.md`](milestones/m3/prd.md) 상세화
- [ ] `purchase_orders`, `purchase_order_items`, `purchase_price_history`, `v_bot_purchase_orders`, `v_bot_price_history` 구현, 안전재고 초안·단가 상승 배지 및 `#발주-매입` 발주봇(`/api/bot-query` `ORDERS` 스코프, 선택적 `/api/discord/interactions`) 연동

### M4 — 경영 대시보드·세무 자동화
- [ ] [`milestones/m4/prd.md`](milestones/m4/prd.md) 및 [`milestones/m4/trd.md`](milestones/m4/trd.md) 상세화
- [ ] 고정비 템플릿, 영수증 Storage + `POST /api/receipts/parse` (Gemini 429 수동 폴백), 집계 View 5종, 앱 내 경영 대시보드, `/api/cron/daily-sync` 구글 시트 단방향 동기화 통합 및 `#경영-세무` 세무봇(Google Sheets 물리 분리 Read Store) 연동
