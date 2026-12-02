# M1 TRD — 1차 선물 버전 기술 요구사항 및 구현 명세

* **마일스톤:** M1 (Milestone 1)
* **연관 문서:** [M1 BRD](brd.md) · [M1 PRD](prd.md) · [M1 화면 정의서](screen-spec.md) · [`context.md`](../../context.md) · [`ADR 인덱스`](../../adr/README.md)

> 공통 시스템 아키텍처, 기술 스택, 2단계 환경 분리(`dev`/`prod`), 시크릿 격리 및 소유권 이관 절차는 [`context.md`](../../context.md)를, 각 설계 결정의 배경·기각 대안·트레이드오프는 [`docs/adr/`](../../adr/README.md)([ADR-0001](../../adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md)~[ADR-0009](../../adr/0009-주휴-야간수당-자동-계산-제외-및-단순-시급제-정산.md))을 따른다. 이 문서는 **M1 구현에 필요한 상세 DB 스키마, RLS 정책, Next.js 서버 인터페이스(Route Handlers · Server Actions · 내부 모듈), PWA 설정, 배치 및 NFR**을 정의한다. (Layer 2 상주 AI 봇용 `/api/bot-query` 및 정규화 `v_bot_*` Read Views는 M1.5 Bot Add-on 단계로 분리하여 [`docs/bots/README.md`](../../bots/README.md)에 정의한다.)

---

## 1. M1 데이터베이스 스키마 (`backend/supabase/migrations/`)

모든 시간 컬럼은 `timestamptz`를 사용하며, 매장 영업일 기준 타임존은 `Asia/Seoul` (KST)로 해석한다.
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
| `timezone` | `text` | NOT NULL, DEFAULT `'Asia/Seoul'` | 영업일 기준 타임존 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

#### `profiles` — 직원 공용 신원 (PII 0%)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 프로필 ID (초대 전 사전 생성 가능) |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `auth_user_id` | `uuid` | UNIQUE, FK → `auth.users(id)`, NULLABLE | 카카오 로그인 연결 후 바인딩 |
| `name` | `text` | NOT NULL | 직원 실명/호칭 |
| `role` | `user_role` | NOT NULL | `OWNER` / `MANAGER` / `CREW` |
| `is_active` | `boolean` | NOT NULL, DEFAULT `true` | 재직 여부 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **복합 유니크 제약:** `UNIQUE (id, store_id)` — `employee_pay_profiles` 복합 FK 참조용으로 매장 불일치를 DB 레벨에서 원천 차단한다.
* **설계 의도:** 시급·월급·계좌·연락처 등 민감정보(PII)를 `employee_pay_profiles`로 물리 분리함으로써, 소속 매장 전원이 별도 View 우회 없이 안전하게 동료 이름·역할을 `SELECT`할 수 있다.

#### `employee_pay_profiles` — 직원 급여 기준 및 민감정보 (PII 격리, 1:1)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `profile_id` | `uuid` | PK, NOT NULL | 대상 프로필 ID |
| `store_id` | `uuid` | NOT NULL | 소속 매장 (`(profile_id, store_id)` 복합 FK → `profiles(id, store_id) ON DELETE CASCADE`) |
| `pay_type` | `pay_type` | NOT NULL, DEFAULT `'HOURLY'` | 급여 형태 (`'HOURLY'` 시급제 / `'MONTHLY'` 월급제) |
| `hourly_wage` | `integer` | NOT NULL, DEFAULT `0`, CHECK (`hourly_wage >= 0`) | 시급 (원, `HOURLY` 시 사용 — 주휴 포함 단가 운영) |
| `monthly_salary` | `integer` | NOT NULL, DEFAULT `0`, CHECK (`monthly_salary >= 0`) | 고정 월급 (원, `MONTHLY` 시 사용) |
| `pay_rules` | `jsonb` | NOT NULL, DEFAULT `'{"break_policy":"STATUTORY","rounding_unit":10}'::jsonb` | 시급제 급여 규칙 (`MONTHLY` 시 미적용, 아래 JSON 계약 준수) |
| `phone` | `text` | NULLABLE | 연락처 (PII — 디스코드·집계 View 제외 대상) |
| `bank_account` | `text` | NULLABLE | 급여 계좌번호 (PII — 디스코드·집계 View 제외 대상) |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **`pay_rules` JSON 계약 (`HOURLY` 시급제 전용 — [ADR-0009](../../adr/0009-주휴-야간수당-자동-계산-제외-및-단순-시급제-정산.md)):**
  ```ts
  export interface EmployeePayRules {
    break_policy: "STATUTORY" | "NONE"; // STATUTORY: 4시간 이상 30분 / 8시간 이상 60분 공제
    rounding_unit: 1 | 10;              // 기본 10 (원 단위 절사 기준)
    // 주휴·야간수당 자동 계산은 M1 제외 (상시 5인 미만 + 주휴 시급 포함 운영; 추후 필요 시 jsonb 확장)
  }
  ```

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
| `is_open_shift` | `boolean` | NOT NULL, DEFAULT `false` | 당일 오픈 담당 배정 여부 |
| `is_absent` | `boolean` | NOT NULL, DEFAULT `false` | 일일 마감 시 미근무(결근/취소) 확정 여부 |
| `absent_note` | `text` | NULLABLE | 미근무 처리 사유 |
| `request_status` | `shift_request_status` | NOT NULL, DEFAULT `'NONE'` | 변경/대타 결재 상태 |
| `requested_substitute_id` | `uuid` | FK → `profiles(id)`, NULLABLE | 요청 대타 직원 |
| `requested_start_at` | `timestamptz` | NULLABLE | 시간 변경 요청 시 희망 시작 시각 |
| `requested_end_at` | `timestamptz` | NULLABLE | 시간 변경 요청 시 희망 종료 시각 |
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
| `open_checklist_snapshot` | `jsonb` | NOT NULL, DEFAULT `'[]'::jsonb` | 오픈 시점 확인한 매뉴얼 항목 ID·제목·필수 여부·체크 여부 스냅샷 |
| `attendance_confirmed_at` | `timestamptz` | NULLABLE | 관리자 출퇴근 이상 없음 확인 시각 |
| `close_checklist_snapshot` | `jsonb` | NOT NULL, DEFAULT `'[]'::jsonb` | 마감 시점 확인한 매뉴얼 항목 ID·제목·필수 여부·체크 여부 스냅샷 |
| `closing_handover_memo` | `text` | NULLABLE | 내일 오픈 전달사항 |
| `no_handover_issue` | `boolean` | NOT NULL, DEFAULT `false` | [전달할 특이사항 없음] 체크 여부 |
| `closed_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 마감 담당 관리자 |
| `closed_at` | `timestamptz` | NULLABLE | 서버 기준 실제 마감 시각 |

* **부분 유니크 인덱스:** `CREATE UNIQUE INDEX uq_daily_operations_single_open ON daily_operations (store_id) WHERE status = 'OPENED';` — 매장당 동시에 1개의 영업일만 `OPENED` 상태를 유지하도록 DB 레벨에서 중복 오픈을 원천 차단한다.
* **체크리스트 스냅샷 계약 (`open_checklist_snapshot` / `close_checklist_snapshot`):** 추후 `operation_manuals` 항목이 수정·삭제되더라도 과거 영업일 확인 이력이 보존되도록 아래 배열 형식으로 저장한다.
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
* **오픈 전 출근 연결(Backfill):** 매니저·오픈 담당 크루가 출근 체크를 먼저 완료한 뒤 매장 오픈을 실행하면, `open_store` DB 트랜잭션이 동일 `store_id`·`business_date`의 `operation_id IS NULL` 근태 행을 새 `daily_operations.id`에 자동 연결한다.

#### `payroll_snapshots` — 월별 확정 급여 불변 스냅샷 (시급제 · 월급제)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 스냅샷 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `profile_id` | `uuid` | FK → `profiles(id)`, NOT NULL | 대상 직원 |
| `year_month` | `char(7)` | NOT NULL (`YYYY-MM`) | 정산 대상 월 (`daily_operations.business_date` 연월 귀속) |
| `pay_type_snapshot` | `pay_type` | NOT NULL | 확정 시점 급여 형태 (`'HOURLY'` / `'MONTHLY'`) |
| `total_work_minutes` | `integer` | NOT NULL | 확정 총 근무 시간(분, 월급제 포함 근태 기록용) |
| `hourly_wage_snapshot` | `integer` | NOT NULL, DEFAULT `0` | 확정 시점 시급 (`HOURLY` 시 사용) |
| `monthly_salary_snapshot` | `integer` | NOT NULL, DEFAULT `0` | 확정 시점 월급 (`MONTHLY` 시 사용) |
| `base_pay` | `integer` | NOT NULL | 기본급 (`HOURLY`: 근무시간×시급 / `MONTHLY`: 고정 월급) |
| `allowances_json` | `jsonb` | NOT NULL, DEFAULT `'{}'::jsonb` | 휴게 공제 상세 기록 (주휴·야간수당은 M1 제외, 추후 확장 호환용 — [ADR-0009](../../adr/0009-주휴-야간수당-자동-계산-제외-및-단순-시급제-정산.md)) |
| `adjustment_amount` | `integer` | NOT NULL, DEFAULT `0` | 월말 확정 시 사장 선택 조정 금액 (양수 보너스 / 음수 결근·공제 차감) |
| `adjustment_note` | `text` | NULLABLE | 선택 조정 금액 사유 메모 |
| `total_pay` | `integer` | NOT NULL, CHECK (`total_pay >= 0`) | 총 지급액 (`GREATEST(0, base_pay + adjustment_amount)`) |
| `adjusted_count` | `integer` | NOT NULL, DEFAULT `0` | 해당 월 근태 보정 건수 |
| `confirmed_by` | `uuid` | FK → `profiles(id)`, NOT NULL | 확정자 (`OWNER`) |
| `confirmed_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 확정 시각 |

* **불변성 보장:** `UNIQUE (store_id, profile_id, year_month)` 적용 + RLS에서 `UPDATE` / `DELETE` 정책을 일절 부여하지 않아 DB 레벨 불변성 강제. 또한 `payroll_snapshots`가 존재하는 `year_month`의 과거 근태(`attendance_logs`)는 `adjustAttendance`에서 보정을 차단(`409 PAYROLL_LOCKED`)한다.
* **집계·귀속 기준:** `confirm_payroll`은 재직 직원(`profiles`, `OWNER` 제외) 기준 `LEFT JOIN`으로 `to_char(daily_operations.business_date, 'YYYY-MM') = year_month`이고 `daily_operations.status = 'CLOSED'`이며 `clock_in_at IS NOT NULL AND clock_out_at IS NOT NULL`인 확정 근태를 집계한다. (`MONTHLY` 직원은 출근 기록이 0건인 월에도 정산 대상에 포함해 `base_pay = monthly_salary_snapshot`으로 산출하고 필요 시 `adjustment_amount`로 조정)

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

#### `recipes` — 매장 레시피북 (주류 / 음식)
| 컬럼 | 타입 | 제약 / 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | PK, `gen_random_uuid()` | 레시피 ID |
| `store_id` | `uuid` | FK → `stores(id)`, NOT NULL | 소속 매장 |
| `category` | `recipe_category` | NOT NULL | `'DRINK'`(주류: 생맥주 푸어링 4종·사케) / `'FOOD'`(음식: 안주) |
| `name` | `text` | NOT NULL | 메뉴명 (예: `생맥주 - 퍼펙트`, `생맥주 - 밀코`, `명란 구이`) |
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
| `purchased_by` | `uuid` | FK → `profiles(id)`, NULLABLE | 구매 완료 처리자 (`OWNER`/`MANAGER`) |
| `purchased_at` | `timestamptz` | NULLABLE | 서버 기준 구매 완료 처리 시각 |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL, DEFAULT `now()` | 생성/수정 시각 |

* **인덱스:** `CREATE INDEX idx_supply_requests_store_status ON supply_requests (store_id, status, urgency DESC, created_at DESC);`

### 1.3 Supabase Storage 비공개 버킷 (`inquiry-screenshots`, `recipe-images`, `manual-images`)
* **공통 정책 ([ADR-0006](../../adr/0006-클라이언트-직통-storage-업로드-및-고유-uuid-경로.md)):** 비공개(Private) 버킷, 허용 MIME(`image/jpeg`, `image/png`, `image/webp`), 최대 파일 크기 **5MB**. 프론트엔드에서 최대 폭 `1280px`로 리사이즈·압축한 뒤 **클라이언트에서 Supabase Storage로 직접 업로드**하고 Server Action에는 경로 문자열만 전달한다.
* **고유 파일 UUID 경로 규칙:** 매 업로드마다 새 고유 UUID(`file_uuid = crypto.randomUUID()`)를 부여하며, DB 업데이트 성공 후 **`old_image_path !== new_image_path`**인 경우에만 이전 파일을 서버에서 Best-Effort 삭제한다.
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
  * **고아 파일 정리:** `updateManualItem`(이미지 교체·제거) 및 `deleteManualItem` 시 DB 커밋 성공 후 이전 `image_path`(`old !== new`)를 서버에서 Best-Effort 삭제해 무료 티어 1GB 스토리지 누수를 방지한다.

---

## 2. M1 PostgreSQL RLS 정책 및 헬퍼 보안

공통 RLS 원칙([`context.md` 7절](../../context.md#7-공통-보안--rls--시크릿-관리))에 따라 모든 M1 테이블에 RLS를 활성화한다.

### 2.1 RLS 헬퍼 함수 및 `SECURITY DEFINER` 가드
* `current_profile_id()`, `current_store_id()`, `current_user_role()`은 `profiles` RLS 평가 시 무한 재귀(`42P17`)를 방지하고 search_path 하이재킹과 퇴사자 접근을 막기 위해 반드시 아래와 같이 선언한다:
  * **`SECURITY DEFINER STABLE SET search_path = public`**
  * 내부 조회 조건: **`WHERE auth_user_id = auth.uid() AND is_active = true`**
  * 실행 권한: `REVOKE ALL ON FUNCTION ... FROM PUBLIC; GRANT EXECUTE ON FUNCTION ... TO authenticated;`
* 모든 `SECURITY DEFINER` RPC(`redeem_invite_code`, `request_shift_change`, `review_shift` 등) 역시 `SET search_path = public` 및 `REVOKE EXECUTE FROM anon`을 강제한다.
* **퇴사자(`is_active = false`) 완전 차단:** 헬퍼 함수가 `NULL`을 반환하므로 과거 급여 명세·매장 허브(레시피북·매뉴얼·필요 물품)를 포함한 모든 테이블 RLS가 즉시 차단되며, Next.js 세션 가드에서도 `/auth/inactive`로 리다이렉트한다.

### 2.2 테이블별 RLS 매트릭스

| 테이블 | `OWNER` | `MANAGER` | `CREW` |
| :--- | :--- | :--- | :--- |
| `stores` | 소속 매장 SELECT / UPDATE | 소속 매장 SELECT | 소속 매장 SELECT |
| `profiles` | 소속 매장 전체 CRUD | 소속 매장 SELECT (이름·역할·재직여부만, PII 0%) | 소속 매장 SELECT (이름·역할·재직여부만, PII 0%) |
| `employee_pay_profiles` | 소속 매장 전체 CRUD | **본인 행만 SELECT** (타인 시급·월급·계좌·연락처 차단) | **본인 행만 SELECT** (타인 시급·월급·계좌·연락처 차단) |
| `invite_codes` | 소속 매장 CRUD | 접근 불가 | 코드 검증·바인딩은 `redeem_invite_code` RPC 경유 |
| `shifts` | 소속 매장 전체 CRUD | 소속 매장 SELECT / INSERT / UPDATE(결재·미근무 처리) / DELETE | 본인 행 SELECT (직접 UPDATE 금지 — 전용 `request_shift_change` RPC만 허용) |
| `daily_operations` | 소속 매장 전체 CRUD | 소속 매장 SELECT (오픈·마감 쓰기는 Next.js 서버 경유) | 당일 `is_open_shift = true`(오픈 담당)인 경우 직전 마감 `closing_handover_memo` 및 당일 `OPENED` 상태 SELECT 허용 (오픈 쓰기는 Next.js 서버 경유) |
| `attendance_logs` | 소속 매장 SELECT (보정은 Next.js 서버 경유) | 소속 매장 SELECT (보정은 Next.js 서버 경유) | 본인 행 SELECT (출퇴근 체크 쓰기는 `/api/attendance/verify-gps`에서 Service Role로 수행) |
| `payroll_snapshots` | 소속 매장 SELECT / INSERT (UPDATE·DELETE 불가) | 본인 행 SELECT | 본인 행 SELECT |
| `support_inquiries` | 소속 매장 SELECT / INSERT / UPDATE(상태·답변 메모) | 본인 행 SELECT / INSERT | 본인 행 SELECT / INSERT |
| `recipes` | 소속 매장 전체 CRUD | 소속 매장 SELECT 전용 | 소속 매장 SELECT 전용 |
| `operation_manuals` | 소속 매장 전체 CRUD | 소속 매장 SELECT 전용 | 소속 매장 SELECT 전용 |
| `supply_requests` | 소속 매장 전체 CRUD | 소속 매장 SELECT / INSERT / UPDATE(구매 완료·재오픈·본인 미완료 수정) / 본인 미완료(`NEEDED`) 건 DELETE | 소속 매장 SELECT / INSERT / 본인 미완료(`NEEDED`) 건 UPDATE(`WITH CHECK (status = 'NEEDED' AND purchased_by IS NULL AND purchased_at IS NULL)`) · DELETE |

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
  4. **`CLOCK_IN` 가드:**
     * 현재 `status = 'OPENED'` 영업일이 있고 `(now() - opened_at) > interval '18 hours'`이면 전일 마감 누락으로 간주해 `409 PREV_OPERATION_UNCLOSED` 반환(어제 영업일에 오귀속 방지).
     * 귀속 대상 `business_date`에 이미 출근 기록(`clock_in_at IS NOT NULL`)이 있으면 `409 ALREADY_CLOCKED_IN` 반환.
     * 통과 시 `OPENED` 영업일(또는 오픈 전이면 `operation_id = NULL`, `business_date = (now() AT TIME ZONE 'Asia/Seoul')::date`)에 서버 `now()`로 기록.
  5. **`CLOCK_OUT` 가드:**
     * 본인 소속 매장의 미퇴근 활성 행(`clock_in_at IS NOT NULL AND clock_out_at IS NULL`)을 조회(자정 경과 포함). 없으면 `409 NOT_CLOCKED_IN` 반환.
     * 통과 시 해당 행에 서버 `now()`로 `clock_out_at`·좌표·거리 업데이트.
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
  * 요청 페이로드에 채널별 `username`(`벌컥 근태봇` / `벌컥 운영봇` / `벌컥 서포트봇`), `avatar_url`, 구조화된 `embeds[]`를 담아 Discord Webhook API로 `POST` 전송한다. 추후 M3~M4에서 Bot REST API로 교체할 때도 호출부 수정 없이 이 단일 내부 모듈만 교체한다.
  * `INQUIRY_CREATED` 발송 시 `category === "URGENT"`이고 `DISCORD_DEVELOPER_USER_ID`가 설정되어 있으면 `content`에 `<@DISCORD_DEVELOPER_USER_ID>` 멘션을 포함한다. 스크린샷이 첨부된 경우 만료되는 Signed URL 대신 **앱 내 상세 확인 링크(`https://<app-domain>/support/<inquiry_id>`)**를 Embed에 포함한다.
* **장애 격리 (Non-Blocking):**
  * 호출부에서는 반드시 Next.js `after(() => notifyDiscord(...))` (Cloudflare Workers `ctx.waitUntil` 자동 연동)로 실행해 응답 지연과 조기 종료를 모두 방지한다.
  * `AbortController` 기반 **최대 3초 타임아웃** 적용. HTTP 429 · 5xx · 네트워크 오류 시 예외를 전파하지 않고 구조화된 오류 로그만 남긴 뒤 정상 종료한다.
  * Layer 2 상주 AI 봇(M1.5)이 Embed를 안정적으로 파싱할 수 있도록 일관된 필드명(`영업일`, `담당자`, `시각`, `문의 유형`, `화면 경로` 등)을 유지한다.

### 3.3 도메인 상태 전이 서버 경계 (Next.js Server Actions + 원자적 PG RPC)
모든 시간 기록의 서버 타임스탬프(`now()`) 강제, 컬럼 변조 방지, 그리고 DB 커밋 직후 비동기 `after(() => notifyDiscord(...))` 호출을 일관되게 보장하기 위해 아래 상태 전이는 모두 Next.js Server Actions로 처리한다. 다중 테이블 원자성이 필요한 작업만 최소한의 PostgreSQL RPC를 호출한다.

| Server Action (`frontend/src/app/actions/`) | 권한 검증 | 핵심 트랜잭션 처리 (서버 `now()` 기준) | 후속 비동기 알림 (`after`) |
| :--- | :--- | :--- | :--- |
| `redeemInviteCode` | 로그인 완료(`auth.uid()` 존재) | `redeem_invite_code` RPC(`SECURITY DEFINER`): `used_at IS NULL AND expires_at > now()` 검증 → `profiles.auth_user_id = auth.uid()` + `invite_codes.used_at = now()` 원자적 갱신 (Day-0 `OWNER` 선물 코드 포함) | *(없음)* |
| `createStaffProfile` | `OWNER` | `create_staff_profile` RPC: `profiles` + `employee_pay_profiles`(`HOURLY`/`MONTHLY`) + `invite_codes` 원자적 생성 (소속 `store_id` 강제) | *(없음)* |
| `updateStaffPayProfile` / `deactivateStaff` / `reissueInviteCode` | `OWNER` | 급여 조건(`pay_type`·시급·월급·`pay_rules`) 수정 / 퇴사 비활성화(`is_active = false`, **`OWNER` 본인 비활성화 자폭 차단** + 미사용 초대 코드 만료) / 초대 코드 재발급(동일 `profile_id`의 기존 미사용 코드 즉시 만료 후 신규 발급) | *(없음)* |
| `updateStoreSettings` | `OWNER` | 소속 `stores` 좌표(`latitude`/`longitude`) 및 `allowed_radius_m`(30~50m 범위 검증) 갱신 | *(없음)* |
| `openStore` | `OWNER`, 출근 완료 `MANAGER`, 출근 완료 오픈 담당 `CREW` | 미출근 `OWNER`인 경우 `lib/gps/verify.ts`로 서버 GPS 반경 직접 검증(단일 왕복) → `open_store` RPC: 전일 미마감 차단 + 오픈 필수 매뉴얼(`phase = 'OPEN' AND is_required = true`) 체크 완료 서버 2차 검증 → `daily_operations` 생성(`OPENED`, `opened_at`, `prev_handover_confirmed_at`, `open_checklist_snapshot`) → 동일 `business_date`의 미연결 `attendance_logs.operation_id` 자동 backfill | `STORE_OPENED` (`#오픈-마감`) |
| `adjustAttendance` | `OWNER`, `MANAGER` | 대상 `business_date` 연월의 `payroll_snapshots` 기확정 여부 검증(확정 시 `409 PAYROLL_LOCKED` 차단) → `attendance_logs` 보정(`status = 'ADJUSTED'`, `adjusted_by`, `adjusted_at = now()`, `adjustment_reason`) | `ATTENDANCE_ADJUSTED` (`#출퇴근-근무표`) |
| `markShiftAbsent` | `OWNER`, `MANAGER` | 대상 `business_date` 연월의 `payroll_snapshots` 기확정 여부 검증(확정 시 `409 PAYROLL_LOCKED` 차단) → 당일 미출근 근무 예정자 `shifts.is_absent = true`, `absent_note` 기록 (급여 미반영, 마감 데드락 방지) | *(없음)* |
| `closeStore` | `OWNER`, `MANAGER` | `MANAGER` 본인 미퇴근 & 동시 퇴근 옵션 선택 시 `lib/gps/verify.ts` 검증 후 → `close_store` RPC(단일 원자 트랜잭션): 본인 `attendance_logs.clock_out_at = now()`(`NORMAL`) 동시 기록 + 타 근무자 퇴근 미체크 0건 & 미해소 근무 예정자(`OWNER`·`is_absent` 제외) 0건 & 마감 필수 매뉴얼(`phase = 'CLOSE' AND is_required = true`) 체크 완료 서버 2차 검증 → `daily_operations` `attendance_confirmed_at`·`close_checklist_snapshot`·`closing_handover_memo`·`closed_by`·`closed_at = now()` 저장 및 `CLOSED` 종결 (미처리 `supply_requests` 건수 요약 집계 포함) | `STORE_CLOSED` (`#오픈-마감`) *(동시 퇴근 시 `CLOCK_OUT` `#출퇴근-근무표` 병행)* |
| `createShift` / `updateShift` / `deleteShift` | `OWNER`, `MANAGER` | 소속 `store_id`의 재직자 대상 `shifts` 등록·수정·삭제 (`scheduled_start_at < scheduled_end_at`, 이미 `CLOSED`된 영업일 변경 차단, 이미 출근 기록(`attendance_logs`)이 존재하는 일정 삭제 차단) | *(없음)* |
| `requestShiftChange` | 본인 `CREW` / `MANAGER` | `request_shift_change` RPC(`SECURITY DEFINER`): 본인 소유·미래/미마감 영업일·`request_status !== 'PENDING'`·자기 자신 대타 금지·동일 매장 재직자(`is_active = true`, `OWNER` 제외) 대타 검증·`requested_start_at < requested_end_at` 검증 후 허용 컬럼만 제한 수정 | `SHIFT_REQUESTED` (`#출퇴근-근무표`) |
| `reviewShift` | `OWNER`, `MANAGER` | `review_shift` RPC: `request_status`(`APPROVED`/`REJECTED`), `reviewed_by`, `reviewed_at = now()` 반영 + `APPROVED` 시 대타(`original_profile_id` 보존 후 `profile_id` 갱신) 및 변경 시각(`scheduled_start_at`/`scheduled_end_at`) 원자 반영 | `SHIFT_REVIEWED` (`#출퇴근-근무표`) |
| `confirmPayroll` | `OWNER` | `confirm_payroll` RPC: `daily_operations.business_date` 기준 해당 `year_month` `CLOSED` 확정 근태 + `employee_pay_profiles`(`HOURLY`/`MONTHLY`) + 선택 `adjustment_amount`/`adjustment_note` 기준 불변 `payroll_snapshots` 일괄 INSERT (`confirmed_at = now()`) | *(급여 PII 보호 — 디스코드 미발송)* |
| `createSupportInquiry` | `OWNER`, `MANAGER`, `CREW` | `support_inquiries` INSERT(`status = 'OPEN'`, `screenshot_path` 소속 `store_id/profile_id` 접두사 검증, `device_context` 비식별 검증) | `INQUIRY_CREATED` (`#개발자-문의`) |
| `updateInquiryStatus` | `OWNER` | 소속 매장 `support_inquiries`의 `status`, `resolution_note`, `resolved_at` 갱신 | *(없음)* |
| `createRecipe` / `updateRecipe` / `deleteRecipe` | **`OWNER` 단독** | `recipes` INSERT/UPDATE/DELETE(`image_path` 소속 `store_id` 접두사 검증, `ingredients` 정형 JSON 검증, DB 커밋 후 `old !== new`일 때 이전 `recipe-images` 파일 Best-Effort 정리) | *(현장 매뉴얼 편집 — 디스코드 미발송)* |
| `createManualItem` / `updateManualItem` / `deleteManualItem` | **`OWNER` 단독** | `operation_manuals` INSERT/UPDATE/DELETE(`phase`·`is_required`·`display_order` 반영, `image_path` 소속 `store_id` 접두사 검증, DB 커밋 후 `old !== new`일 때 이전 `manual-images` 파일 Best-Effort 정리) | *(현장 매뉴얼 편집 — 디스코드 미발송)* |
| `createSupplyRequest` | `OWNER`, `MANAGER`, `CREW` | `supply_requests` INSERT(`status = 'NEEDED'`, `requested_by = current_profile_id()`, `urgency`) | **`urgency === 'URGENT'` 시에만** `SUPPLY_URGENT_REQUESTED` (`#오픈-마감`) |
| `markSupplyPurchased` / `reopenSupplyRequest` / `updateSupplyRequest` / `deleteSupplyRequest` | 구매 완료·재오픈: `OWNER`, `MANAGER` / 수정·삭제: `OWNER` 전체, `MANAGER`·`CREW` 본인 `NEEDED` 건 | `markSupplyPurchased`: `status = 'PURCHASED'`, `purchased_by`, `purchased_at = now()` 기록 / `reopenSupplyRequest`: `status = 'NEEDED'`, `purchased_by = NULL`, `purchased_at = NULL` 복원 / `updateSupplyRequest`·`deleteSupplyRequest`: 소유권·`NEEDED` 상태 검증 후 처리 | *(피로도 방지 — 디스코드 미발송)* |

### 3.4 `POST /api/cron/daily-sync` (정기 배치 · Keep-Alive Route Handler)
* **인증:** 요청 헤더 `X-Cron-Secret`과 Cloudflare 런타임 시크릿 `CRON_SECRET`을 상수 시간 비교(timing-safe compare) 검증 (`401` 차단).
* **M1 동작:** Supabase `prod`에 경량 읽기 쿼리(`SELECT id FROM stores LIMIT 1`)를 실행해 무료 플랜 7일 미사용 휴면을 원천 방지하고 `{ "ok": true, "mode": "keep_alive" }` 반환. (M4에서 구글 시트 단방향 덮어쓰기 동기화 통합)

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
* `deploy-dev.yml` (`dev` 브랜치 푸시): `supabase --workdir backend db push` (`dev` 프로젝트 대상 DB 마이그레이션 동기화).
* `deploy-prod.yml` (`main` 브랜치 머지): `supabase --workdir backend db push` (`prod` 프로젝트 대상 DB 마이그레이션 동기화).
* `daily-maintenance-sync.yml` (`cron: '0 21 * * *'` UTC = **매일 06:00 KST**): `POST https://<prod-domain>/api/cron/daily-sync` (`X-Cron-Secret` 헤더 포함) 호출로 Supabase `prod` 7일 휴면 원천 방지.

---

## 5. M1 비기능 요구사항 (NFR)

* **응답 시간:** `/api/attendance/verify-gps` 및 오픈·마감 저장 Server Action 응답 **1.5초 이내** (디스코드 알림은 `after()` 비동기 처리로 핵심 응답 시간에 영향 없음).
* **외부 알림 장애 격리:** `notifyDiscord` 타임아웃 3초 제한, 실패 시 핵심 업무 저장 성공률 100% 보장 (Cloudflare `dev` 실배포에서 `after()` 완료 동작 실검증 필수).
* **정확성·감사 추적:**
  * 출퇴근·오픈·마감 시각은 100% 서버 타임스탬프 기준.
  * 관리자 근태 보정 시 `status = 'ADJUSTED'`, `adjusted_by`, `adjusted_at`, `adjustment_reason` 필수 기록.
  * 월말 급여 확정(`payroll_snapshots`)은 불변 레코드로 영구 보존.
* **가용성:** 매일 06:00 KST `/api/cron/daily-sync` 실패 시 GitHub Actions 이메일 알림 수신.
