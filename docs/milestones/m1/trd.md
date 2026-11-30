# M1 TRD — 1차 선물 버전 기술 요구사항 및 구현 명세

* **마일스톤:** M1 (Milestone 1)
* **연관 문서:** [M1 BRD](brd.md) · [M1 PRD](prd.md) · [`context.md`](../../context.md)

> 공통 시스템 아키텍처, 기술 스택, 2단계 환경 분리(`dev`/`prod`), 시크릿 격리 및 소유권 이관 절차는 [`context.md`](../../context.md)를 따른다. 이 문서는 **M1 구현에 필요한 상세 DB 스키마, RLS 정책, Edge Function 계약, PWA 설정, 배치 및 NFR**을 정의한다.

---

## 1. M1 데이터베이스 스키마 (`backend/supabase/migrations/`)

모든 시간 컬럼은 `timestamptz`를 사용하며, 매장 영업일 기준 타임존은 `Asia/Seoul` (KST)로 해석한다.

### 1.1 공통 Enum 타입
* `user_role`: `'OWNER' | 'MANAGER' | 'CREW'`
* `shift_request_status`: `'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED'`
* `operation_status`: `'OPENED' | 'CLOSED'`
* `attendance_status`: `'NORMAL' | 'ADJUSTED'`
* `inquiry_category`: `'BUG' | 'FEATURE' | 'HOWTO' | 'URGENT'`
* `inquiry_status`: `'OPEN' | 'IN_PROGRESS' | 'RESOLVED'`

### 1.2 M1 코어 테이블 명세

#### `stores` — 매장 정보 및 GPS 기준 설정
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 매장 고유 ID |
| `name` | `text` | NOT NULL | 매장명 (`벌컥(Bulkuk)`) |
| `latitude` | `double precision` | NOT NULL | 매장 기준 위도 |
| `longitude` | `double precision` | NOT NULL | 매장 기준 경도 |
| `allowed_radius_m` | `integer` | NOT NULL, DEFAULT `40`, CHECK (`30 <= allowed_radius_m AND allowed_radius_m <= 50`) | GPS 허용 반경 (m) |
| `timezone` | `text` | NOT NULL, DEFAULT `'Asia/Seoul'` | 영업일 기준 타임존 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

#### `profiles` — 직원 프로필 및 급여 기준 (PII 포함)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 프로필 ID (초대 전 사전 생성 가능) |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `auth_user_id` | `uuid` | UNIQUE, FK → `auth.users(id)`, NULLABLE | 카카오 로그인 연결 후 바인딩 |
| `name` | `text` | NOT NULL | 직원 실명/호칭 |
| `role` | `user_role` | NOT NULL | `OWNER` / `MANAGER` / `CREW` |
| `hourly_wage` | `integer` | NOT NULL, DEFAULT `0`, CHECK (`hourly_wage >= 0`) | 시급 (원) |
| `pay_rules` | `jsonb` | NOT NULL, DEFAULT `'{}'::jsonb` | 휴게시간·야간수당·주휴수당 적용 옵션 |
| `phone` / `bank_account` | `text` | NULLABLE | 민감정보(PII) — M4 집계 View 제외 대상 |
| `is_active` | `boolean` | NOT NULL, DEFAULT `true` | 재직 여부 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

#### `invite_codes` — 6자리 1회용 초대 코드
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 초대 코드 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 사전 등록된 대상 프로필 |
| `code` | `char(6)` | UNIQUE, NOT NULL | 고유 6자리 코드 (대문자 영숫자 혼동 문자 제외 권장) |
| `expires_at` | `timestamptz` | NOT NULL | 만료 시각 |
| `used_at` | `timestamptz` | NULLABLE | 사용 완료 시각 (1회 사용 제한) |
| `created_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 발급자 (`OWNER`) |
| `created_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성 시각 |

#### `shifts` — 근무 예정 스케줄 및 대타/변경 결재
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 시프트 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 배정 직원 |
| `business_date` | `date` | NOT NULL | 근무 예정 영업일 |
| `scheduled_start_at` | `timestamptz` | NOT NULL | 예정 출근 시각 |
| `scheduled_end_at` | `timestamptz` | NOT NULL | 예정 퇴근 시각 (자정 경과 허용) |
| `is_open_shift` | `boolean` | NOT NULL, DEFAULT `false` | 당일 오픈 담당 시프트 여부 |
| `request_status` | `shift_request_status` | NOT NULL, DEFAULT `'NONE'` | 변경/대타 결재 상태 |
| `requested_substitute_id` | `uuid` | FK → `profiles(id)`, NULLABLE | 요청 대타 직원 |
| `request_note` | `text` | NULLABLE | 변경/대타 사유 |
| `reviewed_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 결재자 (`OWNER`/`MANAGER`) |
| `reviewed_at` | `timestamptz` | NULLABLE | 결재 시각 |

#### `daily_operations` — 영업일 단위 오픈·마감 통합 마스터
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 영업일 운영 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `business_date` | `date` | NOT NULL, UNIQUE (`store_id`, `business_date`) | 영업일 (자정 넘겨도 동일 레코드 유지) |
| `status` | `operation_status` | NOT NULL, DEFAULT `'OPENED'` | `OPENED` / `CLOSED` |
| `opened_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 오픈 담당자 |
| `opened_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 서버 기준 실제 오픈 시각 |
| `prev_handover_confirmed_at` | `timestamptz` | NOT NULL | 전일 마감 전달사항 확인 시각 |
| `attendance_confirmed_at` | `timestamptz` | NULLABLE | 관리자 출퇴근 이상 없음 확인 시각 |
| `closing_handover_memo` | `text` | NULLABLE | 내일 오픈 전달사항 |
| `no_handover_issue` | `boolean` | NOT NULL, DEFAULT `false` | [전달할 특이사항 없음] 체크 여부 |
| `closed_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 마감 담당 관리자 |
| `closed_at` | `timestamptz` | NULLABLE | 서버 기준 실제 마감 시각 |

* **부분 유니크 인덱스 권장:** `CREATE UNIQUE INDEX uq_daily_operations_single_open ON daily_operations (store_id) WHERE status = 'OPENED';` — 매장당 동시에 1개의 영업일만 `OPENED` 상태를 유지하도록 DB 레벨에서 중복 오픈을 원천 차단한다.

#### `attendance_logs` — 출퇴근 체크 및 관리자 보정 감사 로그
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 근태 기록 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `business_date` | `date` | NOT NULL | 소속 영업일 (현재 `OPENED` 영업일 우선, 미오픈 시 서버 KST 당일) |
| `operation_id` | `uuid` | FK → `daily_operations(id)`, NULLABLE | 소속 영업일 ID (오픈 전 출근 체크 시 `NULL`, 매장 오픈 시 동일 `business_date` 행 자동 연결) |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 근무 직원 |
| `clock_in_at` | `timestamptz` | NULLABLE | 출근 시각 (서버 시각 또는 보정 시각) |
| `clock_in_lat` / `clock_in_lng` | `double precision` | NULLABLE | 출근 측정 위도/경도 |
| `clock_in_distance_m` | `double precision` | NULLABLE | 출근 시 매장과의 Haversine 거리 (m) |
| `clock_out_at` | `timestamptz` | NULLABLE | 퇴근 시각 (서버 시각 또는 보정 시각) |
| `clock_out_lat` / `clock_out_lng` | `double precision` | NULLABLE | 퇴근 측정 위도/경도 |
| `clock_out_distance_m` | `double precision` | NULLABLE | 퇴근 시 매장과의 Haversine 거리 (m) |
| `status` | `attendance_status` | NOT NULL, DEFAULT `'NORMAL'` | `NORMAL` / `ADJUSTED` |
| `adjusted_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 보정 관리자 (`OWNER`/`MANAGER`) |
| `adjusted_at` | `timestamptz` | NULLABLE | 보정 시각 |
| `adjustment_reason` | `text` | NULLABLE | 보정 사유 (감사 로그) |

* **유니크 제약:** `UNIQUE (store_id, business_date, profile_id)` (1영업일 1인 1레코드 기본; 분할 근무 필요 시 추후 확장)
* **오픈 전 출근 연결(Backfill):** 매니저·오픈 크루가 출근 체크를 먼저 완료한 뒤 매장 오픈을 실행하면, `open_store` 서버 트랜잭션이 동일 `store_id`·`business_date`의 `operation_id IS NULL` 근태 행을 새 `daily_operations.id`에 자동 연결한다.

#### `payroll_snapshots` — 월별 확정 급여 불변 스냅샷
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 스냅샷 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 대상 직원 |
| `year_month` | `char(7)` | NOT NULL (`YYYY-MM`) | 정산 대상 월 |
| `total_work_minutes` | `integer` | NOT NULL | 확정 총 근무 시간(분) |
| `hourly_wage_snapshot` | `integer` | NOT NULL | 확정 시점 시급 |
| `base_pay` | `integer` | NOT NULL | 기본급 |
| `allowances_json` | `jsonb` | NOT NULL, DEFAULT `'{}'::jsonb` | 야간·주휴수당 및 휴게 공제 상세 |
| `total_pay` | `integer` | NOT NULL | 총 지급액 |
| `adjusted_count` | `integer` | NOT NULL, DEFAULT `0` | 해당 월 근태 보정 건수 |
| `confirmed_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 확정자 (`OWNER`) |
| `confirmed_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 확정 시각 |

* **불변성 보장:** `UNIQUE (store_id, profile_id, year_month)` 적용 + RLS에서 `UPDATE` / `DELETE` 정책을 일절 부여하지 않아 DB 레벨 불변성 강제.

#### `support_inquiries` — 앱 내 개발자 문의 및 처리 상태
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 문의 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `reporter_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 문의 작성자 (`OWNER`/`MANAGER`/`CREW`) |
| `category` | `inquiry_category` | NOT NULL | `BUG` / `FEATURE` / `HOWTO` / `URGENT` |
| `title` | `text` | NOT NULL | 문의 제목 |
| `description` | `text` | NOT NULL | 문의 상세 내용 |
| `screenshot_path` | `text` | NULLABLE | Supabase Storage `inquiry-screenshots` 경로 |
| `device_context` | `jsonb` | NOT NULL, DEFAULT `'{}'::jsonb` | 비식별 진단 정보 (`route`, `user_agent`, `is_pwa`, `app_version`, `last_gps_accuracy`) — PII·토큰 제외 |
| `status` | `inquiry_status` | NOT NULL, DEFAULT `'OPEN'` | `OPEN` / `IN_PROGRESS` / `RESOLVED` |
| `resolution_note` | `text` | NULLABLE | 처리 답변 메모 |
| `resolved_at` | `timestamptz` | NULLABLE | 해결 완료 시각 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

### 1.3 M1 경량 CQRS Read-Only Views (PII 완전 제외)
쓰기(Command)는 코어 테이블에 대한 서버 인터페이스만 수행하며, 소비자(앱 동료 조회 및 Layer 2 상주 AI 봇)별 읽기(Query)는 아래 PII 제외 전용 View로 물리적 격리한다.

| View 이름 | 소비자 | 노출 컬럼 (PII·시급·급여·토큰·초대코드 제외) | 접근 경로 |
| :--- | :--- | :--- | :--- |
| **`v_store_members`** | 앱 (`OWNER`/`MANAGER`/`CREW`) | `id`, `store_id`, `name`, `role`, `is_active` | Supabase PostgREST (`store_id` 필터 강제) |
| **`v_bot_attendance`** | `벌컥 근태봇` (`#근태-시프트`) | 영업일(`business_date`), 직원명·역할, 출근/퇴근 시각, `NORMAL`/`ADJUSTED`, 보정 관리자명·보정 사유, 시프트 예정·대타 결재 상태 | `bot-query` Edge Function (`ATTENDANCE` 스코프 전용) |
| **`v_bot_operations`** | `벌컥 운영봇` (`#오픈-마감`) | 영업일, `status`, 오픈/마감 시각·담당자명, 전일 전달사항 확인 시각, 마감 전달사항·특이사항 없음 여부, 당일 보정 건수 *(M2: 일일 매출·안전재고 미달 수 확장)* | `bot-query` Edge Function (`OPERATIONS` 스코프 전용) |
| **`v_bot_support`** | `벌컥 서포트봇` (`#개발자-문의`) | `support_inquiries` 이력(`id`, `category`, `title`, `description`, `status`, `resolution_note`, 비식별 `device_context`, 작성자명·역할, 생성/해결 시각) + 비식별 매장 진단 스냅샷(최근 영업일 `OPENED`/`CLOSED` 상태, `allowed_radius_m`, 최근 7일 비식별 GPS 거리 통계, 작성자 당일 출근/오픈시프트 여부 boolean) | `bot-query` Edge Function (`SUPPORT` 스코프 전용) |

* **`v_bot_*` 접근 잠금:** `v_bot_attendance`, `v_bot_operations`, `v_bot_support`는 `anon`·`authenticated` 역할에서 `REVOKE ALL`로 직접 조회를 차단하고, 오직 `bot-query` Edge Function에서만 스코프 검증 후 읽기 전용으로 조회한다.

### 1.4 Supabase Storage 버킷 (`inquiry-screenshots`)
* **성격:** 비공개(Private) 버킷, 허용 MIME(`image/jpeg`, `image/png`, `image/webp`), 최대 파일 크기 **5MB**.
* **클라이언트 전처리:** 업로드 전 프론트엔드에서 최대 폭 `1280px` 수준으로 리사이즈·압축하여 무료 티어 스토리지(1GB) 사용량을 최소화한다.
* **경로 규칙 및 접근 정책:** `{store_id}/{reporter_id}/{inquiry_id}.{ext}` 경로로 저장하며, 본인(`CREW`/`MANAGER`) 및 소속 매장 `OWNER`만 서명 URL(Signed URL)로 열람 가능.

---

## 2. M1 PostgreSQL RLS 정책 요약

공통 RLS 원칙([`context.md` 7절](../../context.md#7-공통-보안--rls--시크릿-관리))에 따라 모든 M1 테이블에 RLS를 활성화하고 헬퍼 함수(`current_profile_id()`, `current_store_id()`, `current_user_role()`)로 정책을 일관되게 작성한다.

| 테이블 / View | `OWNER` | `MANAGER` | `CREW` |
| :--- | :--- | :--- | :--- |
| `stores` | 소속 매장 SELECT / UPDATE | 소속 매장 SELECT | 소속 매장 SELECT (좌표·반경 표시용 최소 컬럼 권장) |
| `profiles` | 소속 매장 전체 CRUD | 본인 행 SELECT (타인 시급·PII 차단) | 본인 행 SELECT |
| `v_store_members` | 소속 매장 SELECT | 소속 매장 SELECT (이름·역할·재직 여부만) | 소속 매장 SELECT (이름·역할·재직 여부만) |
| `v_bot_*` (3종) | 직접 조회 차단 (`bot-query` 전용) | 직접 조회 차단 (`bot-query` 전용) | 직접 조회 차단 (`bot-query` 전용) |
| `invite_codes` | 소속 매장 CRUD | 접근 불가 | 코드 검증은 Security Definer RPC/Edge Function 경유 |
| `shifts` | 소속 매장 전체 CRUD | 소속 매장 SELECT / INSERT / UPDATE(결재) | 본인 행 SELECT (직접 UPDATE 금지 — 전용 `request_shift_change` RPC만 허용) |
| `daily_operations` | 소속 매장 전체 CRUD | 소속 매장 SELECT (오픈·마감 쓰기는 서버 RPC/Action 경유) | 당일 `is_open_shift = true`인 경우 직전 마감 `closing_handover_memo` SELECT 허용 (오픈 쓰기는 서버 RPC/Action 경유) |
| `attendance_logs` | 소속 매장 SELECT (보정은 서버 RPC/Action 경유) | 소속 매장 SELECT (보정은 서버 RPC/Action 경유) | 본인 행 SELECT (출퇴근 체크 쓰기는 `verify-attendance-gps` Edge Function에서 Service Role로 수행) |
| `payroll_snapshots` | 소속 매장 SELECT / INSERT (UPDATE·DELETE 불가) | 본인 행 SELECT | 본인 행 SELECT |
| `support_inquiries` | 소속 매장 SELECT / INSERT / UPDATE(상태·답변 메모) | 본인 행 SELECT / INSERT | 본인 행 SELECT / INSERT |

* **개발자(`DEVELOPER`) 문의 상태 갱신:** M1에서는 개발자가 Supabase `Developer` 권한(대시보드/SQL 또는 추후 운영 도구)으로 `support_inquiries`의 `status`·`resolution_note`·`resolved_at`을 갱신하며, `OWNER`도 앱 내에서 상태·메모를 갱신할 수 있다.

---

## 3. Edge Function 및 서버 인터페이스 명세

### 3.1 `verify-attendance-gps` (Supabase Edge Function)
* **목적:** 클라이언트 좌표 조작 및 시계 변조를 방지하고 서버 기준 Haversine 거리 검증 및 출퇴근/오픈 위치 검증 수행.
* **인증:** 요청 헤더 `Authorization: Bearer <Supabase User JWT>` 필수 검증.
* **Request JSON:**
  ```json
  {
    "action": "CLOCK_IN | CLOCK_OUT | VERIFY_OPEN",
    "latitude": 37.508123,
    "longitude": 127.108456,
    "accuracy": 18.5
  }
  ```
* **검증 및 처리 로직:**
  1. JWT로 사용자 `profiles` 및 소속 `stores` 조회.
  2. Haversine 공식으로 매장 기준 좌표와의 거리(`distance_m`) 산출.
  3. `distance_m > stores.allowed_radius_m`이면 `403` + `{ "ok": false, "code": "OUT_OF_RADIUS", "distance_m": 78.4, "allowed_radius_m": 40 }` 반환.
  4. `CLOCK_IN` / `CLOCK_OUT`: 현재 `status = 'OPENED'` 영업일이 있으면 해당 `operation_id`·`business_date`에 귀속하고, 오픈 전 출근 체크인 경우 `operation_id = NULL`, `business_date = (now() AT TIME ZONE 'Asia/Seoul')::date`로 서버 시각 `now()`와 함께 `attendance_logs`에 기록 후 `200` 반환. 커밋 성공 후 `notify-discord`를 비동기(Non-Blocking)로 호출해 `#근태-시프트`에 알림 발송.
  5. `VERIFY_OPEN`: `OWNER`의 출근 체크 없는 오픈 위치 검증 등에 활용.

### 3.2 초대 코드 검증·바인딩 (`redeem_invite_code` RPC 또는 Edge Function)
* 로그인 직후(`auth.uid()` 존재) `code`를 받아 `invite_codes`의 유효성(`used_at IS NULL AND expires_at > now()`)을 검증하고, 확인 단계 후 트랜잭션 내에서 `profiles.auth_user_id = auth.uid()`와 `invite_codes.used_at = now()`를 원자적으로 업데이트한다.

### 3.3 `notify-discord` (공용 디스코드 발송 Edge Function / 어댑터)
* **목적:** M1에서는 채널별 Discord Webhook으로 알림을 발송하되, 전송 레이어를 어댑터(`DiscordTransportAdapter`)로 추상화해 추후 M3~M4 독립 Bot REST API(`BotRestTransportAdapter`)로 앱 코드 수정 없이 교체 가능하게 설계한다.
* **인증:** 내부 Edge Function / Next.js 서버 액션에서만 호출 (Supabase User JWT + 역할 검증 또는 내부 Service Role 인증). 클라이언트가 Webhook URL에 직접 접근할 수 없다.
* **타입 및 어댑터 계약:**
  ```ts
  export type DiscordChannelKey =
    | "ATTENDANCE_SHIFT"   // #근태-시프트 (벌컥 근태봇)
    | "OPERATIONS"         // #오픈-마감 (벌컥 운영봇)
    | "DEVELOPER_SUPPORT"  // #개발자-문의 (벌컥 서포트봇)
    | "PURCHASE_ORDERS"    // #발주-매입 (벌컥 발주봇, M3)
    | "FINANCE_TAX";       // #경영-세무 (벌컥 세무봇, M4)

  export type DiscordEventType =
    | "CLOCK_IN"
    | "CLOCK_OUT"
    | "ATTENDANCE_ADJUSTED"
    | "SHIFT_REQUESTED"
    | "SHIFT_REVIEWED"
    | "STORE_OPENED"
    | "STORE_CLOSED"
    | "INQUIRY_CREATED";

  export interface DiscordTransportAdapter {
    send(channel: DiscordChannelKey, payload: DiscordMessagePayload): Promise<void>;
  }
  ```
* **M1 전송 구현 (`WebhookTransportAdapter`):**
  * Supabase Edge Function Secrets: `DISCORD_WEBHOOK_ATTENDANCE`, `DISCORD_WEBHOOK_OPERATIONS`, `DISCORD_WEBHOOK_SUPPORT`, 선택 `DISCORD_DEVELOPER_USER_ID` (`dev`는 테스트 채널, `prod`는 실제 매장 관제실 채널 분리).
  * 요청 페이로드에 채널별 `username`(`벌컥 근태봇` / `벌컥 운영봇` / `벌컥 서포트봇`), `avatar_url`, 구조화된 `embeds[]`를 담아 Discord Webhook API로 `POST` 전송한다.
  * `INQUIRY_CREATED` 발송 시 `category === "URGENT"`이고 `DISCORD_DEVELOPER_USER_ID`가 설정되어 있으면 `content`에 `<@DISCORD_DEVELOPER_USER_ID>` 멘션을 포함한다. 스크린샷이 있는 경우 단기 Signed URL 또는 앱 내 상세 확인 링크를 Embed에 첨부한다.
* **장애 격리 (Non-Blocking):**
  * `AbortController` 기반 **최대 3초 타임아웃** 적용.
  * HTTP 429(Rate Limit) · 5xx · 네트워크 오류 시 예외를 호출부로 전파하지 않고 구조화된 오류 로그만 남긴 뒤 정상 종료한다(호출부에서는 `EdgeRuntime.waitUntil` 또는 비동기 fire-and-forget 패턴 사용).
* **추후 확장 포인트:**
  * Layer 1 (앱 발송·버튼 제어): `BotRestTransportAdapter` 교체 및 무서버 HTTP Interactions Endpoint 추가.
  * Layer 2 (채널 상주 AI 에이전트): Orca Bot / OpenClaw 등 외부 에이전트가 채널 Embed 히스토리를 읽기 용이하도록 일관된 필드명(`영업일`, `담당자`, `시각`, `문의 유형`, `화면 경로` 등)을 유지하며, `#개발자-문의`에서는 `BUG`/`FEATURE`/`HOWTO`/`URGENT` 태그로 역할을 자동 분기한다.

### 3.4 도메인 상태 전이 서버 경계 (Next.js Server Actions / PostgreSQL RPC)
모든 시간 기록의 서버 타임스탬프(`now()`) 강제, 컬럼 변조 방지, 그리고 DB 커밋 직후 비동기 `notify-discord` 호출을 일관되게 보장하기 위해 아래 상태 전이는 클라이언트 직접 테이블 쓰기가 아닌 서버 경유로 처리한다.

| 서버 인터페이스 | 권한 검증 | 핵심 트랜잭션 처리 (서버 `now()` 기준) | 후속 비동기 알림 |
| :--- | :--- | :--- | :--- |
| `open_store` | `OWNER`, 출근 완료 `MANAGER`, 출근 완료 오픈 `CREW` | 전일 미마감 차단 → `daily_operations` 생성(`OPENED`, `opened_at`, `prev_handover_confirmed_at`) → 동일 `business_date`의 미연결 `attendance_logs.operation_id` 자동 backfill | `STORE_OPENED` (`#오픈-마감`) |
| `adjust_attendance` | `OWNER`, `MANAGER` | `attendance_logs` 보정(`status = 'ADJUSTED'`, `adjusted_by`, `adjusted_at = now()`, `adjustment_reason`) | `ATTENDANCE_ADJUSTED` (`#근태-시프트`) |
| `close_store` | `OWNER`, `MANAGER` | 미체크 근태 0건 검증 → `attendance_confirmed_at`·`closing_handover_memo`·`closed_by`·`closed_at = now()` 저장 및 `CLOSED` 종결 | `STORE_CLOSED` (`#오픈-마감`) |
| `request_shift_change` | 본인 `CREW` / `MANAGER` (Security Definer RPC) | `request_status = 'PENDING'`, `requested_substitute_id`, `request_note` 허용 컬럼만 제한 수정 | `SHIFT_REQUESTED` (`#근태-시프트`) |
| `review_shift` | `OWNER`, `MANAGER` | `request_status` (`APPROVED`/`REJECTED`), `reviewed_by`, `reviewed_at = now()` 반영 | `SHIFT_REVIEWED` (`#근태-시프트`) |
| `confirm_payroll` | `OWNER` | 월별 확정 출퇴근 기준 불변 `payroll_snapshots` 일괄 INSERT (`confirmed_at = now()`) | *(급여 PII 보호 — 디스코드 미발송)* |
| `create_support_inquiry` | `OWNER`, `MANAGER`, `CREW` | `support_inquiries` INSERT(`status = 'OPEN'`, `device_context` 비식별 검증) | `INQUIRY_CREATED` (`#개발자-문의`) |

### 3.5 `bot-query` (경량 CQRS 봇 전용 Read-Only Edge Function)
* **목적:** Layer 2 상주 AI 봇(Orca Bot / OpenClaw 등)에게 운영 DB 비밀번호나 코어 테이블 접근 권한을 주지 않고, **봇별 Scoped Token으로 본인에게 허가된 `v_bot_*` View 1개만 읽기 전용(Allowlist 액션)으로 실시간 조회**하도록 DB·API 레벨에서 강제한다.
* **인증 및 스코프 매핑 (`Authorization: Bearer <BOT_QUERY_TOKEN_*>`):**
  * `BOT_QUERY_TOKEN_ATTENDANCE` → `ATTENDANCE` 스코프 (`v_bot_attendance`만 조회)
  * `BOT_QUERY_TOKEN_OPERATIONS` → `OPERATIONS` 스코프 (`v_bot_operations`만 조회)
  * `BOT_QUERY_TOKEN_SUPPORT` → `SUPPORT` 스코프 (`v_bot_support`만 조회)
  * `BOT_QUERY_TOKEN_ORDERS` *(M3)* → `ORDERS` 스코프 (`v_bot_orders`만 조회)
  * *(`벌컥 세무봇` M4는 Google Sheets 물리 분리 Read Store만 사용하므로 `bot-query` 토큰 미발급)*
* **보안 강제 원칙:**
  * **임의 SQL(Raw SQL) 실행 금지:** 허용된 정형 파라미터(`from_date`, `to_date`, `keyword`, `status`, `category`, `limit <= 100`)를 받는 Allowlist 액션만 실행한다.
  * **쓰기(Command) 0%:** 모든 핸들러는 읽기(`SELECT`) 전용이며 `statement_timeout = 3s` 제한을 둔다.
  * **물리적 PII 차단:** 조회 대상이 `v_bot_*` View로 고정되므로 Prompt Injection이 발생해도 시급·급여·계좌번호·연락처·초대코드·코어 테이블 접근이 불가능하다.

---

## 4. PWA · 프론트엔드 및 배치 인프라 명세

### 4.1 PWA 및 다크 모드 토큰
* `frontend/public/manifest.json`: `name: "벌컥 (Bulkuk)"`, `short_name: "벌컥"`, `display: "standalone"`, `background_color: "#0F1115"`, `theme_color: "#0F1115"`.
* Tailwind 커스텀 토큰:
  * `bg-base: #0F1115`
  * `bg-surface: #1A1D24`
  * `accent-amber: #F59E0B`

### 4.2 GitHub Actions 워크플로우
* `deploy-dev.yml` (`dev` 브랜치 푸시): `supabase --workdir backend db push` + `supabase --workdir backend functions deploy` (`dev` 프로젝트 대상 전체 Edge Function 배포 — M1: `verify-attendance-gps`, `notify-discord`, `bot-query`).
* `deploy-prod.yml` (`main` 브랜치 머지): `supabase --workdir backend db push` + `supabase --workdir backend functions deploy` (`prod` 프로젝트 대상 전체 Edge Function 배포).
* `daily-maintenance-sync.yml` (`cron: '0 21 * * *'` UTC = **매일 06:00 KST**): M1에서는 Supabase `prod` 경량 Keep-Alive 쿼리 실행으로 7일 미사용 휴면 원천 방지 (M4에서 구글 시트 동기화 트리거 통합).

---

## 5. M1 비기능 요구사항 (NFR)

* **응답 시간:** `verify-attendance-gps` 및 오픈·마감 저장 API 응답 **1.5초 이내** (디스코드 알림은 비동기 처리로 핵심 응답 시간에 영향 없음).
* **외부 알림 장애 격리:** `notify-discord` 타임아웃 3초 제한, 실패 시 핵심 업무 저장 성공률 100% 보장.
* **정확성·감사 추적:**
  * 출퇴근·오픈·마감 시각은 100% 서버 타임스탬프 기준.
  * 관리자 근태 보정 시 `status = 'ADJUSTED'`, `adjusted_by`, `adjusted_at`, `adjustment_reason` 필수 기록.
  * 월말 급여 확정(`payroll_snapshots`)은 불변 레코드로 영구 보존.
* **가용성:** 매일 06:00 KST Keep-Alive 실패 시 GitHub Actions 이메일 알림 수신.
