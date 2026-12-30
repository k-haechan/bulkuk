# Supabase 설정·운영 가이드

**‘벌컥(Bulkuk)’**은 Supabase를 **PostgreSQL 17(RLS·최소 원자적 RPC·집계 View), Auth(Kakao OAuth), Storage(비공개 버킷)** 전용 백엔드로 사용합니다. Supabase Edge Functions(Deno)는 사용하지 않습니다([ADR-0001](../adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md)).

---

## 1. 2단계 클라우드 프로젝트 & 조직 분리

로컬 Docker Supabase 대신 클라우드 `dev`/`prod` 2단계 프로젝트를 운영합니다([ADR-0002](../adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)).

| 환경 | 조직 (Organization) | 무료 플랜 역할 | 데이터 성격 |
| :--- | :--- | :--- | :--- |
| **`dev`** | 개발자 개인 무료 조직 | 일상 개발·마이그레이션 선검증·실기기 GPS/OAuth HTTPS 테스트 | `seed.sql` 테스트 데이터 |
| **`prod`** | **‘벌컥(Bulkuk)’ 전용 무료 조직** | 실제 송리단길 매장 운영 (선물 시점 조직 소유권 무중단 이관 대상) | 실제 출퇴근·근무표·급여·매출·재고 |

### CLI 워크디렉터리 설정 ([`backend/supabase/config.toml`](../../backend/supabase/config.toml))
```toml
# Used with: supabase --workdir backend <command>
project_id = "bulkuk"

[db]
major_version = 17
```
- 모든 Supabase CLI 명령은 레포 루트에서 **`--workdir backend`** 옵션을 붙여 실행합니다.

---

## 2. 데이터베이스 마이그레이션 단일 원본 운영

### 2.1 현재 적용된 M1 마이그레이션 (`backend/supabase/migrations/`)

| 파일명 | 포함 범위 |
| :--- | :--- |
| `20261203000100_m1_core_schema.sql` | M1 코어 14개 테이블, 제약·인덱스, 공용 `set_updated_at()` 트리거 |
| `20261203000200_m1_rls_and_storage.sql` | `SECURITY DEFINER` RLS 헬퍼 3종(`is_active = true`), 전 테이블 RLS, 9개 코어 테이블 직접 DML 회수(`REVOKE`), 비공개 Storage 버킷 3종 RLS 정책 |
| `20261203000300_m1_rpcs.sql` | 원자적 RPC(`create_staff_profile`, `redeem_invite_code`, `record_attendance`, `open_store`, `close_store`, `adjust_attendance`, `request_shift_change`, `review_shift`, `confirm_payroll` 등) 및 권한 설정 |
| `20261206000100_m1_rpc_integrity_hardening.sql` | 기존 RPC 재정의(매장 잠금 후 행위자의 활성·역할 재확인 등 정합성 보강)와 내부 헬퍼(`_lock_store_and_get_actor` 등) |
| `20261207000100_m1_storage_buckets.sql` | 비공개 Storage 버킷 3종 멱등 생성(5MB · JPEG/PNG/WebP 제한) |
| `20261208000100_m1_server_read_lookups.sql` | 서버 전용 읽기 함수 2종(`get_staff_break_defaults`, `get_store_operation_states`) — `service_role`에만 `EXECUTE`, 금액·연락처·계좌 미반환 ([ADR-0011](../adr/0011-m1-서버-전용-읽기-조회.md)) |
| `20261209000100_m1_rpc_input_integrity.sql` | RPC 입력 정합성 보강(Issue #33): 근태 보정 영업일·시각 범위 검증과 휴게 단독 수정 감사 기록([ADR-0012](../adr/0012-근태-보정-입력-검증과-본인-보정-허용.md)), 초대 코드 계정당 시도 제한 테이블 `invite_code_attempts`·`lookup_invite_code`·잠금 순서 통일·암호학적 난수 생성([ADR-0013](../adr/0013-초대-코드-계정당-시도-제한.md)), `update_staff_pay_profile`의 비움/유지 구분(인자 3개 추가로 이전 시그니처 삭제 후 재생성), 같은 직원·같은 영업일 근무 일정 중복 거부([ADR-0014](../adr/0014-같은-직원-같은-영업일-근무-일정-1건.md)), 급여 확정 테이블 `UPDATE`·`DELETE`·`TRUNCATE` 차단 트리거, 필요 물품 구매 완료 건 내용 수정 차단 트리거 |
| `20261210000100_m1_review_followup_integrity.sql` | 리뷰 후속 정합성(Issue #55, [ADR-0015](../adr/0015-리뷰-후속-근무-담당-변경-사장-미퇴근-첫-급여-조건.md)): `confirm_payroll`이 사장 본인 미퇴근도 확정 보류, `update_staff_pay_profile`의 입사일 첫 급여 조건 같은 적용일 덮어쓰기 허용, `update_shift`의 담당자 변경 시 결재 대기 요청·출근 기록 확인 |
| `20261211000100_m1_void_attendance_reentry_guard.sql` | 오픈 없는 날 미근무(`VOID`)로 확인한 근태의 전체 보정 거부(Issue #56): `adjust_attendance`가 `VOID_ATTENDANCE_NOT_ADJUSTABLE`로 거부하고, 실제로 근무한 날은 `WORKED` 확인으로 바로잡음 |
| `20261212000100_m1_invite_redeem_expiry_clock.sql` | 초대 코드 연결 만료 판정 시각 보정(Issue #53): `redeem_invite_code`가 매장 잠금 뒤 다시 읽은 `expires_at`을 트랜잭션 시작 시각(`now()`)이 아니라 `clock_timestamp()`와 비교해, 잠금을 기다리는 동안 커밋한 재발급·퇴사 처리로 만료된 코드를 거부 |
| `20261214000100_m1_staff_name_edit.sql` | 직원 이름 수정(Issue #63 결정 9): 서버 전용 `update_staff_name` — 사장만, 같은 매장의 사장이 아닌 프로필(재직·퇴사 모두)의 `profiles.name`을 앞뒤 공백을 뺀 1~20자로 갱신(`INVALID_STAFF_NAME`), 직급·재직 여부는 건드리지 않음, `service_role`에만 `EXECUTE` |
| `20261215000100_m1_session_update_column_guards.sql` | 로그인 세션 직접 수정의 열·값 제한(Issue #64, [ADR-0016](../adr/0016-로그인-세션-직접-수정-열-제한-트리거.md)): `supply_requests`는 물품명·수량 메모·긴급 여부·상태만 바꾸고 구매자·구매 시각은 DB가 채움(`_guard_purchased_supply_request` 확장), `support_inquiries`는 상태·답변 메모만 바꾸고 해결 시각은 DB가 채움(트리거 `trg_support_inquiries_guard_session_update` 추가) |
| `20261215000200_m1_shift_retired_assignee_edit.sql` | 퇴사자에게 배정된 근무 일정의 시간 정정 허용(Issue #64): `update_shift`가 담당자를 바꾸지 않는 수정에서는 재직 여부를 보지 않고, 퇴사자에게 새로 배정하는 것만 `INVALID_SHIFT_PROFILE`로 거부 |
| `20261216000100_m1_store_default_shift_hours.sql` | 매장 기본 근무 시간(Issue #80, [ADR-0017](../adr/0017-근무-시간-슬라이더와-오픈-권한-용어.md)): `stores`에 평일·주말 기본 출근·퇴근 예정 시각 열 4개(영업일 00:00 KST부터 센 분, 기본 평일 `1020`~`1380` · 주말 `1020`~`1500`)와 CHECK(30분 단위, `360 <= 출근 < 퇴근 <= 1800`) 추가. 권한은 기존 `stores` RLS(같은 매장 재직자 조회, 사장만 수정)를 그대로 씀 |
| `20261217000100_m1_void_attendance_recovery.sql` | 미근무(`VOID`) 확인 근태의 실제 근무 복구 보강(Issue #64, [ADR-0021](../adr/0021-미근무-확인-근태-복구와-근태-보정-기본-시각.md)): `adjust_attendance`의 `WORKED` 확인이 휴게 범위를 `INVALID_BREAK_MINUTES`로 검사하고, 반환값에 이전 확인 결과 `previous_resolution`을 추가. 스키마·인자·실행 권한은 그대로 |
| `20261217000110_m1_confirmed_payroll_months_lookup.sql` | 급여 확정 월 서버 전용 읽기 함수 `get_confirmed_payroll_months`(Issue #64, [ADR-0027](../adr/0027-매니저-급여-확정-월-잠금-표시-서버-전용-조회.md)): 재직 중인 `OWNER`·`MANAGER`의 소속 매장 `year_month`만 반환. `service_role`에만 `EXECUTE`. `payroll_runs` RLS(사장 전용)는 그대로 |
| `20261217000200_m1_crew_operation_read_scope.sql` | 크루의 영업일 조회 범위 한정(Issue #47, [ADR-0023](../adr/0023-크루-영업일-조회를-오늘-또는-열린-영업일-배정으로-한정.md)): `can_crew_read_operation`이 오늘 영업일 또는 지금 열려 있는(`OPENED`) 영업일의 오픈 권한 배정만 인정. 지난(마감된) 배정과 앞날 배정으로는 직전 마감 전달사항을 읽지 못함 |
| `20261217000220_m1_staff_pay_profile_drop_end_date_args.sql` | 급여 프로필 수정의 퇴사일 인자 제거(Issue #47, [ADR-0026](../adr/0026-퇴사일은-퇴사-처리에서만-기록.md)): `update_staff_pay_profile`의 15-인자 함수를 지우고 `p_employment_ended_on`·`p_clear_employment_ended_on`을 뺀 13-인자 함수로 다시 만듦. 퇴사일은 `deactivate_staff`만 기록. 저장된 퇴사일은 그대로 |
| `20261217000230_m1_revoke_unused_session_table_privileges.sql` | 로그인 세션의 쓰지 않는 테이블 권한 회수(Issue #47): Supabase 기본 권한으로 `authenticated`에 남아 있던 `TRUNCATE`(세션이 직접 쓰는 5개 테이블. RLS를 거치지 않음)와 전 테이블의 `REFERENCES`·`TRIGGER`를 회수. `SELECT`·`INSERT`·`UPDATE`·`DELETE`와 RLS 정책은 그대로 |
| `20261217000400_m1_shift_unique_per_business_date.sql` | 같은 직원·같은 영업일 근무 일정 유니크 인덱스(Issue #47, [ADR-0024](../adr/0024-근무-일정-유니크-인덱스와-중복-시-중단.md)): `shifts (store_id, business_date, profile_id)`에 `uq_shifts_store_date_profile`. 중복 묶음이 있으면 아무 행도 바꾸지 않고 `SHIFT_DUPLICATES_EXIST`로 중단. **[2.4절](#24-근무-일정-유니크-인덱스-적용-전-중복-확인-devprod-읽기-전용)의 사전 확인에서 두 환경 모두 `0`일 때만 반영** |

### 2.2 스키마 변경 표준 워크플로우

> [!CAUTION]
> **대시보드 수동 DDL 변경 금지:** Supabase Table Editor나 SQL Editor에서 테이블·컬럼·RLS·RPC·View를 직접 수정하고 끝내면 `dev`/`prod` 간 스키마 드리프트가 발생합니다. 모든 DB 변경은 반드시 `backend/supabase/migrations/*.sql`로 커밋합니다.

```bash
# 1. 새 마이그레이션 SQL 파일 생성
supabase --workdir backend migration new <migration_name>

# 2. (최초 1회) 로컬 CLI를 클라우드 dev 프로젝트에 연결
supabase --workdir backend link --project-ref <DEV_PROJECT_REF>

# 3. dev DB에 미적용 마이그레이션 반영 (비대화형 플래그 포함)
supabase --workdir backend db push --remote --yes
```

- **자동 배포 연계:** `dev` 브랜치 푸시 시 [`deploy-dev.yml`](../../.github/workflows/deploy-dev.yml), `main` 브랜치 머지 시 [`deploy-prod.yml`](../../.github/workflows/deploy-prod.yml)이 `backend/supabase/migrations/**` 변경을 감지해 각 환경에 `db push --remote --yes`를 자동 실행합니다.
- **회귀 검증 (`backend/supabase/tests/`):** 스키마·RLS·RPC를 바꾸면 SQL 회귀 테스트를 함께 추가하고 아래 스크립트로 확인합니다. 빈 PostgreSQL 17 데이터베이스에 Supabase 호환 부트스트랩(`ci_bootstrap.sql`. 역할·`auth`·`storage` 대용과 함께 Supabase와 같은 `public` 기본 권한을 걸어 둠) → 전체 마이그레이션 → `m1_rpc_regression.sql` → `m1_server_read_lookups.sql` → `m1_payroll_parity.sql`(예상·확정 급여 골든 대조) → 2세션 동시성 테스트(퇴사 처리↔출근 체크, 초대 코드 재발급↔등록 잠금 순서, 등록 트랜잭션 중 커밋한 재발급의 옛 코드 거부) → `m1_rpc_input_integrity.sql` → `m1_rls_select_matrix.sql`(역할별 조회 범위) → `m1_operation_boundaries.sql`(06:00 KST 경계, 마감 휴게 맵) → `m1_review_followup.sql`(사장 미퇴근 확정 보류, 첫 급여 조건 정정, 근무 담당 변경 보호) → `m1_staff_name_edit.sql`(사장의 직원 이름 수정 권한·길이, 확정 급여 스냅샷 불변) → `m1_decision_followup.sql`(로그인 세션의 필요 물품·문의 직접 수정 열 제한, 퇴사자 일정 시간 정정) → `m1_store_default_shift_hours.sql`(매장 기본 근무 시간의 시작 값·CHECK, 사장만 수정) → `m1_default_privileges.sql`(기본 권한 점검: `anon`은 전 테이블 권한 없음, 로그인 세션의 `TRUNCATE`·서버 전용 테이블 쓰기·서버 전용 함수 실행 권한 없음) → `m1_crew_operation_read_scope.sql`(크루의 영업일 조회 범위: 오늘 또는 열려 있는 영업일의 오픈 권한 배정만, 미마감 06:00 경과) → `m1_void_recovery.sql`(미근무 복구 권한·보정 기록·급여 확정 잠금) → `m1_confirmed_payroll_months.sql`(급여 확정 월 조회 권한·매장 격리) → `m1_shift_unique_per_business_date.sql`(중복 시 변경 없이 중단, 정리 뒤 성공) → 2세션 동시성 쌍(오픈↔출근 체크, 마감↔출근 체크, 근태 보정↔급여 확정) → 직접 쓰기·서버 전용 RPC 호출 차단 검증 순으로 실행합니다. 2세션 단계는 데이터를 커밋하고 급여 확정 기록은 지울 수 없으므로, 실행할 때마다 버리는 빈 데이터베이스에서만 돌립니다. PR에서는 [`ci.yml`](../../.github/workflows/ci.yml)의 `db-verify` 잡이 같은 스크립트를 실행합니다. 부트스트랩이 기본 권한을 걸어 두므로, 새 테이블이나 `SECURITY DEFINER` 함수를 추가하면서 권한 회수(`REVOKE`)를 빠뜨리면 `m1_default_privileges.sql`이 실패합니다. 테스트 파일 안에서 `GRANT`로 권한을 따로 주지 않습니다.

```bash
# 대상 DB는 PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE 또는 DATABASE_URL로 지정 (dev·prod DB에 실행 금지)
bash backend/supabase/tests/run_db_tests.sh
```

### 2.3 시드 데이터 (`dev`) vs Day-0 `OWNER` 부트스트랩 (`prod`)

- **`dev` (`backend/supabase/seed.sql`):**
  - `supabase db push`는 스키마 마이그레이션만 적용하며 **`seed.sql`을 자동 실행하지 않습니다.**
  - `dev` 테스트 환경 초기화가 필요할 때만 `seed.sql`을 `dev` DB에 수동 실행합니다(테스트 매장·3개 역할 프로필·초기화 시 무작위 발급되는 6자리 초대 코드·샘플 레시피/매뉴얼/필요 물품). 발급된 무작위 초대 코드는 `dev` Supabase SQL Editor에서 `invite_codes` 테이블을 직접 조회해 확인합니다.
- **`prod` (Day-0 `OWNER` 선물 부트스트랩):**
  - `seed.sql`을 절대 `prod`에 실행하지 않습니다.
  - 선물 전달 전 매장 1행(`stores`, 매장명 + 임시 좌표) + 친구용 `OWNER` 프로필(`auth_user_id = NULL`) + 1회용 선물 초대 코드(`invite_codes.created_by = NULL`)만 별도 시딩하여, 선물 당일 친구 폰에서 카카오 로그인 후 직접 바인딩합니다([ADR-0002](../adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)).
  - `stores.latitude`·`longitude`는 `NOT NULL`이라 부트스트랩 때 임시 값을 넣고, 실제 좌표는 인계 당일 매장에서 관리자 화면(`/admin?tab=settings`)으로 측정해 저장합니다. `seed.sql`의 좌표는 `prod`에 쓰지 않습니다.
  - SQL 템플릿, 선물 코드 재발급, `prod` 현황 확인과 테스트 기록 초기화 절차는 [`handover-data.md`](handover-data.md)를 따릅니다.

### 2.4 근무 일정 유니크 인덱스 적용 전 중복 확인 (`dev`·`prod`, 읽기 전용)

같은 직원·같은 영업일의 근무 일정은 1건이어야 합니다([ADR-0014](../adr/0014-같은-직원-같은-영업일-근무-일정-1건.md)). 2026-12-09부터 RPC가 새 중복을 거부하지만, 2026-12-13 사전 확인에서 `dev`·`prod`의 중복 묶음 수는 각각 0건이었습니다. `shifts`에 유니크 인덱스를 거는 마이그레이션(`20261217000400_m1_shift_unique_per_business_date.sql`)은 중복이 한 묶음이라도 있으면 아무 행도 바꾸지 않고 `SHIFT_DUPLICATES_EXIST`로 중단하며, **이 확인이 끝난 뒤에 따로 반영합니다**(Issue #47, [ADR-0024](../adr/0024-근무-일정-유니크-인덱스와-중복-시-중단.md)).

> [!CAUTION]
> 아래 SQL은 저장소 소유자가 **Supabase Dashboard → SQL Editor**에서 직접 실행합니다. 실행 전에 화면 상단의 프로젝트 이름을 확인합니다. AI 코딩 에이전트는 원격 `dev`·`prod`에 접속하거나 실행하지 않습니다.

```sql
-- [근무 일정 중복 확인] 같은 매장·영업일·직원의 일정이 2건 이상인 묶음 수
-- 데이터를 바꾸지 않는다. 숫자 하나만 나오며 이름·날짜·ID 는 출력하지 않는다.
SELECT count(*) AS duplicate_groups
FROM (
  SELECT 1
  FROM public.shifts
  GROUP BY store_id, business_date, profile_id
  HAVING count(*) > 1
) AS dup;
```

실행 순서는 다음과 같습니다.

1. `bulkuk-dev` 프로젝트에서 실행하고 `duplicate_groups`를 적어 둡니다.
2. `bulkuk-prod` 프로젝트에서 실행하고 `duplicate_groups`를 적어 둡니다.
3. **두 환경 모두 `0`이면** 유니크 인덱스 커밋을 `dev`에 반영합니다. `deploy-dev.yml`이 성공하는지 확인한 뒤 `dev` → `main` 릴리스에 포함합니다.
4. **어느 한쪽이라도 `0`이 아니면** 유니크 인덱스 커밋을 반영하지 않습니다. 정리 방법은 소유자가 정합니다. 중복 행은 근무표 화면에서 사장·매니저가 보이는 대로 지울 수 있습니다(ADR-0014 결정 3). 정리한 뒤 1번부터 다시 합니다.
5. 확인과 반영 사이에 새 중복은 RPC가 막습니다. 그래도 마이그레이션은 적용 시점에 한 번 더 검사하고, 중복이 있으면 중단합니다.

확인 없이 반영했다가 중복이 있으면 그 환경의 DB 배포 워크플로우가 실패하고, 그 뒤 순서의 마이그레이션도 적용되지 않습니다. 데이터는 바뀌지 않습니다. 결과 숫자는 이슈에 적어도 됩니다(개인정보가 없습니다).

---

## 3. Storage 비공개 버킷 설정

M1 비공개 Storage 버킷 3종(`inquiry-screenshots`, `recipe-images`, `manual-images`)은 `20261207000100_m1_storage_buckets.sql` 마이그레이션으로 멱등(idempotent) 자동 생성되며(5MB · JPEG/PNG/WebP 제한), 객체 접근 권한(RLS)은 `20261203000200_m1_rls_and_storage.sql`로 관리합니다.

| 버킷 이름 | 도입 | 공개 설정 | 객체 경로 규약 (RLS 강제) | 접근 권한 요약 |
| :--- | :--- | :--- | :--- | :--- |
| `inquiry-screenshots` | M1 | **Private** | `{store_id}/{reporter_id}/{file_uuid}.{ext}` | 조회: 소속 매장 `OWNER` 또는 작성자 본인 / 업로드: 작성자 본인 |
| `recipe-images` | M1 | **Private** | `{store_id}/{file_uuid}.{ext}` | 조회: 소속 매장 재직자 전원 / 등록·수정·삭제: `OWNER` 전용 |
| `manual-images` | M1 | **Private** | `{store_id}/{file_uuid}.{ext}` | 조회: 소속 매장 재직자 전원 / 등록·수정·삭제: `OWNER` 전용 |
| `expense-receipts` | M4 예정 | **Private** | `{store_id}/{yyyy-mm}/{file_uuid}.{ext}` | `OWNER`(선택: `MANAGER` 업로드) |

- **클라이언트 업로드 & 열람 규약 ([ADR-0006](../adr/0006-클라이언트-직통-storage-업로드-및-고유-uuid-경로.md)):**
  - 클라이언트에서 리사이즈/압축 후 Supabase Storage로 직통 업로드하며, 파일명은 덮어쓰기·캐시 충돌을 막기 위해 항상 고유 UUID(`{file_uuid}.{ext}`)를 사용합니다.
  - 모든 버킷이 비공개이므로 이미지 렌더링 시 매번 신선한 Signed URL을 발급해 표시합니다(디스코드 알림에 만료되는 Signed URL을 직접 넣지 않고 앱 상세 링크 `/support/<id>`를 전달).

---

## 4. Supabase Auth 설정 (Kakao OAuth & Redirect URLs)

Supabase Dashboard → **Authentication**에서 환경별로 아래 항목을 설정합니다.

### 4.1 URL Configuration
- **Site URL:**
  - `dev` 프로젝트: `bulkuk-dev` Workers HTTPS URL (또는 로컬 검증 시 `http://localhost:3000`)
  - `prod` 프로젝트: `bulkuk-prod` Workers HTTPS URL (또는 커스텀 도메인)
- **Redirect URLs (Allowlist):**
  - `dev` 프로젝트:
    - `http://localhost:3000/**` (로컬 개발용 `/auth/callback` 포함)
    - `https://<bulkuk-dev-domain>/auth/callback`
  - `prod` 프로젝트:
    - `https://<bulkuk-prod-domain>/auth/callback`
  - 앱의 실제 OAuth 콜백 핸들러는 [`frontend/src/app/auth/callback/route.ts`](../../frontend/src/app/auth/callback/route.ts) (`GET /auth/callback`)입니다.

### 4.2 Auth Providers → Kakao
- **Kakao Enabled:** `ON`
- **Client ID (REST API Key):** Kakao Developers 앱의 REST API 키 입력
- **Client Secret:** Kakao Developers 보안 설정에서 발급한 Client Secret 입력
- **Callback URL (for OAuth):** Supabase가 표시하는 `https://<project-ref>.supabase.co/auth/v1/callback` 주소를 복사해 Kakao Developers Redirect URI에 등록합니다(상세: [`integrations.md` 2절](integrations.md#2-kakao-developers-oauth-인증)).

---

## 5. 무료 플랜 7일 휴면 방지 (Keep-Alive)

Supabase 무료 플랜은 7일 동안 DB 요청이 적으면 프로젝트를 자동 일시정지(Pause)합니다. [Supabase 문서](https://supabase.com/docs/guides/platform/free-project-pausing)는 지난 1주일 동안 하루에 몇 번씩 사용자 DB 요청이 있으면 대개 정지되지 않는다고 설명합니다. 정지 약 1주일 전에 경고 메일이 오고, 정지된 뒤에도 1년 안에는 대시보드에서 되살릴 수 있습니다.

- **유지 메커니즘:** GitHub Actions [`daily-maintenance-sync.yml`](../../.github/workflows/daily-maintenance-sync.yml)이 **4시간마다 23분에(KST 01:23·05:23·09:23·13:23·17:23·21:23, 하루 6번)** `prod`와 `dev` 앱의 `POST /api/cron/daily-sync`를 각각 `X-Cron-Secret` 헤더와 함께 호출합니다(`prod`는 `PROD_APP_URL`·`CRON_SECRET`, `dev`는 `DEV_APP_URL`·`DEV_CRON_SECRET`). 두 호출은 따로 돌아서 한쪽이 실패해도 다른 쪽은 호출됩니다. 2026-12-27까지는 `prod`만 하루 1번(06:00 KST) 불렀는데, 매장이 1주일 동안 앱을 쓰지 않자 정지 예고 메일이 와서 횟수를 늘렸습니다. 2026-12-30에는 호출 대상이 아니던 `dev`에도 정지 예고 메일이 와서 함께 부르게 했습니다. 매장이 매일 앱을 쓰고 개발이 이어지면 그 요청만으로 충분하고, 이 호출은 휴무 기간과 개발이 쉬는 기간을 위한 안전장치입니다.
- **서버 동작 ([`frontend/src/app/api/cron/daily-sync/route.ts`](../../frontend/src/app/api/cron/daily-sync/route.ts)):** `CRON_SECRET` 상수 시간 검증 후 `createSupabaseAdminClient()`로 `stores` 테이블 `SELECT id LIMIT 1` 경량 쿼리를 실행해 DB 활성을 유지합니다(M4에서 구글 시트 동기화 통합 예정. 시트 동기화는 하루 1번만 돌도록 따로 구분해야 합니다).
- **GitHub 60일 규칙:** 공개 저장소에 60일 동안 커밋 같은 활동이 없으면 GitHub이 예약 실행(`schedule`) 워크플로를 자동으로 끕니다([GitHub 문서](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)). 꺼지면 Keep-Alive도 멈추므로, 커밋이 뜸한 기간에는 GitHub → **Actions** 탭에서 이 워크플로가 꺼져 있지 않은지 확인하고, 꺼져 있으면 **Enable workflow**로 다시 켭니다(`gh workflow enable daily-maintenance-sync.yml`).
- **정지 예고 메일을 받으면:** 메일에 적힌 프로젝트(`bulkuk-prod` 또는 `bulkuk-dev`)에 맞는 작업(`Keep-Alive (prod)` 또는 `Keep-Alive (dev)`)이 Actions 탭에서 최근에 성공했는지 보고, 로그의 `Keep-Alive response`가 `{"ok":true,...}`인지 확인합니다. 대시보드 접속도 활동으로 잡힙니다. 이미 정지됐다면 대시보드에서 **Resume project**로 되살립니다.

---

## 6. 소유권 무중단 이관 체크리스트 & 트러블슈팅

### 6.1 선물 전달 시점 조직 소유권 이관 (`prod` 전용)
상위 정책은 [`docs/context.md` 8절](../context.md#8-소유권-무중단-이관-runbook)을 따릅니다. 이관 전에 `prod` 데이터를 실제 매장 값으로 채우는 절차는 [`handover-data.md`](handover-data.md)에 있습니다.
1. 친구(사장님) Supabase 계정을 생성하고 무료 조직 프로젝트 슬롯 여유를 확인합니다.
2. **‘벌컥(Bulkuk)’ 전용 조직** → Team Settings에서 친구를 초대합니다.
3. 친구 역할을 **`Owner`**로 승격합니다.
4. 개발자 본인 역할을 **`Developer`**로 하향합니다(`Admin` 유지 금지).
5. Project Ref, API URL, Anon Key, Kakao Redirect URI가 변경되지 않았음을 확인하고, 친구 폰에서 Day-0 선물 초대 코드 바인딩 및 출근 체크를 검증합니다.

### 6.2 실전 트러블슈팅
- **GitHub Actions `db push` 대기/실패 (커밋 `4b482c6`, `35ba1f0`):**
  - CI 비대화형 환경에서 `supabase db push`만 실행하면 원격 대상 지정이나 확인 프롬프트에서 중단될 수 있습니다. 반드시 **`--remote --yes --password "$SUPABASE_DB_PASSWORD"`** 플래그를 함께 사용합니다.
- **RLS 무한 재귀 (`42P17`) 방지:**
  - `current_profile_id()`, `current_store_id()`, `current_user_role()` 헬퍼 함수는 `profiles`를 참조하므로 반드시 `SECURITY DEFINER STABLE SET search_path = public`과 `WHERE auth_user_id = auth.uid() AND is_active = true` 조건을 유지해야 합니다.
- **Service Role Key 노출 주의:**
  - `SUPABASE_SERVICE_ROLE_KEY`는 RLS를 우회하므로 [`frontend/src/lib/supabase/admin.ts`](../../frontend/src/lib/supabase/admin.ts) (`import "server-only"`)에서만 사용하며, `NEXT_PUBLIC_` 접두사를 절대 붙이지 않습니다.
