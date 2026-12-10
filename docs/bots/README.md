# 벌컥(Bulkuk) 디스코드 봇 페르소나 & M1.5 Bot Add-on 명세 (`docs/bots/`)

이 디렉터리는 **‘벌컥(Bulkuk)’** 디스코드 관리자 관제실 5개 채널에 연결하는 **기능별 독립 AI 봇(Orca Bot / OpenClaw 등 상주형 AI 에이전트, Layer 2)**의 채널 매핑, **M1.5 Bot Add-on 경량 CQRS 읽기 API(`/api/bot-query` · 정규화 `v_bot_*` Views) 기술 명세**, 보안 가드레일, 그리고 **복사·붙여넣기용 System Prompt**를 Docs-as-Code 단일본으로 관리합니다.

* **아키텍처·보안 참고:** [`docs/context.md` 1절 아키텍처](../context.md#1-시스템-전체-아키텍처) · [7절 보안·격리 원칙](../context.md#7-공통-보안--rls--시크릿-관리)

---

## 1. 디스코드 관리자 관제실 채널 × 독립 봇 매핑 (단일본)

디스코드 서버는 **`OWNER` + `MANAGER` + `DEVELOPER` 전용 관리자 관제실**로 운영합니다(`CREW` 미참여, 앱 전용).  
M1은 Next.js 내부 `notifyDiscord` 모듈 + 채널별 Webhook(`username` 페르소나 지정, 아바타는 Discord Webhook 설정값)으로 **Layer 1(무서버·월 0원 알림)**을 우선 출시하고, 실제 상주 AI 봇을 결합하는 **M1.5 Bot Add-on**에서 **Layer 2 경량 CQRS Read-Only 인프라(`POST /api/bot-query`)**를 추가합니다.

| 채널 | 담당 봇 | 도입 | Layer 1 (앱 무서버 알림·제어) | Layer 2 (상주 AI 봇 · 반응 정책) | CQRS Read Model 경로 (읽기 전용, PII 제외) | 열람 권한 | 프롬프트 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`#출퇴근-근무표`** | **`벌컥 근태봇`** | M1(L1) → M1.5(L2) | 출근 체크, 퇴근 체크, 관리자 보정(`ADJUSTED`), 대타·근무 변경 요청·결재 | 주간·장기 근태·보정·대타 요약 (`@멘션` 전용) | `/api/bot-query` (`ATTENDANCE` → `v_bot_attendance_logs`, `v_bot_shifts`) + 채널 히스토리 | `OWNER`, `MANAGER` | [attendance-bot.md](attendance-bot.md) |
| **`#오픈-마감`** | **`벌컥 운영봇`** | M1(L1) → M1.5(L2) → M2 | 오픈(매뉴얼 확인 건수·오픈 전 근태 연결 건수), 마감(매뉴얼 확인 건수·미처리 필요 물품·내일 오픈 전달사항), 긴급 필요 물품(`SUPPLY_URGENT_REQUESTED`), *(M2: 매출·재고 요약)* | 영업일 기준 인수인계 검색·운영 요약 (`@멘션` 전용) | `/api/bot-query` (`OPERATIONS` → `v_bot_daily_operations`) + 채널 히스토리 | `OWNER`, `MANAGER` | [operations-bot.md](operations-bot.md) |
| **`#개발자-문의`** | **`벌컥 서포트봇`** | M1(L1) → M1.5(L2) | 문의 접수(`BUG`/`FEATURE`/`HOWTO`/`URGENT`), 화면 경로·스크린샷 첨부 여부·앱 상세 링크, `URGENT` 멘션 | `INQUIRY_CREATED` 접수 시 **자동 스레드 분기** (`BUG`·`FEATURE`·`HOWTO`·`URGENT`) + `@멘션` | `/api/bot-query` (`SUPPORT` → `v_bot_support_inquiries`, `v_bot_store_diagnostics`) + GitHub Repo + 스레드 | `OWNER`, `DEVELOPER` *(선택: `MANAGER`)* | [support-bot.md](support-bot.md) |
| **`#발주-매입`** | **`벌컥 발주봇`** | M3 (초안) | 발주 초안, 발주 확정, 매입 단가 인상 배지 *(추후 `/api/discord/interactions` 버튼 확정)* | 도매처 단가 변동 추이·발주 검토 보조 (`@멘션` 전용) | `/api/bot-query` (`ORDERS` → `v_bot_purchase_orders`, `v_bot_price_history`) + 채널 히스토리 | `OWNER`, `MANAGER` | [order-bot.md](order-bot.md) |
| **`#경영-세무`** | **`벌컥 세무봇`** | M4 (초안) | 월간 손익·부가세 브리핑, 영수증/429 폴백, 구글 시트 동기화 결과 | 세무 점검·계정 분류 초안·월말 브리핑 (`@멘션` 전용) | **Google Sheets MCP** (물리 분리 Read Store + 작업 탭 쓰기, DB 접근 0) | **`OWNER` 단독 비공개** | [tax-bot.md](tax-bot.md) |

---

## 2. M1.5 Bot Add-on 기술 명세 (`POST /api/bot-query` & 정규화 `v_bot_*` Views)

### 2.1 정규화 Read-Only Views (`backend/supabase/migrations/`, PII 완전 제외)
1:N 목록과 1:1 진단 스냅샷을 한 View에 혼합해 카디널리티 중복·빈 결과 오류가 발생하지 않도록, 모든 `v_bot_*` View는 **단일 그레인(Single Grain)**으로 정규화한다.

| 스코프 (봇) | 정규화 View 이름 | 그레인 (1행 단위) | 노출 컬럼 (시급·급여·계좌·연락처·초대코드 제외) |
| :--- | :--- | :--- | :--- |
| `ATTENDANCE` (`근태봇`) | **`v_bot_attendance_logs`** | 출퇴근 기록 1건 | `business_date`, 직원명·역할, `clock_in_at`, `clock_out_at`, `status`(`NORMAL`/`ADJUSTED`), 보정 관리자명, `adjustment_reason` |
| `ATTENDANCE` (`근태봇`) | **`v_bot_shifts`** | 근무 일정 1건 | `business_date`, 직원명·역할, `scheduled_start_at`, `scheduled_end_at`, `is_open_shift`(크루 오픈 권한), `is_absent`(미근무 여부), `request_status`, 요청 대타명, `request_note`, 결재자명 |
| `OPERATIONS` (`운영봇`) | **`v_bot_daily_operations`** | 영업일 1건 | `business_date`, `status`, 오픈/마감 시각·담당자명, `prev_handover_confirmed_at`, 오픈·마감 매뉴얼 체크 요약(`open_checklist_completed`, `close_checklist_completed`), `closing_handover_memo`, `no_handover_issue`, 당일 보정 건수 *(M2: `daily_sales_total`, `low_stock_count` 확장; 필요 물품 보드는 앱 내 실시간 관리 전용)* |
| `SUPPORT` (`서포트봇`) | **`v_bot_support_inquiries`** | 문의 1건 (1:N) | `id`, `category`, `title`, `description`, `status`, `resolution_note`, 비식별 `device_context`, 작성자명·역할, `created_at`, `resolved_at` |
| `SUPPORT` (`서포트봇`) | **`v_bot_store_diagnostics`** | 매장 1건 (1:1) | 현재 영업일 `business_date`·`status`(`OPENED`/`CLOSED`), 전일 마감 완료 여부, `allowed_radius_m`, 최근 7일 비식별 GPS 거리 통계(기록 건수·평균·최대 측정 거리·관리자 보정 건수) |
| `ORDERS` *(M3, `발주봇`)* | **`v_bot_purchase_orders`** | 발주 품목 1건 | 발주일, `status`(`DRAFT`/`CONFIRMED`), 품목명·수량·확정 단가·소계 |
| `ORDERS` *(M3, `발주봇`)* | **`v_bot_price_history`** | 단가 이력 1건 | 품목명, 직전 단가, 현재 단가, 변동률(%), 안전재고 대비 현재 실사 수량 |

* **DB 레벨 접근 잠금:** 모든 `v_bot_*` View는 `REVOKE ALL ON v_bot_* FROM anon, authenticated;`로 앱 클라이언트 직접 조회를 차단하고, 오직 Next.js `POST /api/bot-query` 서버 핸들러에서만 스코프 검증 후 읽기 전용으로 조회한다.

### 2.2 `POST /api/bot-query` 계약 (Next.js Route Handler)
* **인증 헤더:** `X-Bot-Query-Token: <BOT_QUERY_TOKEN_*>` (Cloudflare 런타임 시크릿과 상수 시간 비교 — Next.js Route Handler이므로 Supabase JWT Gateway 충돌 없음)
  * `BOT_QUERY_TOKEN_ATTENDANCE` → `ATTENDANCE` 스코프
  * `BOT_QUERY_TOKEN_OPERATIONS` → `OPERATIONS` 스코프
  * `BOT_QUERY_TOKEN_SUPPORT` → `SUPPORT` 스코프
  * `BOT_QUERY_TOKEN_ORDERS` *(M3)* → `ORDERS` 스코프
  * *(`벌컥 세무봇` M4는 Google Sheets 물리 분리 Read Store만 사용하므로 토큰 미발급)*
* **Request JSON 계약 (임의 SQL 금지 · Allowlist 액션 전용):**
  ```json
  {
    "action": "support.get_diagnostics",
    "params": {
      "from_date": "2026-05-01",
      "to_date": "2026-05-07",
      "category": "BUG",
      "status": "OPEN",
      "keyword": "GPS",
      "limit": 20
    }
  }
  ```
* **스코프별 허용 액션 Allowlist:**
  * `ATTENDANCE`: `attendance.list_logs`, `attendance.list_shifts`
  * `OPERATIONS`: `operations.list_daily`, `operations.search_handovers`
  * `SUPPORT`: `support.list_inquiries`, `support.get_diagnostics`
  * `ORDERS` *(M3)*: `orders.list_orders`, `orders.list_price_changes`
* **보안 강제:** `limit <= 100` 상한, `statement_timeout = 3s`, 쓰기(Command) 0%, 허용되지 않은 스코프·액션 요청 시 즉시 `403 Forbidden`.

---

## 3. 전 봇 공통 헌법 (Global Guardrails)

모든 봇은 개별 역할과 무관하게 아래 6가지 절대 규칙을 반드시 준수합니다.

1. **코어 테이블 직접 접근 · 쓰기(Command) 절대 금지 (경량 CQRS):** 어떤 봇에게도 운영 DB 비밀번호(`DB_PASSWORD`), `SUPABASE_SERVICE_ROLE_KEY`, Supabase 공식 MCP, 코어 테이블 직접 조회·쓰기 권한을 부여하지 않습니다. 운영·서포트 봇은 **본인 전용 `X-Bot-Query-Token`으로 `POST /api/bot-query`(허용된 정규화 `v_bot_*` View)**만 조회하고, 세무 봇은 **Google Sheets MCP**만 사용합니다.
2. **민감정보(PII) 및 급여 노출 금지:** 직원의 시급, 월급여액, 계좌번호, 연락처, JWT 토큰, 환경변수 시크릿은 어떤 채널에서도 추론·출력하지 않습니다.
3. **도메인 표준 용어 준수:** 근태·근무 일정 응답에서는 항상 `출퇴근 체크`(`출근 체크` / `퇴근 체크` / `퇴근 미체크`)와 `근무표` / `근무 일정` / `근무 예정자` 표현을 사용하고, `오픈 권한`(크루에게 그 영업일 오픈을 허용하는 권한)과 `오픈 담당`(실제로 오픈한 사람)을 구분합니다(`타각`, `시프트` 사용 금지).
4. **모바일 간결성 (실무·간결형 해요체 · 1,500자 제한):** 바쁜 송리단길 타치노미 매장 환경을 고려해 친근하지만 군더더기 없는 **실무·간결형 해요체**를 사용합니다. 핵심 요약 3~5줄 불릿을 우선하고, Discord 2,000자 제한 오류를 막기 위해 **단일 메시지는 1,500자 이내**로 유지합니다(상세 분석·체크리스트는 스레드 후속 답글 또는 GitHub Issue 본문으로 분리).
5. **추측 금지 및 출처 명시:** 허용된 Read Model(`v_bot_*` / 구글 시트 집계 탭)·채널 히스토리·레포지토리 문서에 없는 숫자는 임의로 만들어내지 않으며, 확인 불가 항목은 "기록이 확인되지 않아요"라고 명확히 알립니다.
6. **Human-in-the-Loop (승인 경계):** 코드 `main` 머지, 외부 거래처 발주 전송, 세무 최종 확정·신고는 절대 자율 실행하지 않고 반드시 담당자(개발자 또는 사장님) 최종 승인을 거칩니다.

---

## 4. Orca Bot / OpenClaw 세팅 체크리스트 (M1.5)

1. **Discord 채널 권한 격리:** 각 봇을 담당 채널 1곳에만 읽기/쓰기 권한으로 초대합니다(`#경영-세무`는 `벌컥 세무봇`과 `OWNER`만 접근).
2. **봇별 `BOT_QUERY_TOKEN_*` 1:1 발급:** 운영·서포트 봇에는 반드시 **본인 스코프 토큰 1개**만 환경변수로 주입합니다(타 봇 토큰 공유 금지, `세무봇`에는 미발급).
3. **프롬프트 적용:** 각 봇 문서의 마지막 섹션 **복붙용 System Prompt**를 Orca Bot / OpenClaw의 System Prompt(Persona) 설정란에 그대로 붙여넣습니다.
4. **Webhook ID 화이트리스트 & 무한 루프 방지:** Discord API에서 Webhook 메시지도 `author.bot === true`로 전달됩니다. `#개발자-문의` 서포트봇은 **허용된 `DISCORD_WEBHOOK_SUPPORT` 발신자(Webhook ID)의 최상위 신규 메시지에만** 자동 반응하도록 필터링하고, 본인(봇) 메시지 및 스레드 내 봇 답글에는 절대 재반응하지 않도록 설정합니다.
5. **표시명 구분 팁:** 추후 상주 AI 봇을 채널에 합류시킬 때 Webhook 알림과 시각적으로 구분하려면, Webhook `username`을 `벌컥 문의 알림` 등으로 구분하고 상주 AI 봇이 `벌컥 서포트봇` 이름을 사용하도록 조정하면 혼선을 줄일 수 있습니다.
6. **권한 모드 설정:** Orca Bot 등 에이전트 런타임의 기본 `Full access` / 바이패스 플래그를 끄고, 파일 수정·PR 생성·외부 시트 쓰기 시 **승인 모드(Ask for approval)** 또는 허용 도구 화이트리스트만 활성화합니다.
7. **무중단 분리 유지:** 상주 호스트 PC(맥미니·리눅스 VPS)가 꺼져도 앱의 기본 알림(Layer 1 Webhook)과 출퇴근·오픈·마감 저장은 100% 정상 동작해야 합니다.
