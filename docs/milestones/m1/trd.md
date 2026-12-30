# M1 TRD — 1차 선물 버전 기술 요구사항 및 구현 명세

* **마일스톤:** M1 (Milestone 1)
* **연관 문서:** [M1 BRD](brd.md) · [M1 PRD](prd.md) · [M1 화면 정의서](screen-spec.md) · [`context.md`](../../context.md) · [`ADR 인덱스`](../../adr/README.md)

> 공통 시스템 아키텍처, 기술 스택, 2단계 환경 분리(`dev`/`prod`), 시크릿 격리 및 소유권 이관 절차는 [`context.md`](../../context.md)를, 각 설계 결정의 배경·기각 대안·트레이드오프는 [`docs/adr/`](../../adr/README.md)을 따른다. 이 문서는 **M1 구현에 필요한 상세 DB 스키마, RLS 정책, Next.js 서버 인터페이스(Route Handlers · Server Actions · 내부 모듈), PWA 설정, 배치 및 NFR**을 정의한다. (Layer 2 상주 AI 봇용 `/api/bot-query` 및 정규화 `v_bot_*` Read Views는 M1.5 Bot Add-on 단계로 분리하여 [`docs/bots/README.md`](../../bots/README.md)에 정의한다.)

---

## 1. M1 데이터베이스 스키마 (`backend/supabase/migrations/`)

> 영업일·급여·쓰기 권한의 개정 근거는 [ADR-0010](../../adr/0010-m1-영업일-급여-쓰기-권한.md)에 기록한다.

모든 시각 컬럼은 `timestamptz`를 사용한다. 신규 출근·오픈의 영업일은 서버 시각 `v_now`로부터 `((v_now AT TIME ZONE 'Asia/Seoul') - interval '6 hours')::date`로 구한다. 영업일 날짜를 생성한 뒤 퇴근·마감은 대상 레코드의 `business_date`를 사용한다.
* **공통 DDL 규칙:** 직원(`profiles`)은 과거 근태·급여 감사 이력 보존을 위해 물리 삭제하지 않고 소프트 비활성화(`is_active = false`)를 전제한다(`profiles(id)` 참조 외래키는 `ON DELETE RESTRICT` 기본). `updated_at` 컬럼을 보유한 모든 테이블에는 공용 `set_updated_at()` PostgreSQL 트리거를 일괄 적용한다.

### 1.1 공통 Enum 타입
* `user_role`: `'OWNER' | 'MANAGER' | 'CREW'`
* `pay_type`: `'HOURLY' | 'MONTHLY'` *(UI 표시: `시급제` / `월급제`)*
* `shift_request_status`: `'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED'`
* `operation_status`: `'OPENED' | 'CLOSED'`
* `attendance_status`: `'NORMAL' | 'ADJUSTED'`
* `inquiry_category`: `'BUG' | 'FEATURE' | 'HOWTO' | 'URGENT'`
* `inquiry_status`: `'OPEN' | 'IN_PROGRESS' | 'RESOLVED'`
* `recipe_category`: `'DRINK' | 'FOOD'` *(UI 표시: `주류` / `음식`)*
* `manual_phase`: `'OPEN' | 'CLOSE'` *(UI 표시: `오픈 매뉴얼` / `마감 매뉴얼`)*
* `supply_urgency`: `'NORMAL' | 'URGENT'` *(UI 표시: `보통` / `긴급`)*
* `supply_request_status`: `'NEEDED' | 'PURCHASED'` *(UI 표시: `필요함` / `구매 완료`)*

### 1.2 M1 코어 테이블 명세

#### `stores` — 매장 정보 및 GPS 기준 설정
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 매장 고유 ID |
| `name` | `text` | NOT NULL | 매장명 (`벌컥(Bulkuk)`) |
| `latitude` | `double precision` | NOT NULL | 매장 기준 위도 |
| `longitude` | `double precision` | NOT NULL | 매장 기준 경도 |
| `allowed_radius_m` | `integer` | NOT NULL, DEFAULT `40`, CHECK (`30 <= allowed_radius_m AND allowed_radius_m <= 50`) | GPS 허용 반경 (m) |
| `weekday_shift_start_min` / `weekday_shift_end_min` | `integer` | NOT NULL, DEFAULT `1020` / `1380`, CHECK (30분 단위, `360 <= start < end <= 1800`) | 평일(월~금) 기본 출근·퇴근 예정 시각. 영업일 00:00 KST부터 센 분(17:00 = `1020`, 23:00 = `1380`). `1440` 이상이면 익일 새벽 |
| `weekend_shift_start_min` / `weekend_shift_end_min` | `integer` | NOT NULL, DEFAULT `1020` / `1500`, CHECK (30분 단위, `360 <= start < end <= 1800`) | 주말(토·일) 기본 출근·퇴근 예정 시각. 같은 단위(익일 01:00 = `1500`) |
| `timezone` | `text` | NOT NULL, DEFAULT `'Asia/Seoul'` | 영업일 기준 타임존 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

#### `profiles` — 직원 공용 신원 (PII 0%)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 프로필 ID (초대 전 사전 생성 가능) |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `auth_user_id` | `uuid` | UNIQUE, FK → `auth.users(id)`, NULLABLE | 카카오 로그인 연결 후 바인딩 |
| `name` | `text` | NOT NULL, 앞뒤 공백을 뺀 1~20자 | 직원 실명/호칭. 매니저·크루 이름은 사장이 `update_staff_name`으로 고친다 |
| `role` | `user_role` | NOT NULL | `OWNER` / `MANAGER` / `CREW` |
| `is_active` | `boolean` | NOT NULL, DEFAULT `true` | 재직 여부 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **복합 유니크 제약:** `UNIQUE (id, store_id)` — `employee_pay_profiles` 복합 FK 참조용으로 매장 불일치를 DB 레벨에서 원천 차단한다.
* **설계 의도:** 급여·계좌·연락처를 `employee_pay_profiles`와 `employee_pay_terms`로 물리 분리함으로써, 소속 매장 전원이 별도 View 우회 없이 안전하게 동료 이름·역할을 `SELECT`할 수 있다.

#### `employee_pay_profiles` — 직원 정산 기간 및 민감정보 (1:1)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `profile_id` | `uuid` | PK, NOT NULL | 대상 프로필 ID |
| `store_id` | `uuid` | NOT NULL | 소속 매장 (`(profile_id, store_id)` 복합 FK → `profiles(id, store_id) ON DELETE CASCADE`) |
| `employment_started_on` | `date` | NOT NULL | 첫 근무 영업일 |
| `employment_ended_on` | `date` | NULLABLE, 시작일 이상 | 마지막 근무 영업일 포함. 퇴사 처리(`deactivate_staff`)만 기록한다 |
| `phone` | `text` | NULLABLE | 연락처 (PII — 디스코드·집계 View 제외 대상) |
| `bank_account` | `text` | NULLABLE | 급여 계좌번호 (PII — 디스코드·집계 View 제외 대상) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* `(profile_id, store_id)`는 급여 조건 이력에서 참조할 수 있도록 유니크 제약을 둔다.

#### `employee_pay_terms` — 적용일별 급여 조건
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `profile_id` / `store_id` | `uuid` | NOT NULL, 복합 FK → `employee_pay_profiles(profile_id, store_id)` | 대상 직원과 소속 매장 |
| `effective_from` | `date` | NOT NULL, PK (`profile_id`, `effective_from`) | 적용 시작 영업일을 포함 |
| `pay_type` | `pay_type` | NOT NULL | `HOURLY` / `MONTHLY` |
| `hourly_wage` / `monthly_salary` | `integer` | 해당 급여 형태의 값만 양수, 나머지는 NULL | 영업일 시급 또는 고정 월급(원) |
| `rounding_unit` | `integer` | NOT NULL, DEFAULT `10`, CHECK (`rounding_unit IN (1, 10)`) | 월간 시급 기본급 절사 단위 |
| `default_break_minutes` | `integer` | NOT NULL, DEFAULT `0`, CHECK (`default_break_minutes >= 0`) | 시급제 일일 마감 기본 프리필 휴게 분 (벌컥 기본 `0분`, 직원별 설정; 월급제는 `0`). 등록·수정 Server Action이 `0~480` 정수만 허용한다(DB 제약은 `>= 0`) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 (`set_updated_at` 트리거) |

* `OWNER`는 급여 정산 제외 대상이므로 `employee_pay_terms` 행을 생성하지 않는다(`create_staff_profile` 및 `employee_pay_terms`는 `MANAGER`/`CREW` 전용).
* 직원 등록 시 입사일을 첫 적용일로 저장한다. 시급 변경은 지정 영업일부터 적용하며, 시급(`hourly_wage`)만 월중 변경하거나 같은 달 이전 날짜에 조건을 소급 등록·수정할 때는 같은 정산월의 앞·뒤 조건 모두와 `pay_type = 'HOURLY'` 및 `rounding_unit`이 동일해야 한다(`default_break_minutes` 변경은 이후 마감 프리필부터 반영). 이후 급여 형태·월급액·절사 단위가 바뀌는 경우 적용일은 정산월 첫날이다. 단, 앞선 조건이 없는 첫 조건(중도 입사자의 입사일 조건)을 같은 적용일로 정정할 때는 월중 제한 없이 급여 형태·금액·절사 단위를 고칠 수 있다. 확정된 달이면 거절하고, 첫 조건보다 앞선 월중 날짜에 새 조건을 끼워 넣는 것은 계속 `MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM`으로 거절한다([ADR-0015](../../adr/0015-리뷰-후속-근무-담당-변경-사장-미퇴근-첫-급여-조건.md)). 해당 날짜까지 시작된 조건 중 가장 최근 행을 선택한다.
* 사장의 조건·입퇴사일 쓰기는 서버를 경유한다. 이미 확정한 월(`payroll_runs`)의 지급 대상·계산에 영향을 주는 입사일·퇴사일·적용일 등록 및 변경을 모두 거절한다. 급여 형태·월급액·절사 단위는 한 정산월에 하나를 적용한다.

#### `invite_codes` — 6자리 1회용 초대 코드
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 초대 코드 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 사전 등록된 대상 프로필 |
| `code` | `char(6)` | UNIQUE, NOT NULL | 고유 6자리 코드 (대문자 영숫자 혼동 문자 제외 권장) |
| `expires_at` | `timestamptz` | NOT NULL | 만료 시각 |
| `used_at` | `timestamptz` | NULLABLE | 사용 완료 시각 (1회 사용 제한) |
| `created_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 발급자 (`OWNER`, Day-0 선물 부트스트랩 코드는 `NULL` 허용) |
| `created_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성 시각 |

* 코드는 `0`·`O`·`1`·`I`를 뺀 32글자에서 6자리를 뽑는다. 난수는 예측 가능한 `random()`이 아니라 `pg_catalog.gen_random_uuid()`의 난수 바이트(암호학적 난수)로 만든다.

#### `invite_code_attempts` — 초대 코드 시도 제한 ([ADR-0013](../../adr/0013-초대-코드-계정당-시도-제한.md))
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `auth_user_id` | `uuid` | PK, FK → `auth.users(id) ON DELETE CASCADE` | 코드를 입력한 로그인 계정 |
| `failed_count` | `integer` | NOT NULL, DEFAULT `0`, `>= 0` | 현재 창 안의 실패 횟수 |
| `window_started_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 첫 실패부터 세는 15분 창의 시작 시각 |
| `last_failed_at` | `timestamptz` | NULLABLE | 마지막 실패 시각 |

* 한 계정이 15분 안에 틀린·만료·사용된 코드를 5번 넣으면 창이 끝날 때까지 조회와 등록을 모두 거부한다(`INVITE_ATTEMPTS_EXCEEDED:<남은 초>`). 형식이 틀린 입력과 이미 연결된 계정의 시도는 세지 않는다. 등록에 성공하면 행을 지운다.
* 본인 확인 미리보기(`lookup_invite_code`)와 등록(`redeem_invite_code`)이 같은 카운터를 쓴다. 틀린 코드 결과는 예외가 아니라 반환값(`found = false` / `ok = false`)으로 돌려준다. 예외를 던지면 같은 트랜잭션의 실패 횟수 증가도 함께 되돌아가기 때문이다.
* RLS를 켜고 `anon`·`authenticated`의 테이블 권한을 모두 회수한다(차단 정책 `invite_code_attempts_no_client_access`). 읽기·쓰기는 `SECURITY DEFINER` 함수 안에서만 한다.

#### `shifts` — 근무표 및 대타/근무 변경 결재
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 근무 일정 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 현재 배정 직원 (대타 승인 시 대타 직원으로 갱신) |
| `original_profile_id` | `uuid` | FK → `profiles(id)`, NULLABLE | 대타 승인 전 원래 배정 직원 (감사 이력 보존) |
| `business_date` | `date` | NOT NULL | 근무 예정 영업일 |
| `scheduled_start_at` | `timestamptz` | NOT NULL | 예정 출근 시각 |
| `scheduled_end_at` | `timestamptz` | NOT NULL | 예정 퇴근 시각 (자정 경과 허용) |
| `is_open_shift` | `boolean` | NOT NULL, DEFAULT `false` | 크루에게 그 영업일 오픈 권한을 줬는지 여부. 매니저는 출근 체크 후 항상 오픈할 수 있어 화면이 매니저 일정을 `false`로 저장한다(DB 제약은 아니며 예전 행은 `true`일 수 있음. 화면은 매니저·사장 일정의 이 값을 `오픈 권한`으로 표시하지 않음) |
| `is_absent` | `boolean` | NOT NULL, DEFAULT `false` | 일일 마감 시 미근무(결근/취소) 확정 여부 |
| `absent_note` | `text` | NULLABLE | 미근무 처리 사유 |
| `request_status` | `shift_request_status` | NOT NULL, DEFAULT `'NONE'` | 변경/대타 결재 상태 |
| `requested_substitute_id` | `uuid` | FK → `profiles(id)`, NULLABLE | 요청 대타 직원 |
| `requested_start_at` | `timestamptz` | NULLABLE | 시간 변경 요청 시 희망 시작 시각 |
| `requested_end_at` | `timestamptz` | NULLABLE | 시간 변경 요청 시 희망 종료 시각 |
| `request_note` | `text` | NULLABLE | 변경/대타 사유 |
| `reviewed_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 결재자 (`OWNER`/`MANAGER`) |
| `reviewed_at` | `timestamptz` | NULLABLE | 결재 시각 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 (`set_updated_at` 트리거) |

* **유니크 인덱스 `uq_shifts_store_date_profile (store_id, business_date, profile_id)`:** 같은 직원·같은 영업일 일정은 1건이다. 미근무 처리된 행도 센다. 마이그레이션(`20261217000400`)은 `dev`·`prod`의 중복 묶음 수를 먼저 확인한 뒤 반영하며, 중복이 있으면 아무 행도 바꾸지 않고 중단한다([ADR-0024](../../adr/0024-근무-일정-유니크-인덱스와-중복-시-중단.md) · [`supabase.md` 2.4절](../../infra/supabase.md#24-근무-일정-유니크-인덱스-적용-전-중복-확인-devprod-읽기-전용)).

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
| `open_checklist_snapshot` | `jsonb` | NOT NULL, DEFAULT `'[]'::jsonb` | 오픈 시점 확인한 매뉴얼 항목 ID·제목·필수 여부·체크 여부 스냅샷 |
| `attendance_confirmed_at` | `timestamptz` | NULLABLE | 관리자 출퇴근 이상 없음 확인 시각 |
| `close_checklist_snapshot` | `jsonb` | NOT NULL, DEFAULT `'[]'::jsonb` | 마감 시점 확인한 매뉴얼 항목 ID·제목·필수 여부·체크 여부 스냅샷 |
| `closing_handover_memo` | `text` | NULLABLE | 내일 오픈 전달사항 |
| `no_handover_issue` | `boolean` | NOT NULL, DEFAULT `false` | [전달할 특이사항 없음] 체크 여부 |
| `closed_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 마감 담당 관리자 |
| `closed_at` | `timestamptz` | NULLABLE | 서버 기준 실제 마감 시각 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 (`set_updated_at` 트리거) |

* **부분 유니크 인덱스:** `CREATE UNIQUE INDEX uq_daily_operations_single_open ON daily_operations (store_id) WHERE status = 'OPENED';` — 매장당 동시에 1개의 영업일만 `OPENED` 상태를 유지하도록 DB 레벨에서 중복 오픈을 원천 차단한다.
* **체크리스트 스냅샷 계약 (`open_checklist_snapshot` / `close_checklist_snapshot`):** 추후 `operation_manuals` 항목이 수정·삭제되더라도 과거 영업일 확인 이력이 보존되도록 DB RPC(`open_store`/`close_store`)가 `operation_manuals` 현재 행과 클라이언트의 체크 결과를 결합해 아래 4필드 배열을 서버에서 직접 조립·저장한다.
  ```ts
  export interface ManualChecklistSnapshotItem {
    manual_id: string;
    title: string;
    is_required: boolean;
    checked: boolean;
  }
  ```

#### `attendance_logs` — 출퇴근 체크 및 관리자 보정 감사 로그
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 근태 기록 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `business_date` | `date` | NOT NULL | 최초 출근 기록의 영업일. 퇴근과 보정은 이 값을 유지 |
| `operation_id` | `uuid` | FK → `daily_operations(id)`, NULLABLE | 소속 영업일 ID (오픈 전 출근 체크 시 `NULL`, 매장 오픈 시 동일 `business_date` 행 자동 연결) |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 근무 직원 |
| `clock_in_at` | `timestamptz` | NULLABLE | 출근 시각 (서버 시각 또는 보정 시각) |
| `clock_in_lat` / `clock_in_lng` | `double precision` | NULLABLE | 출근 측정 위도/경도 |
| `clock_in_distance_m` | `double precision` | NULLABLE | 출근 시 매장과의 Haversine 거리 (m) |
| `clock_out_at` | `timestamptz` | NULLABLE | 퇴근 시각 (서버 시각 또는 보정 시각) |
| `clock_out_lat` / `clock_out_lng` | `double precision` | NULLABLE | 퇴근 측정 위도/경도 |
| `clock_out_distance_m` | `double precision` | NULLABLE | 퇴근 시 매장과의 Haversine 거리 (m) |
| `break_minutes` | `integer` | NULLABLE, `0` 이상 | 관리자가 확인한 실제 휴게 분. `NULL`은 미확인, `0`은 휴게 없음 |
| `no_open_resolution` | `text` | NULLABLE, `WORKED` / `VOID` | 영업일 경과 후 오픈 없이 남은 근태의 관리자 확인 결과 |
| `status` | `attendance_status` | NOT NULL, DEFAULT `'NORMAL'` | `NORMAL` / `ADJUSTED` |
| `adjusted_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 보정 관리자 (`OWNER`/`MANAGER`) |
| `adjusted_at` | `timestamptz` | NULLABLE | 보정 시각 |
| `adjustment_reason` | `text` | NULLABLE | 보정 사유 (감사 로그) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 (`set_updated_at` 트리거) |

* **유니크 제약:** `UNIQUE (store_id, business_date, profile_id)` (1영업일 1인 1레코드 기본; 분할 근무 필요 시 추후 확장)
* 같은 매장·직원의 미퇴근 행은 최대 한 건으로 제한한다. `VOID`는 미퇴근 판단에서 제외한다. 퇴근 시각은 출근 시각보다 늦어야 하며 휴게 분은 실제 경과 시간을 넘을 수 없다.
* `open_store`는 동일 매장·영업일의 미연결 근태를 오픈과 같은 트랜잭션에서 연결한다. 오픈 없이 영업일이 지난 경우 기존 `adjustAttendance`로 실제 근무(`WORKED`) 또는 미근무(`VOID`)를 확인한다. 둘 다 `operation_id IS NULL`과 `ADJUSTED` 감사 필드를 유지한다. `WORKED`에는 유효한 출퇴근 시각과 시급제의 실제 휴게 분이 필요하다. `VOID`는 시각과 사유를 보존하고 집계에서 제외한다. `VOID`로 확인한 행에 출퇴근 시각 전체 입력(일반 보정)을 보내면 `VOID_ATTENDANCE_NOT_ADJUSTABLE`로 거부한다. 그 경로는 확인 결과를 바꾸지 않아, 받아 주면 보정된 근무로 보이면서 급여에서 빠지기 때문이다. 실제로 근무한 날이면 `WORKED` 확인으로 시각과 함께 다시 종결한다.
* **미근무 확인의 복구([ADR-0021](../../adr/0021-미근무-확인-근태-복구와-근태-보정-기본-시각.md)).** `VOID`로 확인한 행을 `WORKED`로 다시 확인하는 것이 복구다. 처음 확인과 같은 경로라 같은 검사를 거친다: 사장·매니저(재직), 그 날짜에 오픈 행 없음, 지난 영업일, 정산월 미확정(`PAYROLL_LOCKED`), 사유 필수, 출퇴근 시각 범위, 시급제 휴게 필수. `WORKED` 확인의 휴게 분은 `0 <= break_minutes <= 새 출퇴근 사이 시간`이어야 하며 벗어나면 `INVALID_BREAK_MINUTES`로 거부한다. 복구하면 `adjusted_by`, `adjusted_at`, `adjustment_reason`이 복구한 사람·서버 시각·복구 사유로 바뀌고 같은 영업일의 `shifts.is_absent`가 풀린다. 감사 필드는 마지막 보정 1건만 담으므로 이전 미근무 확인의 보정자·사유는 행에 남지 않고 그때 나간 `ATTENDANCE_ADJUSTED` 알림에 남는다. RPC 반환값의 `previous_resolution`(이 호출 전의 확인 결과, 처음 확인이면 `null`)이 `VOID`이고 결과가 `WORKED`일 때 알림의 반영 내용에 복구임을 적는다.
* **관리자 보정 입력 검증([ADR-0012](../../adr/0012-근태-보정-입력-검증과-본인-보정-허용.md)).** `adjust_attendance`는 아직 오지 않은 영업일을 거부한다(`ADJUSTMENT_BUSINESS_DATE_IN_FUTURE`). 출근 시각은 해당 영업일 창(당일 06:00 ~ 다음 날 06:00 KST) 안이어야 한다(`CLOCK_IN_OUTSIDE_BUSINESS_DATE`). 퇴근 시각은 현재 시각 이전(`CLOCK_TIME_IN_FUTURE`)이고 출근 후 24시간 이내(`ATTENDANCE_SPAN_TOO_LONG`)여야 한다. 자정을 넘긴 새벽 퇴근과 영업일 창을 넘긴 늦은 퇴근은 이 범위 안에서 정상이다. 오픈 없이 지난 근태를 `WORKED`로 종결할 때도 같은 검사를 적용한다.
* 복구 목록(`[오픈·마감]`의 `미근무로 확인한 출근 기록`)은 사장·매니저 세션에서만 조회한다. 로그인한 매장의 `operation_id IS NULL`, `no_open_resolution = 'VOID'`, 지난 영업일 행을 기간 제한 없이 `business_date DESC, id DESC`로 30건씩 읽고 전체 건수를 함께 센다(`lib/operations/voided-attendance.ts`). 매장 프로필이나 급여 확정 월(`get_confirmed_payroll_months`) 조회가 실패하면 사장 제외와 확정 잠금 표시를 보장할 수 없으므로 목록을 읽지 않는다. 이 경우와 목록 조회 실패는 빈 목록과 구분해 화면에 알린다. 미연결 근태 확인 목록도 같은 조회나 목록 조회가 실패하면 보정 버튼이 있는 목록 대신 `[다시 불러오기]` 안내를 보여 준다.
* 매니저는 본인 근태도 보정할 수 있다. 보정자(`adjusted_by`)에 본인이 남고 `ATTENDANCE_ADJUSTED` 알림이 나가므로 사장이 사후에 확인한다.
* 휴게 분만 고치는 경우에도 사유가 필수이며 `adjusted_by`, `adjusted_at`, `adjustment_reason`을 남긴다. `status`는 기존 GPS 기록 상태를 그대로 둔다.

#### `payroll_runs` — 매장·정산월 확정 기록

* `(store_id uuid, year_month char(7))`를 기본 키로 사용한다. `year_month`는 유효한 `YYYY-MM`, `confirmed_by`는 소속 매장 사장 프로필 참조, `confirmed_at`은 서버 시각(`timestamptz`)으로 저장한다. 이 행의 존재를 해당 월의 확정 상태로 사용한다. 직원별 스냅샷이 0건인 달에도 월 잠금이 유지된다.

#### `payroll_snapshots` — 월별 확정 급여 불변 스냅샷 (시급제 · 월급제)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 스냅샷 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 대상 직원 |
| `year_month` | `char(7)` | NOT NULL (`YYYY-MM`), `(store_id, year_month)` 복합 FK → `payroll_runs` | 근태 `business_date`의 연월 |
| `pay_type_snapshot` | `pay_type` | NOT NULL | 해당 정산월 급여 형태 (`HOURLY` / `MONTHLY`) |
| `total_work_minutes` | `integer` | NOT NULL | 월 총 출퇴근 경과 시간을 합산한 뒤 분 단위로 절사한 표시 값 |
| `rounding_unit_snapshot` | `integer` | NULLABLE | 시급제의 월 절사 단위 |
| `monthly_salary_snapshot` | `integer` | NOT NULL, DEFAULT `0` | 해당 정산월에 적용한 고정 월급. 시급제는 `0` |
| `base_pay` | `integer` | NOT NULL | 시급제 월 합산 절사액 또는 고정 월급 |
| `allowances_json` | `jsonb` | NOT NULL, DEFAULT `'{}'::jsonb` | 시급제 계산 근거. `hourly_breakdown` 배열에 `business_date`, `worked_seconds`, `break_minutes`, `hourly_wage` 저장 |
| `adjustment_amount` | `integer` | NOT NULL, DEFAULT `0` | 월말 확정 시 사장 선택 조정 금액 (양수 보너스 / 음수 결근·공제 차감) |
| `adjustment_note` | `text` | NULLABLE | 선택 조정 금액 사유 메모 |
| `total_pay` | `integer` | NOT NULL, CHECK (`total_pay >= 0`) | 총 지급액 (`GREATEST(0, base_pay + adjustment_amount)`) |
| `adjusted_count` | `integer` | NOT NULL, DEFAULT `0` | 해당 월 근태 보정 건수 |
| `confirmed_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 확정자 (`OWNER`) |
| `confirmed_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 확정 시각 |

* `(store_id, profile_id, year_month)`를 유니크로 유지한다. `confirm_payroll`만 확정 행과 스냅샷을 생성하며 두 테이블의 확정 데이터는 수정·삭제할 수 없다. 로그인 세션의 DML 권한 회수에 더해, 두 테이블에 `UPDATE`·`DELETE`·`TRUNCATE`를 거부하는 트리거(`PAYROLL_RECORD_IMMUTABLE`)를 걸어 테이블 소유자·`service_role` 경로에서도 막는다. 확정한 달을 되돌리는 절차는 없다. 귀속 월에 `payroll_runs`가 있으면 해당 월 정산 입력을 변경할 수 없다(`409 PAYROLL_LOCKED`).
* **지급 대상:** 사장을 제외한 직원 중 입·퇴사 영업일 구간이 정산월과 겹치거나 그달에 실제 근무가 확인된 사람을 포함한다. `is_active`는 앱 접근에만 사용한다. 고정 월급은 근무 0건이어도 집계한다. 관리자 정산과 내 급여(`/payroll`)의 확정 전 예상은 같은 판정(`isEligiblePayrollTarget`)을 쓰며, 내 급여는 대상이 아닌 달에 금액 대신 안내를 표시한다.
* **근태 집계:** `attendance_logs.business_date`의 연월을 기준으로 연결된 `CLOSED` 영업일 또는 `no_open_resolution = 'WORKED'`에 해당하는 완료 근태를 포함한다. 시급제는 유급 초에 시급을 곱한 값을 `numeric`으로 월 합산한다. `div(SUM((worked_seconds - break_minutes * 60) * hourly_wage::numeric), 3600 * rounding_unit) * rounding_unit`으로 월 기본급을 계산한다. `worked_seconds`는 출퇴근 간 경과 초, `rounding_unit`은 해당 월의 적용 단위다. 예상과 확정에 같은 산식을 사용한다. 월급제는 정산월에 유효한 월급, 중도 입사자는 입사일에 시작된 조건을 적용하고 일할 금액은 기존 조정란으로 반영한다.
* **확정 전 검증:** 다음 달 첫날 오전 6시(KST)부터 확정할 수 있다. 대상 월의 열린 영업일, 사장을 제외한 근태의 미연결·미퇴근, 사장 본인 근태의 미퇴근([ADR-0015](../../adr/0015-리뷰-후속-근무-담당-변경-사장-미퇴근-첫-급여-조건.md)), 시급제 실제 휴게 미확인, 지급 대상의 유효 급여 조건 누락이 있으면 `409 PAYROLL_UNRESOLVED`와 일자·대상·사유를 반환한다. `VOID`와 확인된 `WORKED`는 미연결 오류에서 제외한다. 검사를 통과하면 매장·월 확정 행과 직원별 스냅샷을 같은 트랜잭션에서 저장한다.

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
| `device_context` | `jsonb` | NOT NULL, DEFAULT `'{}'::jsonb` | 비식별 진단 정보 (`routePath`, `viewport`, `platform`, `appMode`(`standalone`/`browser`), `online`) — 서버에서 허용 키만 정제해 저장, PII·토큰 제외 |
| `status` | `inquiry_status` | NOT NULL, DEFAULT `'OPEN'` | `OPEN` / `IN_PROGRESS` / `RESOLVED` |
| `resolution_note` | `text` | NULLABLE | 처리 답변 메모 |
| `resolved_at` | `timestamptz` | NULLABLE | 해결 완료 시각 (`RESOLVED`로 바뀐 DB 시각) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **로그인 세션 수정 범위(DB 2차 강제):** RLS는 행 단위라 열과 값을 가르지 못한다. 그래서 `BEFORE UPDATE` 트리거 `trg_support_inquiries_guard_session_update`가 로그인 세션의 직접 수정을 `status`·`resolution_note`로 제한한다. 작성자·분류·제목·본문 등 다른 열을 바꾸면 `SUPPORT_INQUIRY_COLUMN_READ_ONLY`로 거부한다. `resolved_at`은 보낸 값과 관계없이 DB가 정한다. `RESOLVED`로 바뀌면 `now()`, `RESOLVED`를 유지하면 이전 값, 다른 상태로 바뀌면 `NULL`이다. `auth.uid()`가 없는 경로(`service_role`, 개발자 대시보드 SQL)는 검사하지 않는다([ADR-0016](../../adr/0016-로그인-세션-직접-수정-열-제한-트리거.md)).

#### `recipes` — 매장 레시피북 (주류 / 음식)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 레시피 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `category` | `recipe_category` | NOT NULL | `'DRINK'`(주류: 생맥주 푸어링 4종·사케) / `'FOOD'`(음식: 안주) |
| `name` | `text` | NOT NULL | 메뉴명 (예: `생맥주 - 퍼펙트`, `생맥주 - 밀코`, `가라아게`) |
| `image_path` | `text` | NULLABLE | Supabase Storage `recipe-images` 경로 (선택) |
| `ingredients` | `jsonb` | NOT NULL, DEFAULT `'[]'::jsonb` | 정형 재료·준비물 리스트 `[{ "name": string, "amount": string }]` (빈 배열 `[]` 허용) |
| `description` | `text` | NOT NULL | 푸어링 각도·따르는 방법 / 사케 서빙 / 안주 조리·플레이팅 설명 |
| `display_order` | `integer` | NOT NULL, DEFAULT `0` | 노출 정렬 우선순위 (예: `퍼펙트 → 클래식 → 퓨어 → 밀코` 순 고정) |
| `created_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 등록자 (`OWNER`) |
| `updated_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 최종 수정자 (`OWNER`) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **인덱스:** `CREATE INDEX idx_recipes_store_category ON recipes (store_id, category, display_order, name);`

#### `operation_manuals` — 오픈·마감 매뉴얼 항목
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 매뉴얼 항목 ID |
| `store_id` | `uuid` | FK → `stores(id) ON DELETE CASCADE`, NOT NULL | 소속 매장 |
| `phase` | `manual_phase` | NOT NULL | `'OPEN'`(오픈 매뉴얼) / `'CLOSE'`(마감 매뉴얼) |
| `title` | `text` | NOT NULL | 절차 제목 (예: `탄산(CO2) 메인 밸브 잠금`, `생맥주 타워 드립 트레이 세척`) |
| `description` | `text` | NULLABLE | 상세 실행 방법·주의사항 |
| `image_path` | `text` | NULLABLE | Supabase Storage `manual-images` 경로 (선택적 참고 사진) |
| `is_required` | `boolean` | NOT NULL, DEFAULT `false` | 오픈·마감 완료 전 필수 체크 강제 여부 |
| `display_order` | `integer` | NOT NULL, DEFAULT `0` | 절차 실행 정렬 순서 |
| `created_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 등록자 (`OWNER`) |
| `updated_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 최종 수정자 (`OWNER`) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **인덱스:** `CREATE INDEX idx_operation_manuals_store_phase ON operation_manuals (store_id, phase, display_order);`

#### `supply_requests` — 매장 필요 물품 보드
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 필요 물품 요청 ID |
| `store_id` | `uuid` | FK → `stores(id) ON DELETE CASCADE`, NOT NULL | 소속 매장 |
| `item_name` | `text` | NOT NULL | 물품명 (예: `키친타월`, `레몬`, `종이컵`, `예비 탄산`) |
| `quantity_note` | `text` | NULLABLE | 수량·규격 메모 (예: `2박스`, `대용량`) |
| `urgency` | `supply_urgency` | NOT NULL, DEFAULT `'NORMAL'` | `'NORMAL'`(보통) / `'URGENT'`(긴급) |
| `status` | `supply_request_status` | NOT NULL, DEFAULT `'NEEDED'` | `'NEEDED'`(필요함) / `'PURCHASED'`(구매 완료) |
| `requested_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 등록 직원 (`OWNER`/`MANAGER`/`CREW`) |
| `purchased_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 구매 완료 처리자 (`OWNER`/`MANAGER`, DB가 `current_profile_id()`로 기록) |
| `purchased_at` | `timestamptz` | NULLABLE | 구매 완료 처리 시각 (DB `now()`) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **인덱스:** `CREATE INDEX idx_supply_requests_store_status ON supply_requests (store_id, status, urgency DESC, created_at DESC);`
* **로그인 세션 수정 범위(DB 2차 강제):** RLS는 행 단위라 "내용 수정"과 "상태 전환", 열과 값을 가르지 못한다. 그래서 `BEFORE UPDATE` 트리거 `trg_supply_requests_guard_purchased`(`_guard_purchased_supply_request`)가 로그인 세션의 직접 수정을 제한한다([ADR-0016](../../adr/0016-로그인-세션-직접-수정-열-제한-트리거.md)).
  * 바꿀 수 있는 열은 `item_name`·`quantity_note`·`urgency`·`status`뿐이다. 등록자·등록 시각 등 다른 열을 바꾸면 `SUPPLY_REQUEST_COLUMN_READ_ONLY`로 거부한다.
  * `purchased_by`·`purchased_at`은 보낸 값과 관계없이 DB가 정한다. `PURCHASED`로 바뀌면 `current_profile_id()`·`now()`, `PURCHASED`를 유지하면 이전 값, `NEEDED`면 `NULL`이다.
  * `PURCHASED` 행의 물품명·수량 메모·긴급 여부 변경은 사장이 아니면 거부한다(`PURCHASED_SUPPLY_REQUEST_READ_ONLY`). 내용이 그대로인 구매 완료 처리·되돌리기는 통과하며, 되돌린 뒤에는 미완료 건이므로 매니저도 내용을 고칠 수 있다.
  * `auth.uid()`가 없는 경로(`service_role`, 서버 전용 RPC)는 검사하지 않는다.

### 1.3 Supabase Storage 비공개 버킷 (`inquiry-screenshots`, `recipe-images`, `manual-images`)
* **공통 정책 ([ADR-0006](../../adr/0006-클라이언트-직통-storage-업로드-및-고유-uuid-경로.md)):** 비공개(Private) 버킷, 허용 MIME(`image/jpeg`, `image/png`, `image/webp`), 최대 파일 크기 **5MB**. 프론트엔드에서 최대 폭 `1280px`로 리사이즈·압축한 뒤 **클라이언트에서 Supabase Storage로 직접 업로드**하고 Server Action에는 경로 문자열만 전달한다.
* **고유 파일 UUID 경로 규칙:** 매 업로드마다 새 고유 UUID(`file_uuid = crypto.randomUUID()`)를 부여하며, DB 업데이트 성공 후 **`old_image_path !== new_image_path`**인 경우에만 이전 파일을 서버에서 Best-Effort 삭제한다.
* **크기 검사 순서 (`lib/storage/images.ts`의 `prepareImageForUpload`):** 5MB 제한은 원본이 아니라 **리사이즈한 결과**에 적용한다. 폰 카메라 원본(5MB 초과)도 긴 변 `1280px`로 줄인 결과가 5MB 이하면 업로드한다. 클라이언트 제한값(`MAX_IMAGE_BYTES`)과 허용 MIME은 버킷의 `file_size_limit`(`5242880`)·`allowed_mime_types`와 같은 값으로 유지한다.
  * 허용 MIME이 아닌 파일(HEIC 등)과 원본 30MB 초과 파일은 디코딩하지 않고 거부한다.
  * 줄일 수 없는 파일(디코딩 실패, 캔버스 미지원)은 원본이 5MB 이하일 때만 그대로 업로드하고, 5MB를 넘으면 사유를 안내하며 거부한다.
  * 긴 변이 `1280px` 이하여도 원본이 5MB를 넘으면 같은 크기로 다시 압축한다. PNG는 PNG로, 그 외는 JPEG(품질 0.85)으로 압축한다.
* **저장하지 않은 업로드 정리 (Best-Effort):** 사진은 파일을 고르는 순간 버킷에 올라가므로, 편집 창(레시피·매뉴얼·개발자 문의)은 **이번 편집에서 올렸고 아직 저장되지 않은 파일**을 ① 다른 사진으로 교체 ② `사진 제거`·`첨부 제거` ③ 저장 없이 닫기·화면 이탈 ④ 닫힌 뒤 업로드 완료 시점에 `discardUnsavedUpload` Server Action으로 삭제 요청한다(`lib/storage/unsaved-uploads.ts`).
  * 이미 레코드가 가리키는 기존 파일은 `사진 제거`를 눌러도 저장 전에는 지우지 않는다(저장 없이 닫으면 기존 사진 유지). 기존 파일 정리는 위 `old !== new` 규칙대로 DB 커밋 후 서버가 수행한다.
  * 서버는 세션·역할·경로 모양(`{store_id}/{file_uuid}.{ext}` 또는 `{store_id}/{reporter_id}/{file_uuid}.{ext}`)을 검증하고, **어떤 레코드도 그 경로를 가리키지 않을 때만** 삭제한다. 참조 확인이 실패하면 삭제하지 않는다.
  * 삭제 실패는 사용자에게 알리지 않으며 닫기·교체·저장 흐름을 막지 않는다. 탭 종료·앱 강제 종료·오프라인 상태에서는 요청을 보낼 수 없어 미연결 파일이 남을 수 있다(정리 배치는 두지 않는다 — ADR-0006).
* **Signed URL 만료 처리:** Signed URL 유효 시간은 **5분**(`SIGNED_URL_TTL_SECONDS = 300`)이며 서버가 화면을 렌더할 때 발급한다. 만료된 주소로 사진을 불러오지 못하면 깨진 이미지 대신 자리표시와 `[다시 불러오기]`를 보여 주고, 서버 도달을 확인한 뒤 `router.refresh()`로 주소를 재발급한다(`components/store/SignedImage.tsx`). 자동 재발급은 사진당 1회이며 동시에 실패한 사진은 갱신 1회로 묶는다(없는 파일로 인한 무한 갱신 방지). 서버가 주소를 발급하지 못한 사진(`image_path`는 있으나 URL 없음)도 같은 자리표시를 보여 준다.
* **`inquiry-screenshots` (개발자 문의 스크린샷):**
  * 경로 규칙: `{store_id}/{reporter_id}/{file_uuid}.{ext}`
  * Storage RLS: `(storage.foldername(name))[1] = current_store_id()::text`, 업로드는 본인 폴더(`(storage.foldername(name))[2] = current_profile_id()::text`)만 허용. 열람은 본인(`CREW`/`MANAGER`) 및 소속 매장 `OWNER`가 앱 상세 화면(`/support/<id>`) 진입 시 신선한 단기 Signed URL로 수행.
* **`recipe-images` (매장 레시피 대표 이미지):**
  * 경로 규칙: `{store_id}/{file_uuid}.{ext}`
  * Storage RLS: `(storage.foldername(name))[1] = current_store_id()::text` 기준 소속 매장 재직자 전원(`OWNER`/`MANAGER`/`CREW`) `SELECT` 허용(신선한 단기 Signed URL), `INSERT`/`UPDATE`/`DELETE`는 **`OWNER` 단독** 허용.
  * **고아 파일 정리:** `updateRecipe`(이미지 교체·제거) 및 `deleteRecipe` 시 DB 커밋 성공 후 이전 `image_path`(`old !== new`)를 서버에서 Best-Effort 삭제해 무료 티어 1GB 스토리지 누수를 방지한다.
* **`manual-images` (오픈·마감 매뉴얼 참고 사진):**
  * 경로 규칙: `{store_id}/{file_uuid}.{ext}`
  * Storage RLS: `(storage.foldername(name))[1] = current_store_id()::text` 기준 소속 매장 재직자 전원(`OWNER`/`MANAGER`/`CREW`) `SELECT` 허용(신선한 단기 Signed URL), `INSERT`/`UPDATE`/`DELETE`는 **`OWNER` 단독** 허용.
  * **고아 파일 정리:** `updateManual`(이미지 교체·제거) 및 `deleteManual` 시 DB 커밋 성공 후 이전 `image_path`(`old !== new`)를 서버에서 Best-Effort 삭제해 무료 티어 1GB 스토리지 누수를 방지한다.

---

## 2. M1 PostgreSQL RLS 정책 및 헬퍼 보안

공통 RLS 원칙([`context.md` 7절](../../context.md#7-공통-보안--rls--시크릿-관리))에 따라 모든 M1 테이블에 RLS를 활성화한다.

### 2.1 RLS 헬퍼 함수 및 `SECURITY DEFINER` 가드
* `current_profile_id()`, `current_store_id()`, `current_user_role()`은 `profiles` RLS 평가 시 무한 재귀(`42P17`)를 방지하고 search_path 하이재킹과 퇴사자 접근을 막기 위해 반드시 아래와 같이 선언한다:
  * **`SECURITY DEFINER STABLE SET search_path = public`**
  * 내부 조회 조건: **`WHERE auth_user_id = auth.uid() AND is_active = true`**
  * 실행 권한: `REVOKE ALL ON FUNCTION ... FROM PUBLIC; GRANT EXECUTE ON FUNCTION ... TO authenticated;`
* `SECURITY DEFINER` 함수는 `SET search_path = public`을 지정하고 참조 객체의 스키마를 명시한다. `PUBLIC`과 `anon`의 기본 실행 권한을 회수한다. 세션 기반 RPC(`redeem_invite_code`, `request_shift_change`)는 `authenticated`에 실행 권한을 부여하고 함수 내부에서 `auth.uid()`를 검증한다. `request_shift_change`는 소속 매장·역할 검증도 수행하며, `redeem_invite_code`는 아직 프로필이 없는 로그인 사용자를 처리한다. 매장 행 잠금을 쓰는 함수는 매장 → 프로필 → 초대 코드 순서로 잠근다. `redeem_invite_code`도 코드 행을 잠그기 전에 매장을 먼저 잠가 재발급·퇴사 처리와 교착(`40P01`)이 나지 않게 한다.
* **퇴사자(`is_active = false`) 완전 차단:** 헬퍼 함수가 `NULL`을 반환하므로 과거 급여 명세·매장 허브(레시피북·매뉴얼·필요 물품)를 포함한 모든 테이블 RLS가 즉시 차단되며, Next.js 세션 가드에서도 `/auth/inactive`로 리다이렉트한다.

* **서버 전용 쓰기.** 아래 권한 표에서 서버 경유 쓰기로 표시한 테이블(`profiles`, `employee_pay_profiles`, `employee_pay_terms`, `invite_codes`, `shifts`)과 `daily_operations`, `attendance_logs`, `payroll_runs`, `payroll_snapshots`는 로그인 세션의 직접 DML 권한을 회수하고 읽기 정책만 유지한다. 서버 전용 상태 전이·관리자 쓰기 RPC(`create_staff_profile`, `update_staff_name`, `review_shift`, `record_attendance`, `open_store`, `close_store`, `adjust_attendance`, `confirm_payroll` 및 관련 관리자 쓰기)는 `PUBLIC`, `anon`, `authenticated`의 `EXECUTE`를 회수하고 `service_role`에만 부여한다. Next.js는 세션에서 얻은 `auth_user_id`를 서버 전용 클라이언트로 전달한다. RPC는 해당 계정의 활성 프로필·매장·역할과 대상 매장을 잠금 안에서 재확인한다.

* **서버 전용 읽기 조회([ADR-0011](../../adr/0011-m1-서버-전용-읽기-조회.md)).** RLS 세션으로는 해당 역할에 보이지 않지만 화면에 필요한 최소 값은 반환 컬럼을 고정한 `service_role` 전용 함수(`SECURITY DEFINER STABLE SET search_path = public`, `PUBLIC`·`anon`·`authenticated` `EXECUTE` 회수)로 읽는다. 호출 계약은 서버 전용 쓰기 RPC와 같고(`p_actor_auth_user_id` 전달 → 함수 안에서 `is_active = true` 프로필·역할 재확인), 읽기 전용이므로 매장 잠금은 걸지 않는다. 금액·연락처·계좌·마감 전달사항·체크리스트·담당자 식별자는 싣지 않는다.

  | 함수 | 호출 가능 역할 | 반환 컬럼 | 사용 화면 (`frontend/src/lib/operations/server-lookups.ts` 경유) |
  | :--- | :--- | :--- | :--- |
  | `get_staff_break_defaults(p_actor_auth_user_id)` | `OWNER`, `MANAGER` (`CREW`는 `FORBIDDEN_ROLE`) | 소속 매장 직원(사장 제외)의 `profile_id`, `effective_from`, `pay_type`, `default_break_minutes` | 일일 마감 STEP 1 휴게 프리필, 오픈 없이 지난 근태 보정 프리필 |
  | `get_store_operation_states(p_actor_auth_user_id, p_from, p_to)` | 소속 매장 재직자 전원 | 기간 안의 영업일과 현재 `OPENED` 영업일의 `id`, `business_date`, `status`, `opened_at`, `closed_at` | 홈 매장 상태·이전 영업일 미마감 경고, 내 급여 인정 근태 판정, 오픈·마감 화면 미마감 경고, 근무표 마감일 표시 |
  | `get_confirmed_payroll_months(p_actor_auth_user_id)` | `OWNER`, `MANAGER` (`CREW`는 `FORBIDDEN_ROLE`) | 소속 매장의 급여 확정 월 `year_month` (확정자·확정 시각·금액 제외) | 오픈·마감의 미연결 근태 확인·미근무 확인 복구 목록, 일일 마감, 근무표의 `급여 확정 잠금` 표시 ([ADR-0027](../../adr/0027-매니저-급여-확정-월-잠금-표시-서버-전용-조회.md)). 호출 실패 시 사장만 RLS 세션 조회로 대체하고 매니저는 실패로 처리 |

  초대 코드 본인 확인 미리보기도 같은 방식의 서버 전용 함수 `lookup_invite_code(p_actor_auth_user_id, p_code)`로 읽는다. 유효한 코드면 코드·만료 시각·매장명과 대상 프로필의 이름·역할·재직 여부·연결 여부만 돌려주고(`auth_user_id` 미포함), 틀린 코드는 시도 제한 카운터에 실패로 기록한다. 이 함수는 카운터를 쓰므로 `STABLE`이 아니다.

  위 두 함수의 호출이 실패하면 페이지는 기존 RLS 세션 조회로 대체한다. `loadStoreOperationStates`는 세션 조회까지 실패하면 빈 목록이 아니라 `{ ok: false }`를 돌려준다. 내 급여는 이때 예상 금액 대신 재시도 안내를 표시하고, 금액을 보여 주지 않는 홈·오픈·마감·근무표는 영업일 상태가 없는 것으로 표시한다. 세션 조회로 대체된 결과(`source: "session"`)에는 `CREW`가 읽을 수 없는 마감 영업일이 빠져 있으므로, `CREW`의 내 급여는 이 경우에도 재시도 안내를 표시한다(근무표와 같은 `isOperationHistoryComplete` 판정). 관리자 정산(`/admin?tab=pay`)은 서버 전용 조회를 쓰지 않고 `OWNER` 세션으로 직접 읽으며, 정산에 쓰는 조회 7개 중 하나라도 실패하면 금액과 확정 버튼 대신 재시도 안내를 표시한다. `lookup_invite_code`는 대체 조회가 없다. 함수가 없거나 호출이 실패하면 미리보기를 멈추고 재시도를 안내한다(시도 제한을 거치지 않는 직접 조회 금지). 컬럼 계약과 역할·매장 격리는 `backend/supabase/tests/m1_server_read_lookups.sql`이 검증한다.

### 2.2 테이블별 RLS 매트릭스

아래 표의 `SELECT` 범위는 `backend/supabase/tests/m1_rls_select_matrix.sql`이 역할별 로그인 세션(퇴사자·프로필 없는 계정·다른 매장 포함)으로 검증한다. 표를 바꾸면 그 테스트의 기대 행 수도 함께 바꾼다.

| 테이블 | `OWNER` | `MANAGER` | `CREW` |
| :--- | :--- | :--- | :--- |
| `stores` | 소속 매장 SELECT / UPDATE | 소속 매장 SELECT | 소속 매장 SELECT |
| `profiles` | 소속 매장 SELECT (등록·이름 수정·비활성화는 서버 경유) | 소속 매장 SELECT (이름·역할·재직여부만, PII 0%) | 소속 매장 SELECT (이름·역할·재직여부만, PII 0%) |
| `employee_pay_profiles`, `employee_pay_terms` | 소속 매장 SELECT (등록·급여 변경은 서버 경유) | **본인 행만 SELECT** (다른 직원의 급여 형태·기본 휴게 분은 서버 전용 `get_staff_break_defaults` 경유, 금액 제외) | **본인 행만 SELECT** |
| `invite_codes` | 소속 매장 SELECT (발급·재발급·만료는 서버 경유) | 접근 불가 | 코드 검증·바인딩은 `redeem_invite_code` RPC 경유 |
| `invite_code_attempts` | 접근 불가 | 접근 불가 | 접근 불가 (시도 제한 함수 내부에서만 사용) |
| `shifts` | 소속 매장 SELECT (일정·결재·미근무 변경은 서버 경유) | 소속 매장 SELECT (일정·결재·미근무 변경은 서버 경유) | 본인 행 SELECT (변경 신청은 `request_shift_change` RPC 경유) |
| `daily_operations` | 소속 매장 SELECT | 소속 매장 SELECT | 오픈 권한(`is_open_shift`, 미근무 처리 제외) 배정이 **오늘 영업일**이거나 **지금 열려 있는(`OPENED`) 영업일**일 때만, 그 영업일의 `OPENED` 행과 그 직전 마감(`CLOSED`) 행 SELECT 허용. 지난(마감된) 배정과 앞날 배정은 인정하지 않음([ADR-0023](../../adr/0023-크루-영업일-조회를-오늘-또는-열린-영업일-배정으로-한정.md)). 영업일 상태·오픈/마감 시각은 서버 전용 `get_store_operation_states` 경유(전달사항·체크리스트 제외) |
| `attendance_logs` | 소속 매장 SELECT | 소속 매장 SELECT | 본인 행 SELECT |
| `payroll_runs` | 소속 매장 SELECT | 접근 불가 (확정 월 `year_month`만 서버 전용 `get_confirmed_payroll_months` 경유) | 접근 불가 |
| `payroll_snapshots` | 소속 매장 SELECT | 본인 행 SELECT | 본인 행 SELECT |
| `support_inquiries` | 소속 매장 SELECT / INSERT / UPDATE(상태·답변 메모만. 다른 열 변경 거부와 `resolved_at` 기록은 DB 트리거 `trg_support_inquiries_guard_session_update`(1.2절)가 강제) | 본인 행 SELECT / INSERT | 본인 행 SELECT / INSERT |
| `recipes` | 소속 매장 전체 CRUD | 소속 매장 SELECT 전용 | 소속 매장 SELECT 전용 |
| `operation_manuals` | 소속 매장 전체 CRUD | 소속 매장 SELECT 전용 | 소속 매장 SELECT 전용 |
| `supply_requests` | 소속 매장 SELECT / INSERT / DELETE, UPDATE(물품명·수량 메모·긴급 여부·상태만. 구매자·구매 시각은 DB가 채움 — 1.2절 트리거) | 소속 매장 SELECT / INSERT / UPDATE(구매 완료·재오픈·수정. 바꿀 수 있는 열과 구매자·구매 시각 기록은 사장과 같다. RLS는 행 상태·등록자를 구분하지 않으며, 완료(`PURCHASED`) 건의 내용 수정 차단은 `updateSupplyRequest` Server Action이 강제하고, 로그인 세션 경로는 DB 트리거 `trg_supply_requests_guard_purchased`(1.2절)로도 2차 강제) / 본인 미완료(`NEEDED`) 건 DELETE | 소속 매장 SELECT / INSERT / 본인 미완료(`NEEDED`) 건 UPDATE(물품명·수량 메모·긴급 여부, `WITH CHECK (status = 'NEEDED' AND purchased_by IS NULL AND purchased_at IS NULL)`) · DELETE |

* **개발자(`DEVELOPER`) 문의 상태 갱신:** M1에서는 개발자가 Supabase `Developer` 권한(대시보드/SQL 또는 추후 운영 도구)으로 `support_inquiries`의 `status`·`resolution_note`·`resolved_at`을 갱신하며, `OWNER`도 앱 내에서 상태·메모를 갱신할 수 있다.

---

## 3. Next.js App Router 서버 인터페이스 및 내부 모듈 명세

모든 서버 비즈니스 로직은 **Next.js App Router 단일 TypeScript 런타임(`frontend/src/`)**으로 통합하며, 별도 Deno Edge Function을 두지 않는다. 모든 요청은 `@supabase/ssr` 서버 클라이언트로 인증 세션(`supabase.auth.getUser()`)과 재직 중인 `profiles`(`is_active = true`)의 역할·`store_id`를 검증한다.

### 3.1 `POST /api/attendance/verify-gps` & 공통 서버 GPS 헬퍼 (`frontend/src/lib/gps/verify.ts`)
* **목적:** 클라이언트 좌표 조작 및 시계 변조를 방지하고 서버 기준 Haversine 거리 검증 및 출퇴근 체크 수행. 공통 Haversine 검증 로직은 `lib/gps/verify.ts`로 분리해 `/api/attendance/verify-gps`, `openStore`(`OWNER` 미출근 오픈), `closeStore`(`MANAGER` 마감 동시 퇴근)에서 단일 재사용한다.
* **인증:** `@supabase/ssr` 쿠키 세션 검증 (`auth.getUser()` 실패 시 `401`, `is_active = false` 시 `403 INACTIVE_PROFILE`).
* **Request JSON:**
  ```json
  {
    "action": "CLOCK_IN | CLOCK_OUT",
    "latitude": 37.508123,
    "longitude": 127.108456,
    "accuracy": 18.5
  }
  ```
* **검증 및 상태 전이 가드:**
  1. 인증 사용자 재직 `profiles` 및 소속 `stores` 조회.
  2. `lib/gps/verify.ts` Haversine 공식으로 매장 기준 좌표와의 거리(`distance_m`) 산출.
  3. `distance_m > stores.allowed_radius_m`이면 `403` + `{ "ok": false, "code": "OUT_OF_RADIUS", "distance_m": 78.4, "allowed_radius_m": 40 }` 반환.
     * 본문이 JSON 객체가 아니면(`null`·배열·문자열·파싱 실패 포함) `400 INVALID_PAYLOAD`, `action`·좌표가 잘못되면 `400 INVALID_ACTION` / `INVALID_COORDINATES`를 JSON으로 반환한다.
     * `accuracy`는 요청 계약에 포함되지만 서버 판정에는 쓰지 않는다. 정확도 불량 시 재측정 유도는 클라이언트(`M1-B01`) 책임이며, 서버는 거리만으로 통과·거절을 결정한다.
  4. GPS를 통과하면 서버 전용 `record_attendance` RPC를 호출한다. RPC는 매장 잠금을 획득하고 시각·권한·영업일 상태를 검증한다.
     * **`CLOCK_IN`**은 오전 6시 기준 `business_date`를 사용한다. 이전 영업일이 열려 있으면 `409 PREV_OPERATION_UNCLOSED`, 해당 영업일이 마감됐으면 `409 OPERATION_CLOSED`를 반환한다. 같은 영업일에 출근 기록이 있거나 기존 미퇴근 행이 있으면 `409 ALREADY_CLOCKED_IN`을 반환한다. 같은 영업일이 `OPENED`이면 연결하고 오픈 전이면 `operation_id = NULL`로 저장한다.
     * **`CLOCK_OUT`**은 같은 매장·직원의 미퇴근 행을 찾는다. 없으면 `409 NOT_CLOCKED_IN`을 반환한다. 기존 영업일과 `operation_id`는 유지하고 서버 시각·좌표·거리만 갱신한다.
  5. 쓰기 전 대상 영업일이 속한 월의 확정 여부를 검사한다. 잠긴 월은 `409 PAYROLL_LOCKED`를 반환한다.
  6. 커밋 성공 후 Next.js `after()` 내부에서 `notifyDiscord("ATTENDANCE_SHIFT", ...)`를 비동기 호출해 `#출퇴근-근무표`에 알림 발송 후 `200` 반환.

### 3.2 `frontend/src/lib/discord/notify.ts` (서버 전용 내부 디스코드 발송 모듈)
* **목적:** 공개 HTTP 엔드포인트를 만들지 않고 Next.js 서버 내부에서만 호출되는 공용 발송 함수 `notifyDiscord(channel, payload)`를 제공해, 클라이언트 위조 알림 호출을 원천 차단한다.
* **보안 경계:** 파일 최상단에 `import "server-only";`를 선언해 클라이언트 번들 포함 및 외부 직접 호출을 차단한다.
* **함수 계약:**
  ```ts
  export type DiscordChannelKey =
    | "ATTENDANCE_SHIFT"   // #출퇴근-근무표 (벌컥 근태봇)
    | "OPERATIONS"         // #오픈-마감 (벌컥 운영봇)
    | "DEVELOPER_SUPPORT"  // #개발자-문의 (벌컥 서포트봇)
    | "PURCHASE_ORDERS"    // #발주-매입 (벌컥 발주봇, M3)
    | "FINANCE_TAX";       // #경영-세무 (벌컥 세무봇, M4)

  export async function notifyDiscord(
    channel: DiscordChannelKey,
    payload: DiscordMessagePayload
  ): Promise<void>;
  ```
* **M1 전송 구현:**
  * Cloudflare 런타임 Secrets: `DISCORD_WEBHOOK_ATTENDANCE`, `DISCORD_WEBHOOK_OPERATIONS`, `DISCORD_WEBHOOK_SUPPORT`, 선택 `DISCORD_DEVELOPER_USER_ID` (`dev`는 테스트 채널, `prod`는 실제 매장 관제실 채널 분리).
  * 요청 페이로드에 채널별 `username`(`벌컥 근태봇` / `벌컥 운영봇` / `벌컥 서포트봇`)과 구조화된 `embeds[]`를 담아(아바타는 페이로드로 보내지 않고 Discord 채널 Webhook 설정값을 따른다) Discord Webhook API로 `POST` 전송한다. 추후 M3~M4에서 Bot REST API로 교체할 때도 호출부 수정 없이 이 단일 내부 모듈만 교체한다.
  * `INQUIRY_CREATED` 발송 시 `category === "URGENT"`이고 `DISCORD_DEVELOPER_USER_ID`가 설정되어 있으면 `content`에 `<@DISCORD_DEVELOPER_USER_ID>` 멘션을 포함한다. Embed에는 스크린샷 첨부 여부와 관계없이 **앱 내 상세 확인 링크(`https://<app-domain>/support/<inquiry_id>`)**를 항상 포함하며, 스크린샷은 만료되는 Signed URL을 싣지 않고 이 링크로 확인한다. `<app-domain>`은 환경 변수 `NEXT_PUBLIC_APP_URL`(`lib/config/app-url.ts`에서 `http(s)` origin만 허용)로만 결정하며, 호출자가 조작할 수 있는 요청 헤더(`Host` / `X-Forwarded-Host`)로 대체하지 않는다. 값이 없거나 잘못되면 서버 로그를 남기고 상대 경로(`/support/<inquiry_id>`)만 싣되 문의 저장은 정상 완료한다.
  * 모든 발송에 `allowed_mentions: { "parse": [] }`를 넣어 `@everyone`·`@here`·역할·사용자 멘션 파싱을 끈다(직원 입력 텍스트가 누군가를 호출하지 못하게 함). `URGENT` 문의의 개발자 멘션만 `allowed_mentions.users = [DISCORD_DEVELOPER_USER_ID]`로 허용한다. `DISCORD_DEVELOPER_USER_ID`가 숫자 ID(snowflake) 형식이 아니면 멘션 없이 알림만 발송한다(잘못된 ID를 `users`에 넣으면 Discord가 메시지 전체를 거부함).
* **장애 격리 (Non-Blocking):**
  * 호출부에서는 반드시 Next.js `after(() => notifyDiscord(...))` (Cloudflare Workers `ctx.waitUntil` 자동 연동)로 실행해 응답 지연과 조기 종료를 모두 방지한다.
  * `AbortController` 기반 **최대 3초 타임아웃** 적용. HTTP 429 · 5xx · 네트워크 오류 시 예외를 전파하지 않고 구조화된 오류 로그만 남긴 뒤 정상 종료한다.
  * Layer 2 상주 AI 봇(M1.5)이 Embed를 안정적으로 파싱할 수 있도록 일관된 필드명(`영업일`, `담당자`, `시각`, `문의 유형`, `화면 경로` 등)을 유지한다.

### 3.3 도메인 상태 전이 서버 경계 (Next.js Server Actions + 원자적 PG RPC)
오픈·마감·출퇴근·근태 보정·급여 확정은 서버 전용 RPC를 경유한다. 해당 상태와 정산 입력을 변경하는 트랜잭션(근무 일정·미근무 처리·급여 조건·입퇴사일 포함)은 매장 행의 `FOR UPDATE` 잠금을 먼저 얻고, 서버 시각을 한 번 읽어 상태·권한·월 잠금을 재검사한 후 커밋한다. 근태 쓰기와 월 확정도 같은 잠금을 사용한다. 알림은 커밋 완료 후 `after()`에서 실행한다.

| Server Action (`frontend/src/app/actions/`, 접미사 `Action` 생략 표기) | 권한 검증 | 핵심 트랜잭션 처리 (서버 `now()` 기준) | 후속 비동기 알림 (`after`) |
| :--- | :--- | :--- | :--- |
| `previewInviteCode` | 로그인 완료(`auth.uid()` 존재) | `service_role` 전용 `lookup_invite_code` RPC: 계정당 시도 제한 확인 → 유효한 코드면 대상 직원 이름·역할·매장명 반환, 틀린·만료·사용된 코드는 실패 1회로 기록하고 남은 횟수 반환. RPC가 실패하면(함수 미배포 포함) 재시도 안내만 반환 | *(없음)* |
| `redeemInviteCode` | 로그인 완료(`auth.uid()` 존재) | `redeem_invite_code` RPC(`SECURITY DEFINER`): 계정당 시도 제한 확인(15분에 5회 실패 시 `INVITE_ATTEMPTS_EXCEEDED`) → 매장 잠금 뒤 `used_at IS NULL AND expires_at > clock_timestamp()` 검증(트랜잭션 시작 시각 `now()`가 아니라 잠금을 얻은 뒤의 시각이라, 잠금을 기다리는 동안 커밋한 재발급·퇴사 처리로 만료된 코드도 거부) → `profiles.auth_user_id = auth.uid()` + `invite_codes.used_at = now()` 원자적 갱신 (Day-0 `OWNER` 선물 코드 포함). 성공은 `{ ok: true, ... }`, 틀린·만료·사용된 코드는 `{ ok: false, remaining_attempts }`로 반환 | *(없음)* |
| `createStaffProfile` | `OWNER` | `service_role` 전용 `create_staff_profile` RPC(`MANAGER`/`CREW` 전용): `profiles`, 입사일이 담긴 `employee_pay_profiles`, 입사일에 시작하는 `employee_pay_terms`(`default_break_minutes` 기본 `0` 포함), `invite_codes`를 함께 생성 | *(없음)* |
| `updateStaffPayProfile` / `deactivateStaff` / `reissueInviteCode` | `OWNER` | 급여 조건 적용일 기록·확정 월 변경 차단(월중 시급 변경 시 `pay_type = 'HOURLY'`·`rounding_unit` 일치 검증, 바로 뒤에 오는 월중 조건과도 같은 조건을 다시 검증해 어긋나면 `PAY_TERM_CONFLICT_WITH_LATER_TERM`). 연락처·계좌는 값을 보내지 않으면(`NULL`·빈 문자열) 그대로 두고, 지울 때만 `p_clear_phone`·`p_clear_bank_account`를 보낸다. `updateStaffPayProfile`과 `update_staff_pay_profile`은 퇴사일 인자를 받지 않는다. 퇴사일은 `deactivateStaff`(`deactivate_staff`)로만 기록하며, 재직 중인 직원에게 퇴사일을 넣거나 기록된 퇴사일을 지우는 경로는 없다([ADR-0026](../../adr/0026-퇴사일은-퇴사-처리에서만-기록.md)). 시급제 조건을 새로 만들 때 기본 휴게 분·절사 단위를 보내지 않으면 그 시점에 유효한 시급제 조건의 값을 이어받는다 / 마지막 근무 영업일 기록 및 계정 비활성화(본인 차단·미사용 코드 만료) / 기존 미사용 코드 만료 후 재발급 | *(없음)* |
| `updateStaffName` | `OWNER` | `service_role` 전용 `update_staff_name` RPC: 매장 잠금 뒤 사장의 활성·역할을 다시 확인하고, 같은 매장의 사장이 아닌 프로필(재직·퇴사 모두)의 `profiles.name`만 앞뒤 공백을 뺀 1~20자로 바꾼다(어기면 `INVALID_STAFF_NAME`, 다른 매장·사장 프로필은 `STAFF_NOT_FOUND`). 직급·재직 여부는 바꾸지 않는다. 확정 급여 스냅샷은 이름 대신 `profile_id`를 담으므로 고치지 않으며, 확정한 달도 새 이름으로 보인다. 화면(`M1-B07` 수정 모달)은 급여·재직 정보를 먼저 저장하고 이름이 바뀐 경우에만 이어서 호출한다 | *(없음)* |
| `updateStoreSettings` | `OWNER` | 소속 `stores` 좌표(`latitude`/`longitude`) 및 `allowed_radius_m`(30~50m 범위 검증) 갱신. 대상 매장은 브라우저 값이 아니라 서버 세션의 프로필로 정하며, 세션·프로필을 확인하지 못하면 쓰지 않고 거부한다. `/admin`은 매장 행을 읽지 못하면 대체 좌표를 채우지 않고 저장 폼을 보여 주지 않는다 | *(없음)* |
| `updateDefaultShiftHours` | `OWNER` | 소속 `stores`의 평일·주말 기본 근무 시간 4개 열을 갱신한다. 값은 영업일 00:00 KST부터 센 분이며 DB CHECK와 같은 규칙(30분 단위, 06:00~익일 06:00, 출근 < 퇴근)을 서버에서 먼저 검증한다. 대상 매장은 서버 세션의 프로필로 정하고, RLS(`stores_update_owner`)가 사장 외 수정을 2차로 막는다. `/admin`·`/shifts`는 이 열을 GPS 설정과 따로 읽어, 읽지 못하면 `/admin`은 저장 폼을 숨기고 `/shifts`는 코드 기본값(평일 17:00~23:00, 주말 17:00~익일 01:00)으로 시작한다 | *(없음)* |
| `openStore` | `OWNER`, 출근 완료 `MANAGER`, 출근 완료 오픈 권한 `CREW` | 미출근 `OWNER` GPS 검증 후 `open_store` 호출. 오전 6시 영업일 기준으로 이전 미마감·동일 영업일 마감 여부, 출근·배정 권한, 전달사항과 필수 매뉴얼 확인을 검증한다. `OPENED` 생성과 동일 매장·영업일 미연결 근태를 한 번에 연결한다 | `STORE_OPENED` (`#오픈-마감`) |
| `adjustAttendance` | `OWNER`, `MANAGER` | `adjust_attendance`에서 정산월 잠금과 실제 출퇴근 순서를 검증하고 `ADJUSTED`, `adjusted_by`, `adjusted_at`, `adjustment_reason`을 기록한다. 영업일·출퇴근 시각 범위 검증은 1.2절 `attendance_logs` 참고. 휴게 분만 고칠 때(`breakOnly`)는 출퇴근 시각과 기존 상태를 그대로 두고 사유·보정자·보정 시각을 기록한다. 화면에서는 마감 STEP 1의 완료 근태 `[시각 보정]`에서 출근·퇴근 입력(시각·익일 여부)을 처음 값 그대로 두고 휴게만 바꿨을 때 이 경로로 보낸다. 마감 뒤 휴게를 고치는 화면은 없다. 알림에 넣는 대상 직원 이름과 시각은 RPC 반환값을 쓴다. 지난 영업일의 미연결 기록은 해당 날짜에 오픈 행이 없을 때만 `WORKED` 또는 `VOID`로 종결한다. `VOID`로 확인한 기록은 같은 조건에서 `WORKED`로 복구할 수 있고(`/operations`의 `미근무로 확인한 출근 기록`), 알림의 복구 표시는 화면 입력이 아니라 RPC 반환값 `previous_resolution`으로 정한다. `VOID`가 아닌 실제 근무 보정 시 동일 영업일 `shifts.is_absent`는 자동 해제된다. 저장 뒤 `/`, `/operations`, `/operations/close`, `/payroll`, `/admin`, `/shifts`를 다시 읽게 한다 | `ATTENDANCE_ADJUSTED` (`#출퇴근-근무표`, 휴게 분만 고친 경우 포함) |
| `markShiftAbsent` | `OWNER`, `MANAGER` | 영업일과 `payroll_runs`를 확인한다. 잠긴 월은 `409 PAYROLL_LOCKED`를 반환한다. 미출근 예정자만 `shifts.is_absent = true`와 사유를 저장한다(마감 전 지각 출근 또는 비-`VOID` 보정 시 `is_absent` 자동 해제; 급여·근무일수는 `attendance_logs` 단일 기준) | *(없음)* |
| `closeStore` | `OWNER`, `MANAGER` | 휴게 맵을 먼저 검증한다: 값이 `0` 이상의 정수가 아니거나 그 근태의 근무 시간을 넘으면 RPC를 부르지 않고 직원 이름이 들어간 `INVALID_BREAK_MINUTES` 문구로 돌려준다(RPC는 값을 정수로 바꾼 뒤 범위를 검사해, 정수가 아닌 값이 형 변환 오류와 일반 오류 문구로 끝나기 때문). 이름과 근무 시간은 로그인한 매장의 그 영업일 근태에서 읽고, 읽지 못하면 정수·부호만 검사한다. 퇴근 기록이 없는 행(동시 퇴근하는 매니저 본인)의 상한과 최종 범위 검사는 RPC가 한다. 동시 퇴근 선택 시 GPS 검증 후 `close_store` 호출. 기존 `OPENED` 영업일과 정산월 잠금을 확인한다. 동시 퇴근은 서버 시각으로 같은 트랜잭션에서 먼저 기록한다. STEP 1에서 전달받은 시급제 `break_minutes` 맵(화면은 관리자가 직접 수정한 행만 전송하며, 미수정 행은 서버가 기록된 휴게 분 또는 해당 영업일 유효 조건의 `default_break_minutes`, 기본 `0분`으로 확정)을 동일 트랜잭션에서 일괄 저장하고, 사장을 제외한 미해결 출퇴근·근무 예정자, 시급제 휴게 분(`0 <= break_minutes <= 경과 시간`), 관리자 확인, 필수 매뉴얼·전달사항을 검사해 하나라도 실패하면 동시 퇴근을 포함한 전체 쓰기를 되돌린다. 통과 시 마감 확인 시각·서버 조립 체크리스트 스냅샷·전달사항·마감자·시각을 저장해 `CLOSED`로 종결하고 미처리 필요 물품 건수를 요약한다 | `STORE_CLOSED` (`#오픈-마감`) *(동시 퇴근 시 `CLOCK_OUT` 병행)* |
| `createShift` / `updateShift` / `deleteShift` | `OWNER`, `MANAGER` | 소속 `store_id`의 재직자 대상 `shifts` 등록·수정·삭제 (담당자를 바꾸지 않는 수정은 재직 여부를 보지 않아 퇴사자의 지난 일정도 시간을 고칠 수 있고, 퇴사자에게 새로 배정하면 `INVALID_SHIFT_PROFILE` — Issue #64, `scheduled_start_at < scheduled_end_at`, 이미 `CLOSED`된 영업일 변경 차단, 이미 출근 기록(`attendance_logs`)이 존재하는 일정 삭제 차단, 담당자를 바꿀 때 대기 중(`PENDING`) 대타·변경 요청이 있으면 `SHIFT_REQUEST_PENDING`, 이전 담당자의 출근 기록이 있으면 `SHIFT_HAS_ATTENDANCE`로 차단([ADR-0015](../../adr/0015-리뷰-후속-근무-담당-변경-사장-미퇴근-첫-급여-조건.md)), **같은 직원·같은 영업일 일정은 1건**: 등록하거나 담당자를 바꿀 때 그 직원에게 같은 날 일정이 이미 있으면 `SHIFT_ALREADY_EXISTS`. RPC가 먼저 검사하고, RPC 밖의 쓰기는 유니크 인덱스 `uq_shifts_store_date_profile`이 거부한다. 나눠 근무하는 날은 한 건의 시간 범위로 등록한다 — [ADR-0014](../../adr/0014-같은-직원-같은-영업일-근무-일정-1건.md) · [ADR-0024](../../adr/0024-근무-일정-유니크-인덱스와-중복-시-중단.md)) | *(없음)* |
| `requestShiftChange` | 본인 `CREW` / `MANAGER` | `request_shift_change` RPC(`SECURITY DEFINER`): 본인 소유·당일(미마감·미출근·미결근) 및 미래 영업일·`request_status !== 'PENDING'`·자기 자신 대타 금지·동일 매장 재직자(`is_active = true`, `OWNER` 제외) 대타 검증·`requested_start_at < requested_end_at` 검증 후 허용 컬럼만 제한 수정. 알림의 대타 이름은 검증된 대타 ID로 서버가 읽는다 | `SHIFT_REQUESTED` (`#출퇴근-근무표`) |
| `reviewShift` | `OWNER`, `MANAGER` | `service_role` 전용 `review_shift` RPC: `request_status`(`APPROVED`/`REJECTED`), `reviewed_by`, `reviewed_at = now()` 반영 + `APPROVED` 시 마감 여부와 **원래 담당자 미출근·미결근 상태 재검사** 후 대타(`original_profile_id` 보존 후 `profile_id` 갱신) 및 변경 시각(`scheduled_start_at`/`scheduled_end_at`) 원자 반영. 대타 직원에게 같은 영업일 일정이 이미 있으면 `SHIFT_ALREADY_EXISTS:SUBSTITUTE`로 승인을 거부한다(대타 직원이 그날 이미 출근 체크한 것은 막지 않는다). 영업일과 요청자·대타 이름을 반환하며 알림은 이 값으로 만든다 | `SHIFT_REVIEWED` (`#출퇴근-근무표`) |
| `confirmPayroll` | `OWNER` | `confirm_payroll`에서 입력 정산월과 조정 대상 및 정산 입력을 검증한다. 사장은 급여 대상이 아니지만, 정산월 안에 사장의 미퇴근 근태(출근 O·퇴근 X·`VOID` 아님)가 있으면 `UNCLOSED_ATTENDANCE`로 확정을 보류한다(확정 뒤에는 그 행을 퇴근·보정할 수 없어 사장의 다음 출근이 막히기 때문 — [ADR-0015](../../adr/0015-리뷰-후속-근무-담당-변경-사장-미퇴근-첫-급여-조건.md)). 1.2절의 집계 계약대로 월 확정 행과 불변 스냅샷을 일괄 저장한다. 재확정 요청은 기존 확정 상태를 반환한다 | *(급여 PII 보호 — 디스코드 미발송)* |
| `createSupportInquiry` | `OWNER`, `MANAGER`, `CREW` | `support_inquiries` INSERT(`status = 'OPEN'`, `screenshot_path` 소속 `store_id/profile_id` 접두사 검증, `device_context` 비식별 검증) | `INQUIRY_CREATED` (`#개발자-문의`) |
| `updateInquiryStatus` | `OWNER` | 소속 매장 `support_inquiries`의 `status`, `resolution_note` 갱신. 액션이 보내는 `resolved_at`(Next.js 서버 시각)은 쓰지 않고 DB 트리거가 `RESOLVED` 전환 때 `now()`로 기록한다(1.2절) | *(없음)* |
| `createRecipe` / `updateRecipe` / `deleteRecipe` | **`OWNER` 단독** | `recipes` INSERT/UPDATE/DELETE(`image_path` 소속 `store_id` 접두사 검증, `ingredients` 정형 JSON 검증, DB 커밋 후 `old !== new`일 때 이전 `recipe-images` 파일 Best-Effort 정리) | *(현장 매뉴얼 편집 — 디스코드 미발송)* |
| `createManual` / `updateManual` / `deleteManual` | **`OWNER` 단독** | `operation_manuals` INSERT/UPDATE/DELETE(`phase`·`is_required`·`display_order` 반영, `image_path` 소속 `store_id` 접두사 검증, DB 커밋 후 `old !== new`일 때 이전 `manual-images` 파일 Best-Effort 정리) | *(현장 매뉴얼 편집 — 디스코드 미발송)* |
| `discardUnsavedUpload` | 레시피·매뉴얼 사진: **`OWNER` 단독** / 문의 스크린샷: `OWNER`, `MANAGER`, `CREW` 본인 폴더 | 저장하지 않은 업로드 파일 Best-Effort 삭제. 경로 모양·소속 `store_id`(문의는 `profile_id`까지) 검증 후 `recipes.image_path` / `operation_manuals.image_path` / `support_inquiries.screenshot_path` 어디에도 참조가 없을 때만 Storage에서 삭제. 실패해도 예외를 던지지 않음 | *(없음)* |
| `createSupplyRequest` | `OWNER`, `MANAGER`, `CREW` | `supply_requests` INSERT(`status = 'NEEDED'`, `requested_by = current_profile_id()`, `urgency`) | **`urgency === 'URGENT'` 시에만** `SUPPLY_URGENT_REQUESTED` (`#오픈-마감`) |
| `markSupplyPurchased` / `reopenSupplyRequest` / `updateSupplyRequest` / `deleteSupplyRequest` | 구매 완료·재오픈: `OWNER`, `MANAGER` / 수정: `OWNER` 전체, `MANAGER` 미완료(`NEEDED`) 건 전체(타인 등록 건 포함), `CREW` 본인 `NEEDED` 건 / 삭제: `OWNER` 전체, `MANAGER`·`CREW` 본인 `NEEDED` 건 | `markSupplyPurchased`: `status = 'NEEDED'` 조건을 걸어 `status = 'PURCHASED'` 기록. `purchased_by = current_profile_id()`, `purchased_at = now()`은 DB 트리거가 채운다(1.2절, 액션이 보내는 처리자·Next.js 서버 시각은 쓰지 않음). 이미 구매 완료된 건은 건드리지 않아 두 사람이 거의 동시에 눌러도 처음 처리자·시각이 남음 / `reopenSupplyRequest`: `status = 'PURCHASED'` 조건을 걸어 `status = 'NEEDED'` 복원(`purchased_by`·`purchased_at`은 DB 트리거가 `NULL`로 비움) / `updateSupplyRequest`: `OWNER`가 아니면 `status = 'NEEDED'` 조건을 걸어 완료 건 수정을 차단(등록자 범위는 RLS가 판정) / `deleteSupplyRequest`: RLS(등록자·`NEEDED`)가 판정 / 네 액션 모두 `.select("id")`로 반영된 행을 확인해 **0행이면 실패 응답**(PostgREST는 조건·RLS에 걸려 0행이 처리돼도 오류를 내지 않음) | *(피로도 방지 — 디스코드 미발송)* |

### 3.4 `POST /api/cron/daily-sync` (정기 배치 · Keep-Alive Route Handler)
* **인증:** 요청 헤더 `X-Cron-Secret`과 Cloudflare 런타임 시크릿 `CRON_SECRET`을 상수 시간 비교(timing-safe compare) 검증 (`401` 차단).
* **M1 동작:** Supabase `prod`에 경량 읽기 쿼리(`SELECT id FROM stores LIMIT 1`)를 실행해 무료 플랜 7일 미사용 휴면을 막고 `{ "ok": true, "mode": "keep_alive" }` 반환. (M4에서 구글 시트 단방향 덮어쓰기 동기화 통합)

---

## 4. PWA · 프론트엔드 및 배포 인프라 명세

### 4.1 PWA 및 다크 모드 토큰
* `frontend/public/manifest.json`: `name: "벌컥 (Bulkuk)"`, `short_name: "벌컥"`, `display: "standalone"`, `background_color: "#151715"`, `theme_color: "#151715"`.
* 브랜드 로고 자산: `frontend/public/brand/` 내 다크 모드 대응 SVG 자산 활용.
* Tailwind 커스텀 토큰 ([`DESIGN.md`](../../../DESIGN.md) 단일 원본 기준):
  * `bg-base: #151715`
  * `bg-surface: #20221F`
  * `accent-amber: #F7BA55`

### 4.2 배포 및 GitHub Actions 워크플로우
* **앱·서버 호스팅 (Cloudflare Workers/Pages + `@opennextjs/cloudflare`):** `wrangler.jsonc`에 `compatibility_flags: ["nodejs_compat"]`를 필수 설정한다. `dev` 브랜치 푸시 시 Preview/Dev 환경, `main` 브랜치 머지 시 Prod 환경 자동 배포(상업 이용 무료 허용).
* `ci.yml` (PR 및 `main`·`dev` 푸시): `frontend-verify`(`typecheck` → `lint` → `test` → `build`)와 `db-verify`(PostgreSQL 17에서 `backend/supabase/tests/run_db_tests.sh` — 마이그레이션 적용 + SQL 회귀·동시성·권한 테스트).
* `deploy-dev.yml` (`dev` 브랜치 푸시, 마이그레이션 변경 시): `supabase --workdir backend link` 후 `db push --remote --yes` (`dev` 프로젝트 대상 DB 마이그레이션 동기화).
* `deploy-prod.yml` (`main` 브랜치 머지, 마이그레이션 변경 시): `supabase --workdir backend link` 후 `db push --remote --yes` (`prod` 프로젝트 대상 DB 마이그레이션 동기화).
* `daily-maintenance-sync.yml` (`cron: '23 */4 * * *'` UTC = **4시간마다, 하루 6번**): `POST https://<prod-domain>/api/cron/daily-sync` (`X-Cron-Secret` 헤더 포함) 호출로 Supabase `prod` 7일 휴면을 막는다. 하루 1번(06:00 KST) 호출로는 2026-12-27에 정지 예고를 받아 횟수를 늘렸다. 2026-12-30부터 같은 방식으로 `https://<dev-domain>/api/cron/daily-sync`도 따로 호출해 `dev` 휴면도 막는다([`infra/supabase.md` 5절](../../infra/supabase.md#5-무료-플랜-7일-휴면-방지-keep-alive)).

---

## 5. M1 비기능 요구사항 (NFR)

* **응답 시간:** `/api/attendance/verify-gps` 및 오픈·마감 저장 Server Action 응답 **1.5초 이내** (디스코드 알림은 `after()` 비동기 처리로 핵심 응답 시간에 영향 없음).
* **외부 알림 장애 격리:** `notifyDiscord` 타임아웃 3초 제한, 실패 시 핵심 업무 저장 성공률 100% 보장 (Cloudflare `dev` 실배포에서 `after()` 완료 동작 실검증 필수).
* **정확성·감사 추적:**
  * 출퇴근·오픈·마감 시각은 100% 서버 타임스탬프 기준.
  * 관리자 근태 보정 시 `status = 'ADJUSTED'`, `adjusted_by`, `adjusted_at`, `adjustment_reason` 필수 기록. 휴게 분만 고친 경우는 `status`를 유지하고 나머지 세 값을 기록.
  * 월말 급여 확정(`payroll_runs`, `payroll_snapshots`)은 불변 레코드로 영구 보존(DB 트리거로 `UPDATE`·`DELETE`·`TRUNCATE` 차단).
  * 디스코드 알림에 넣는 직원 이름·영업일은 브라우저가 보낸 값이 아니라 RPC 반환값 또는 서버 조회 값만 사용.
* **가용성:** 4시간마다 도는 `/api/cron/daily-sync` 호출이 실패하면 GitHub Actions 이메일 알림 수신.

### 5.1 영업일·급여·쓰기 권한 인수 시나리오

| 시나리오 | 기대 결과 |
| :--- | :--- |
| 12월 2일 05:59와 06:00 신규 출근 | 다른 미해결 기록이 없으면 각각 12월 1일과 12월 2일 영업일에 귀속한다. 12월 1일이 계속 열려 있으면 06:00 신규 출근·오픈을 거절한다. |
| 11월 30일 오픈, 12월 1일 06:10 기존 직원 퇴근과 매니저 마감 | 퇴근과 마감을 11월 30일에 저장하고 해당 근무는 11월 급여에 한 번 포함한다. |
| 오픈 전 출근 ↔ 오픈 동시 요청, 신규 출근 ↔ 마감 동시 요청 | 오픈 전 근태를 누락 없이 연결한다. 출근이 먼저 저장되면 마감 검증 대상에 포함하고 마감이 먼저 성공하면 신규 출근을 거절한다. |
| 오픈 없이 끝난 영업일에 근태가 남음 | 관리자가 확인하기 전에는 월 확정을 보류한다. `WORKED`는 원래 영업일에 한 번 집계한다. `VOID`는 사유와 기록을 보존하고 금액에서 제외한다. |
| 월중 퇴사자와 근태 0건인 월급제 직원 | 퇴사자 급여에 해당 월 실제 근무를 포함하고, 지급 대상 월급제 직원의 기본급을 계산한다. |
| 월중 시급 변경과 실제 휴게 | 첫 근무 유급 3시간(출퇴근 3시간 30분, 실제 휴게 30분)에 12,000원, 이후 유급 2시간에 13,000원을 적용해 월 기본급 62,000원을 산출한다. |
| 미마감·미해결 근태·급여 조건 누락 또는 보정과 확정 경합 | 미해결 상태에서는 확정 행과 스냅샷이 모두 생성되지 않는다. 보정이 먼저 커밋되면 그 값을 정산에 반영하고, 확정이 먼저 커밋되면 뒤이은 보정을 `PAYROLL_LOCKED`로 거절한다. |
| 사장 로그인 세션으로 핵심 테이블 DML 또는 서버 전용 RPC 호출 | 사장을 포함한 직원 세션에서 직접 호출은 거절된다. 유효한 권한·입력을 가진 앱 경로는 정상 처리된다. |
