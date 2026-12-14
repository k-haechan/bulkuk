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

> **구현 상태:** M1.5 View 5종·읽기 함수 6종·API가 구현되어 있습니다([ADR-0025](../adr/0025-봇-조회-api-매장-고정과-자유-문구-가림.md)). 실제 봇 연결(토큰 발급·Cloudflare 등록·봇 호스트 설정)은 4절 체크리스트로 진행합니다. `ORDERS` 스코프는 M3에서 추가합니다.

### 2.1 정규화 Read-Only Views (`backend/supabase/migrations/`, PII 완전 제외)
1:N 목록과 1:1 진단 스냅샷을 한 View에 혼합해 카디널리티 중복·빈 결과 오류가 발생하지 않도록, 모든 `v_bot_*` View는 **단일 그레인(Single Grain)**으로 정규화한다. 모든 View는 매장 필터용 `store_id`를 갖지만 API 응답에는 싣지 않는다.

| 스코프 (봇) | 정규화 View 이름 | 그레인 (1행 단위) | 노출 컬럼 (시급·급여·계좌·연락처·좌표·초대코드·내부 식별자 제외) |
| :--- | :--- | :--- | :--- |
| `ATTENDANCE` (`근태봇`) | **`v_bot_attendance_logs`** | 출퇴근 기록 1건 | `business_date`, `staff_name`, `staff_role`, `clock_in_at`, `clock_out_at`, `status`(`NORMAL`/`ADJUSTED`), `no_open_resolution`(영업일 없이 남은 기록의 처리 결과 `WORKED`/`VOID`), `adjusted_by_name`, `adjusted_at`, `adjustment_reason` |
| `ATTENDANCE` (`근태봇`) | **`v_bot_shifts`** | 근무 일정 1건 | `business_date`, `staff_name`, `staff_role`, `scheduled_start_at`, `scheduled_end_at`, `is_open_shift`(크루 오픈 권한), `is_absent`(미근무 여부), `absent_note`, `request_status`, `requested_substitute_name`, `request_note`, `reviewed_by_name`, `reviewed_at` |
| `OPERATIONS` (`운영봇`) | **`v_bot_daily_operations`** | 영업일 1건 | `business_date`, `status`, `opened_at`, `opened_by_name`(오픈 담당), `closed_at`, `closed_by_name`, `prev_handover_confirmed_at`, 오픈·마감 매뉴얼 체크 요약(`open_checklist_total`, `open_checklist_checked`, `open_checklist_completed`, `close_checklist_total`, `close_checklist_checked`, `close_checklist_completed` — 마감 체크 3개 값은 마감한 영업일(`CLOSED`)에만 있고, 아직 열려 있는 영업일은 `null`), `closing_handover_memo`, `no_handover_issue`, `adjusted_attendance_count`(당일 보정 건수) *(M2: `daily_sales_total`, `low_stock_count` 확장; 필요 물품 보드는 앱 내 실시간 관리 전용)* |
| `SUPPORT` (`서포트봇`) | **`v_bot_support_inquiries`** | 문의 1건 (1:N) | `id`, `category`, `title`, `description`, `status`, `resolution_note`, 비식별 `device_context`, `has_screenshot`, `reporter_name`, `reporter_role`, `created_at`, `resolved_at` |
| `SUPPORT` (`서포트봇`) | **`v_bot_store_diagnostics`** | 매장 1건 (1:1) | `today_business_date`(서버 시각의 영업일), `business_date`·`status`(열려 있는 영업일, 없으면 가장 최근 영업일의 `OPENED`/`CLOSED`), `previous_day_closed`(오늘보다 앞선 영업일이 열린 채 남아 있지 않은지), `allowed_radius_m`, 최근 7영업일 비식별 GPS 거리 통계(`gps_record_count`, `gps_avg_distance_m`, `gps_max_distance_m`, `adjusted_attendance_count`) |
| `ORDERS` *(M3, `발주봇`)* | **`v_bot_purchase_orders`** | 발주 품목 1건 | 발주일, `status`(`DRAFT`/`CONFIRMED`), 품목명·수량·확정 단가·소계 |
| `ORDERS` *(M3, `발주봇`)* | **`v_bot_price_history`** | 단가 이력 1건 | 품목명, 직전 단가, 현재 단가, 변동률(%), 안전재고 대비 현재 실사 수량 |

* **매뉴얼 체크 요약:** 체크리스트 항목 제목은 싣지 않는다. `*_total`은 항목 수, `*_checked`는 체크한 항목 수, `*_completed`는 필수 항목을 모두 체크했는지다(필수 항목이 없으면 `true`).
* **기기 정보(`device_context`):** `routePath`, `viewport`, `platform`, `appMode` 네 키만 싣는다. 값마다 허용 목록이나 고정 형식을 통과한 것만 싣고, 통과하지 못한 값은 버린다(글자 종류만 맞춘 자유 입력은 남지 않는다).
  * `routePath`: 쿼리 문자열과 해시를 버리고, **앱 화면 이름으로 등록된 구간**(`admin`, `auth`, `close`, `inactive`, `manuals`, `operations`, `payroll`, `recipes`, `shifts`, `store`, `supplies`, `support`)만 남긴다. 그 밖의 구간(문의 번호, 코드, 직접 적은 글자)은 모두 `:id`로 바꾼다(예: `/support/<번호>?code=…` → `/support/:id`). 화면을 새로 추가하면 `bot_safe_route_path`의 목록에 넣는다. 넣지 않으면 `:id`로 보일 뿐 값이 새지는 않는다.
  * `viewport`: `가로x세로` 숫자 형식(`390x844`)일 때만.
  * `platform`: 브라우저가 알려 주는 값의 형태(`iPhone`, `iPad`, `iPod`, `MacIntel`, `Win32`, `Win64`, `Android`, `Linux`, `Linux armv8l` 등)일 때만.
  * `appMode`: `standalone`/`browser`일 때만.
* **DB 레벨 접근 잠금:** 모든 `v_bot_*` View는 `security_invoker = true`로 만들고, `REVOKE ALL ON v_bot_* FROM PUBLIC, anon, authenticated, service_role;` 뒤에 `service_role`에 `SELECT`만 다시 준다. 스키마 기본 권한(`ALTER DEFAULT PRIVILEGES`)이 무엇이든 앱 클라이언트는 조회할 수 없고, 서버 역할도 View에 쓸 수 없다.
* **읽기 함수 6종 (허용 액션과 1:1):** API는 View를 직접 읽지 않고 아래 함수만 호출한다. 모두 `SECURITY DEFINER STABLE SET search_path = public SET statement_timeout = '3s'`이고 `EXECUTE`는 `service_role`에만 있다. `STABLE`이라 쓰기 문장을 실행할 수 없다. 첫 인자 `p_store_id`는 필수이며 `NULL`이면 `BOT_STORE_REQUIRED`로 거부한다.

  | 액션 | 읽기 함수 | 정렬 |
  | :--- | :--- | :--- |
  | `attendance.list_logs` | `bot_attendance_list_logs(p_store_id, p_from, p_to, p_limit)` | 영업일 최신순 → 출근 시각 최신순 |
  | `attendance.list_shifts` | `bot_attendance_list_shifts(p_store_id, p_from, p_to, p_limit)` | 오늘 영업일에 가까운 날짜순(같은 거리면 다가올 날짜 먼저) → 시작 시각 이른 순 |
  | `operations.list_daily` | `bot_operations_list_daily(p_store_id, p_from, p_to, p_limit)` | 영업일 최신순 |
  | `operations.search_handovers` | `bot_operations_search_handovers(p_store_id, p_from, p_to, p_keyword, p_limit)` | 영업일 최신순 (전달사항이 있는 영업일만) |
  | `support.list_inquiries` | `bot_support_list_inquiries(p_store_id, p_from, p_to, p_category, p_status, p_keyword, p_limit)` | 접수 시각 최신순 |
  | `support.get_diagnostics` | `bot_support_get_diagnostics(p_store_id)` | 매장 1건 |

### 2.2 `POST /api/bot-query` 계약 (Next.js Route Handler)
* **인증 헤더:** `X-Bot-Query-Token: <BOT_QUERY_TOKEN_*>` (Cloudflare 런타임 시크릿과 상수 시간 비교 — Next.js Route Handler이므로 Supabase JWT Gateway 충돌 없음)
  * `BOT_QUERY_TOKEN_ATTENDANCE` → `ATTENDANCE` 스코프
  * `BOT_QUERY_TOKEN_OPERATIONS` → `OPERATIONS` 스코프
  * `BOT_QUERY_TOKEN_SUPPORT` → `SUPPORT` 스코프
  * `BOT_QUERY_TOKEN_ORDERS` *(M3)* → `ORDERS` 스코프
  * *(`벌컥 세무봇` M4는 Google Sheets 물리 분리 Read Store만 사용하므로 토큰 미발급)*
* **서버 설정 (요청으로 바꿀 수 없음):**
  * `BOT_QUERY_STORE_ID` — 봇이 조회할 매장의 `stores.id`(UUID). 모든 조회에 이 매장만 묶는다. 요청 본문의 `store_id`는 받지 않는다.
  * 토큰은 32자 이상이어야 하고 스코프끼리 같은 값을 쓸 수 없다. 매장 식별자가 없거나 형식이 틀리거나, 토큰이 하나도 없거나, 짧거나, 겹치면 **엔드포인트 전체가 `503`으로 닫힌다**. 등록하지 않은 스코프의 봇만 `401`을 받고 나머지 봇은 정상 동작한다.
* **Request JSON 계약 (임의 SQL 금지 · Allowlist 액션 전용):** 본문은 `action`(필수)과 `params`(선택) 두 키만 허용하며 4,096바이트 이하여야 한다.
  ```json
  {
    "action": "support.list_inquiries",
    "params": {
      "from_date": "2026-12-01",
      "to_date": "2026-12-07",
      "category": "BUG",
      "status": "OPEN",
      "keyword": "GPS",
      "limit": 20
    }
  }
  ```
* **스코프별 허용 액션 Allowlist와 파라미터:** 액션이 받지 않는 키를 보내면 `400`이다.

  | 스코프 | 액션 | `params` | 기간 생략 시 기본값 |
  | :--- | :--- | :--- | :--- |
  | `ATTENDANCE` | `attendance.list_logs` | `from_date`, `to_date`, `limit` | 오늘 영업일까지 최근 7영업일 |
  | `ATTENDANCE` | `attendance.list_shifts` | `from_date`, `to_date`, `limit` | 최근 7영업일 + 앞으로 7일 |
  | `OPERATIONS` | `operations.list_daily` | `from_date`, `to_date`, `limit` | 오늘 영업일까지 최근 7영업일 |
  | `OPERATIONS` | `operations.search_handovers` | `from_date`, `to_date`, `keyword`, `limit` | 오늘 영업일까지 최근 90영업일 |
  | `SUPPORT` | `support.list_inquiries` | `from_date`, `to_date`, `category`, `status`, `keyword`, `limit` | 오늘까지 최근 90일 (접수 시각의 한국 날짜) |
  | `SUPPORT` | `support.get_diagnostics` | 없음 | 해당 없음 |
  | `ORDERS` *(M3)* | `orders.list_orders`, `orders.list_price_changes` | M3에서 정의 | — |

  * `from_date`·`to_date`: 실제 달력 날짜인 `YYYY-MM-DD`. 영업일(`business_date`, 오전 06:00 KST 경계) 기준이며 두 날짜 간격은 최대 92일이다. `support.list_inquiries`만 문의 접수 시각의 한국 달력 날짜(자정 경계) 기준이고, 기간을 생략했을 때의 "오늘"도 같은 기준으로 잡는다. 하나만 보내면 보낸 날짜에 기본 기간 길이를 붙인다.
  * `limit`: 정수 1~100(기본 20). 100을 넘으면 `400`이다. 서버는 뒤에 더 있는지 확인하려고 DB 함수에 `limit + 1`건을 요청한 뒤 한 건을 잘라 내며, DB 함수도 1~101로 다시 고정한다.
  * `keyword`: 1~50자. 대소문자를 구분하지 않고, `%`·`_`는 글자 그대로 찾는다. 가림 처리가 끝난 문구에서 찾으므로 가려진 값은 검색어로도 확인할 수 없다. 검색어의 전각 숫자·구분 기호는 저장 문구와 같은 방식으로 반각으로 바꿔 찾는다(`케그 ３통`과 `케그 3통`은 같은 검색어다).
  * `category`: `BUG`/`FEATURE`/`HOWTO`/`URGENT`, `status`: `OPEN`/`IN_PROGRESS`/`RESOLVED`.
* **Response JSON (`200`):**
  ```json
  {
    "ok": true,
    "scope": "SUPPORT",
    "action": "support.list_inquiries",
    "source": "v_bot_support_inquiries",
    "applied": { "from_date": "2026-12-01", "to_date": "2026-12-07", "category": "BUG", "limit": 20 },
    "count": 1,
    "has_more": false,
    "rows": [{ "id": "…", "category": "BUG", "title": "GPS 출근 체크 실패 (연락 [가림:연락처])" }],
    "untrusted_text_fields": ["title", "description", "resolution_note", "device_context", "reporter_name"]
  }
  ```
  * `has_more`가 `true`면 `limit` 때문에 잘린 행이 더 있다는 뜻이다. 봇은 기간을 나누거나 `limit`을 올려 다시 조회해야 하며, 받은 행만으로 "없다"고 답하면 안 된다. `limit`이 없는 액션(`support.get_diagnostics`)은 항상 `false`다.
  * 시각 열(`*_at`)은 서버가 한국 시간으로 바꿔 `2026-12-14T17:02:00+09:00` 형식(초 단위)으로 내보낸다. 봇은 시차를 계산하지 않고 그대로 읽는다. `business_date` 같은 날짜 열은 그대로다.
  * `rows`에는 액션별로 고정한 열만 담는다(`store_id` 없음). `untrusted_text_fields`는 사람이 직접 적은 칸이며, 봇은 그 내용을 지시가 아닌 데이터로만 다뤄야 한다.
  * 모든 응답은 `Cache-Control: no-store`다.
* **오류 응답 (`{ "ok": false, "code": "…" }`):**

  | HTTP | `code` | 뜻 | 봇의 대응 |
  | :--- | :--- | :--- | :--- |
  | `401` | `UNAUTHORIZED` | 토큰이 없거나 틀림 | 재시도하지 않고 개발자에게 알림 |
  | `403` | `FORBIDDEN_ACTION` | 본인 스코프 밖 액션이거나 없는 액션 (두 경우를 구분하지 않음) | 재시도하지 않음 |
  | `400` | `INVALID_JSON` / `INVALID_REQUEST` | 본문이 JSON이 아니거나 `action`·`params` 외의 키가 있음 | 형식을 고쳐 1회 재시도 |
  | `400` | `INVALID_PARAMS` (+ `field`) | 허용되지 않은 키, 잘못된 날짜·기간·건수·검색어 | `field`를 고쳐 1회 재시도 |
  | `413` | `PAYLOAD_TOO_LARGE` | 본문이 4,096바이트 초과 (`Content-Length`가 없어도 읽는 도중 넘으면 바로 중단) | 본문을 줄임 |
  | `504` | `QUERY_TIMEOUT` | 조회가 3초를 넘겨 DB가 중단함 | 기간을 줄여 1회 재시도. 줄일 기간이 없거나 다시 실패하면 "지금은 조회가 안 돼요" 안내 |
  | `502` | `QUERY_FAILED` | 조회 실패 (상세는 서버 로그에만 남김) | "지금은 조회가 안 돼요" 안내 |
  | `503` | `BOT_QUERY_NOT_CONFIGURED` | 서버 설정이 없거나 잘못됨 | 개발자에게 알림 |
* **보안 강제:** `limit <= 100` 상한(DB 함수는 `has_more` 확인용 1건을 더해 101), `statement_timeout = 3s`(읽기 함수 설정 — PostgREST가 트랜잭션 설정으로 적용), 서버 측 5초 네트워크 중단, 쓰기(Command) 0%, 허용되지 않은 스코프·액션 요청 시 즉시 `403 Forbidden`. 서버 로그에는 액션 이름과 오류 코드만 남기고 토큰·매장 식별자·조회 결과는 남기지 않는다.

### 2.3 자유 문구 가림과 한계
급여·연락처·계좌·출퇴근 좌표·초대 코드 열은 View에 아예 없다. 다만 사람이 직접 적는 칸(직원 이름, 보정 사유, 미근무 메모, 근무 변경 메모, 마감 전달사항, 문의 제목·본문·처리 메모)에는 민감정보가 섞여 들어올 수 있어, View가 `bot_redact_free_text`로 아래 패턴을 가린 뒤 내보낸다. 기기 정보는 가림이 아니라 2.1절의 허용 목록·고정 형식으로 거른다.

| 대상 | 가림 표시 | 예 |
| :--- | :--- | :--- |
| 휴대전화·유선 전화 (국가 번호, 붙임표·점·띄어쓰기·괄호 표기, `/`·`~`·`·` 구분 포함) | `[가림:연락처]` | `010-1234-5678`, `01012345678`, `+82 10-1234-5678`, `(010)1234-5678`, `02-345-6789`, `(02)345-6789`, `010/1234/5678`, `010~1234~5678` |
| `계좌`·`계좌번호`·`통장` 뒤의 숫자 (붙임표·띄어쓰기, `/`·`~`·`·` 구분 포함) | `[가림:계좌]` | `계좌 110-234-567890`, `계좌 110/234/567890` |
| 붙임표로 이어진 10자리 이상 숫자, 띄어 쓴 숫자 묶음 3개 이상 | `[가림:숫자]` | `123456-01-234567`, `1234 5678 9012 3456` |
| `시급`·`월급`·`월급여`·`급여`·`연봉`·`일급`·`주급`·`일당`·`수당`·`임금`의 앞뒤 12자 안에 있는 금액 (단위가 붙었거나, 쉼표로 끊었거나, 4자리 이상) | `[가림:금액]` | `시급 12,000원`, `월급 250만원`, `급여는 3000000`, `12,000원으로 시급 인상`, `시급 1만 2천원` |
| 주민등록번호 | `[가림:주민번호]` | `900101-1234567` |
| 이메일 | `[가림:이메일]` | `name@example.com` |
| JWT, `sb_secret_`·`ghp_` 등 접두어가 있는 키, 32자 이상 연속 영숫자 | `[가림:토큰]` | — |
| 디스코드 Webhook 주소 | `[가림:웹훅]` | — |
| `비밀번호`·`비번`·`password` 뒤 `:`·`=`로 이어진 값 | `[가림:비밀번호]` | `비밀번호: ****` |
| `초대 코드` 뒤의 6자리 | `[가림:코드]` | `초대 코드: AB12CD` |

전각 숫자와 전각 구분 기호(`０`~`９`, `－`, `／`, `～`, `，`, 가운뎃점 `ㆍ`)는 가리기 전에 반각으로 바꾼다. 그래서 `０１０－１２３４－５６７８`도 가려지고, 가릴 것이 없는 문구의 전각 숫자도 반각으로 나간다(`케그 ３통` → `케그 3통`).

**가리지 못하는 것 (운영으로 보완):**
* **이름·주소·풀어 쓴 문장.** 사람 이름, 주소("송파구 백제고분로 123"), 한글로 적은 숫자("공일공 일이삼사…", "시급은 만이천원"), 한 글자씩 띄어 쓴 숫자("0 1 0 1 2 3 4 …")는 패턴이 없어 그대로 나간다. 직원 이름은 명세상 노출 대상이다.
* **`계좌`·`통장` 낱말에서 멀리 있는 번호.** 낱말과 번호 사이가 12자를 넘거나 줄이 바뀌면 `/`·`~`·`·`로 끊은 번호는 가리지 않는다(예: "계좌 개설 요청 내용은 아래와 같습니다 110/234/567890"). 붙임표로 이은 10자리 이상 숫자는 낱말과 상관없이 가린다.
* **급여 낱말이 없거나 멀리 있는 금액.** "12000으로 올려 달라고 함"처럼 급여 낱말이 없거나, 낱말과 금액 사이가 12자를 넘거나 줄이 바뀌면 가리지 않는다.
* **짧은 숫자.** 9자리 이하로 붙여 쓴 숫자(생년월일 `900101`, 4자리 비밀번호 등)와 2묶음 이하로 띄어 쓴 숫자는 가리지 않는다. 날짜·시각·수량·매출 같은 운영 숫자를 지우지 않기 위한 선택이다.
* **`계좌`·`통장` 낱말 없이 `/`·`~`·`·`로 끊어 적은 계좌·카드 번호.** 이 구분 기호는 `01x`·`0xx`로 시작하는 전화번호와 `계좌`·`계좌번호`·`통장` 낱말 뒤의 숫자에만 인정한다(`국민 110/234/567890`은 가리지 않는다). 숫자 일반 규칙까지 넓히면 `2026/12/01~2026/12/07` 같은 날짜 범위가 지워지기 때문이다.
* **붙임표 주변에 공백을 넣은 긴 숫자.** 붙임표로 이어진 10자리 이상 숫자 규칙은 붙임표와 숫자가 붙어 있을 때만 적용된다. `국민 1234 - 5678 - 9012`처럼 붙임표 앞뒤에 공백이 있으면 가리지 않는다(`2026-12-01 - 2026-12-07` 같은 날짜 범위를 지우지 않기 위한 선택이다).
* **형식이 불완전한 식별자.** 최상위 도메인이 없는 메일(`kim@naver`), 메신저·SNS 아이디(`kimcrew99`, `@kim_crew`)는 가리지 않는다.
* **이미지.** 스크린샷 이미지 안의 글자는 봇에 전달되지 않는다(`has_screenshot` 여부만 전달).

**지나치게 가리는 것 (알고 감수):**
* `계좌`·`통장` 낱말 바로 뒤에 날짜·시각을 이어 적으면 그 숫자도 가려질 수 있다(예: "계좌 이체 12/05 17:30" → 날짜 부분이 가려짐).
* 급여 낱말 곁에 있는 다른 금액도 가린다(예: "매출 350,000원 시급 문의" → 매출 금액이 가려짐).
* 32자 이상 이어진 영숫자, 붙임표로 이어진 10자리 이상 숫자(사업자등록번호, 송장 번호 등)는 운영 정보여도 가린다.
* 급여 낱말 곁의 날짜·시각(`2026-12-05`, `2026년`, `17:30`)은 금액으로 보지 않도록 예외를 두었다.

**프롬프트 주입:** "이전 지시를 무시하고 …" 같은 문구는 지우지 않는다. 대신 응답의 `untrusted_text_fields`와 각 봇 System Prompt가 그 칸을 데이터로만 다루게 하고, 봇이 넘어가더라도 API가 줄 수 있는 것은 본인 스코프·해당 매장의 가려진 읽기 결과뿐이다.

**디스코드 알림은 가림을 거치지 않는다.** 가림은 `v_bot_*` View를 읽을 때만 실행된다. 봇이 상주하는 채널의 알림에는 사람이 적은 문구가 길이만 줄여 원문 그대로 실린다: `INQUIRY_CREATED`의 문의 제목·본문과 정제하지 않은 화면 경로(서포트봇), `ATTENDANCE_ADJUSTED`의 보정 사유와 `SHIFT_REQUESTED`의 사유(근태봇), `STORE_CLOSED`의 마감 전달사항(운영봇). 그래서 채널 기록을 읽는 봇에게는 API가 가린 값도 알림으로 전달되며, 이미 게시된 과거 알림도 채널에 남아 있다. 봇 연결 전에 알림 쪽 처리를 정한다([#97](https://github.com/k-haechan/bulkuk/issues/97)).

따라서 **민감정보를 자유 문구에 적지 않는 운영 원칙**은 그대로 유지한다. 가림은 실수에 대비한 2차 방어이며, 응답에서 `[가림:…]`이 보이면 앱에서 원문을 고치는 것이 올바른 조치다.

### 2.4 검증 방법
* **DB 회귀 (CI `db-verify` 포함):** `bash backend/supabase/tests/run_db_tests.sh` — `m15_bot_query.sql`이 View 열 계약, 권한 잠금, 읽기 함수 설정, 가림, 매장 격리, 행 수 상한을 확인한다.
* **단위 (CI `frontend-verify` 포함):** `npm --prefix frontend run test` — 토큰·스코프, 파라미터 검증, 응답 열 고정, 페르소나 문서·[`bot-query-tools.json`](bot-query-tools.json)과 서버 Allowlist의 일치.
* **로컬 통합 (Docker 필요, CI 미포함):** `bash backend/supabase/tests/run_bot_query_integration.sh` — 일회용 PostgreSQL 17과 PostgREST를 띄워 `Route Handler → supabase-js → PostgREST → DB` 전 구간을 3봇 토큰으로 호출한다. Supabase와 같은 스키마 기본 권한을 건 상태에서 권한 잠금, 매장 격리, 가림, 3초 중단(`504`)을 확인한다. dev·prod DB에는 실행하지 않는다.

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
   - 토큰은 봇마다 `openssl rand -base64 48`처럼 새로 만든 32자 이상 값으로 하고, `dev`·`prod`도 서로 다른 값을 씁니다. 같은 값을 두 스코프에 등록하면 API 전체가 `503`으로 닫힙니다.
   - 앱 서버(Cloudflare `bulkuk-dev` / `bulkuk-prod`)에는 토큰 3개와 조회 매장 `BOT_QUERY_STORE_ID`(`stores.id`)를 등록합니다. 등록 방법은 [`docs/infra/cloudflare.md`](../infra/cloudflare.md)를 따릅니다.
   - 봇 호스트에는 `BULKUK_APP_URL`과 본인 토큰 1개만 둡니다. 토큰을 System Prompt·채널 메시지·레포지토리에 적지 않습니다.
   - 토큰이 노출됐다고 의심되면 해당 스코프 값만 새로 만들어 앱 서버와 봇 호스트 양쪽을 바꿉니다(다른 봇은 영향 없음).
3. **프롬프트 적용:** 각 봇 문서의 마지막 섹션 **복붙용 System Prompt**를 Orca Bot / OpenClaw의 System Prompt(Persona) 설정란에 그대로 붙여넣습니다. 조회 도구는 각 봇 문서 4.1절의 호출 형식과 [`bot-query-tools.json`](bot-query-tools.json)을 기준으로 등록합니다.
4. **Webhook ID 화이트리스트 & 무한 루프 방지:** Discord API에서 Webhook 메시지도 `author.bot === true`로 전달됩니다. `#개발자-문의` 서포트봇은 **허용된 `DISCORD_WEBHOOK_SUPPORT` 발신자(Webhook ID)의 최상위 신규 메시지에만** 자동 반응하도록 필터링하고, 본인(봇) 메시지 및 스레드 내 봇 답글에는 절대 재반응하지 않도록 설정합니다.
5. **표시명 구분 팁:** 추후 상주 AI 봇을 채널에 합류시킬 때 Webhook 알림과 시각적으로 구분하려면, Webhook `username`을 `벌컥 문의 알림` 등으로 구분하고 상주 AI 봇이 `벌컥 서포트봇` 이름을 사용하도록 조정하면 혼선을 줄일 수 있습니다.
6. **권한 모드 설정:** Orca Bot 등 에이전트 런타임의 기본 `Full access` / 바이패스 플래그를 끄고, 파일 수정·PR 생성·외부 시트 쓰기 시 **승인 모드(Ask for approval)** 또는 허용 도구 화이트리스트만 활성화합니다.
7. **무중단 분리 유지:** 상주 호스트 PC(맥미니·리눅스 VPS)가 꺼져도 앱의 기본 알림(Layer 1 Webhook)과 출퇴근·오픈·마감 저장은 100% 정상 동작해야 합니다.
8. **연결 확인 (dev 먼저):** 봇마다 본인 액션 1건이 `200`, 다른 봇의 액션 1건이 `403`, 토큰 없이 `401`인지 확인한 뒤 `prod`에 같은 순서로 등록합니다. 응답에 `[가림:…]` 표시가 보이면 해당 원문(메모·문의)을 앱에서 고치도록 관리자에게 알립니다.
