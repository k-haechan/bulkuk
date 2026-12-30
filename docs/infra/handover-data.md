# 인계 전 실제 데이터 교체 런북 (`prod`)

매장 운영자(친구)에게 앱을 인계하기 전에 `prod`의 데이터를 실제 매장 값으로 채우는 절차입니다. 무엇을 누구에게 받아야 하는지는 [이슈 #34](https://github.com/k-haechan/bulkuk/issues/34)의 "받을 자료 체크리스트" 댓글을, 소유권(조직·카카오·디스코드) 이관 정책은 [`docs/context.md` 8절](../context.md#8-소유권-무중단-이관-runbook)을 따릅니다. 이 문서는 그 사이의 **데이터 작업 순서와 SQL 템플릿**만 다룹니다.

> [!CAUTION]
> - 이 문서의 SQL과 6절 체크리스트의 작업은 **전부 저장소 소유자의 승인 사항이며, 소유자가 Supabase·Cloudflare 대시보드에서 직접 실행**합니다. AI 코딩 에이전트는 원격 `dev`·`prod`에 접속하거나 실행하지 않습니다.
> - 모든 SQL은 `prod` 프로젝트의 **Supabase Dashboard → SQL Editor**에서 실행합니다. SQL Editor는 RLS를 거치지 않는 관리자 권한으로 실행되므로, 실행 전에 화면 상단의 프로젝트 이름이 `prod`인지 확인합니다.
> - `backend/supabase/seed.sql`은 `prod`에 실행하지 않습니다([`supabase.md` 2.3절](supabase.md#23-시드-데이터-dev-vs-day-0-owner-부트스트랩-prod)).
> - 템플릿의 `<매장명>` 같은 자리표시는 실행 직전에만 실제 값으로 바꿉니다. 실제 값(좌표·초대 코드·급여·연락처·계좌)과 쿼리 결과는 이 저장소의 문서·이슈·PR에 적지 않습니다([`README.md` 1절](README.md#1-문서-역할-분리)의 비기재 원칙).

---

## 1. 전체 순서

| 순서 | 작업 | 실행 위치 | 이 문서 |
| :--- | :--- | :--- | :--- |
| 1 | `prod` 현황 확인(읽기 전용) | Supabase SQL Editor | [2절](#2-prod-현황-확인-읽기-전용) |
| 2 | 테스트 기록이 있으면 초기화 | Supabase SQL Editor · Storage · Authentication | [4절](#4-테스트-기록-초기화) |
| 3 | `dev` → `main` 릴리스 | Cloudflare · GitHub · 카카오 · 디스코드 | [6절](#6-dev--main-릴리스-전-체크리스트) |
| 4 | Day-0 `OWNER` 부트스트랩 (매장이 아직 없을 때) | Supabase SQL Editor | [3절](#3-day-0-owner-부트스트랩) |
| 5 | 친구 첫 로그인 뒤 매장 자료 입력 | 앱 관리자 화면 | [5절](#5-자료를-받은-뒤-넣는-순서) |
| 6 | 첫 주 운영 점검 (매장 현장 검증) | 매장, 디스코드 운영 채널 | [6.2절 표](#62-머지-전) · [`handover-agent-runbook.md`](handover-agent-runbook.md) Phase 6 |

인계 날짜는 고정하지 않습니다. [#63](https://github.com/k-haechan/bulkuk/issues/63)의 운영 설정 확인을 마치면 바로 인계하고, [#16](https://github.com/k-haechan/bulkuk/issues/16)의 매장 현장 검증은 인계 뒤 첫 주 운영으로 대신합니다([ADR-0030](../adr/0030-매장-현장-검증을-인계-후-prod-첫-주-운영으로-대신.md), 2026-12-15). AI 에이전트가 인계를 단계별로 안내할 때는 [`handover-agent-runbook.md`](handover-agent-runbook.md)를 씁니다. 선물 코드 유효 일수는 7일입니다(GitHub Issue #63 결정 12, 2026-12-13). 인계 직전에 발급합니다. 실제 영업 기록이나 확정 급여가 있으면 초기화하지 않습니다([4.5절](#45-급여-스냅샷-불변성-트리거)).

---

## 2. `prod` 현황 확인 (읽기 전용)

`prod`에는 로그인할 수 있는 계정이 없어 화면으로는 상태를 볼 수 없습니다. 아래 `SELECT` 세 개로 확인합니다. 세 쿼리 모두 데이터를 바꾸지 않으며, 좌표·초대 코드·급여 금액·연락처·계좌는 출력하지 않습니다. `[확인 3]`은 프로필 이름을 출력하므로 결과를 공개 이슈에 붙이지 않습니다.

### 2.1 확인 쿼리

```sql
-- [확인 1] 적용된 마이그레이션 버전
SELECT version, name
FROM supabase_migrations.schema_migrations
ORDER BY version;
```

결과의 `version`을 `backend/supabase/migrations/`의 파일명 앞 14자리와 비교합니다. 이 테이블은 Supabase CLI(`db push`)가 관리합니다.

```sql
-- [확인 2] 테이블·Storage별 행 수
SELECT '01 stores' AS item, count(*) AS n FROM public.stores
UNION ALL SELECT '02 profiles (전체)', count(*) FROM public.profiles
UNION ALL SELECT '03 profiles (카카오 연결됨)', count(*) FROM public.profiles WHERE auth_user_id IS NOT NULL
UNION ALL SELECT '04 profiles (퇴사 처리)', count(*) FROM public.profiles WHERE is_active = false
UNION ALL SELECT '05 employee_pay_profiles', count(*) FROM public.employee_pay_profiles
UNION ALL SELECT '06 employee_pay_terms', count(*) FROM public.employee_pay_terms
UNION ALL SELECT '07 invite_codes (전체)', count(*) FROM public.invite_codes
UNION ALL SELECT '08 invite_codes (미사용·유효)', count(*) FROM public.invite_codes WHERE used_at IS NULL AND expires_at > now()
UNION ALL SELECT '09 recipes', count(*) FROM public.recipes
UNION ALL SELECT '10 operation_manuals', count(*) FROM public.operation_manuals
UNION ALL SELECT '11 supply_requests', count(*) FROM public.supply_requests
UNION ALL SELECT '12 shifts', count(*) FROM public.shifts
UNION ALL SELECT '13 attendance_logs', count(*) FROM public.attendance_logs
UNION ALL SELECT '14 daily_operations', count(*) FROM public.daily_operations
UNION ALL SELECT '15 payroll_runs', count(*) FROM public.payroll_runs
UNION ALL SELECT '16 payroll_snapshots', count(*) FROM public.payroll_snapshots
UNION ALL SELECT '17 support_inquiries', count(*) FROM public.support_inquiries
UNION ALL SELECT '18 auth.users (카카오 로그인 계정)', count(*) FROM auth.users
UNION ALL SELECT '19 storage.buckets', count(*) FROM storage.buckets
UNION ALL SELECT '20 storage 파일: inquiry-screenshots', count(*) FROM storage.objects WHERE bucket_id = 'inquiry-screenshots'
UNION ALL SELECT '21 storage 파일: recipe-images', count(*) FROM storage.objects WHERE bucket_id = 'recipe-images'
UNION ALL SELECT '22 storage 파일: manual-images', count(*) FROM storage.objects WHERE bucket_id = 'manual-images'
ORDER BY item;
```

`relation "public.…" does not exist` 오류가 나면 마이그레이션이 적용되지 않은 것입니다. `[확인 1]` 결과와 함께 [6절](#6-dev--main-릴리스-전-체크리스트)로 갑니다.

20~22(Storage 파일 수)는 0으로 나와도 Dashboard → **Storage**에서 버킷을 한 번 열어 봅니다. SQL Editor에서 `storage.objects`가 정책에 걸러지지 않고 전부 보이는지는 로컬에서 확인하지 못했습니다([7절](#7-sql-템플릿-검증-방법)).

```sql
-- [확인 3] 매장·프로필·초대 코드 상태
SELECT
  s.name                       AS store_name,
  s.allowed_radius_m,
  p.id                         AS profile_id,
  p.name                       AS profile_name,
  p.role,
  p.is_active,
  (p.auth_user_id IS NOT NULL) AS kakao_linked,
  (SELECT count(*) FROM public.invite_codes AS ic
    WHERE ic.profile_id = p.id AND ic.used_at IS NULL AND ic.expires_at > now()) AS valid_invite_codes,
  (SELECT max(ic.expires_at) FROM public.invite_codes AS ic
    WHERE ic.profile_id = p.id AND ic.used_at IS NULL) AS unused_code_expires_at
FROM public.stores AS s
LEFT JOIN public.profiles AS p ON p.store_id = s.id
ORDER BY s.created_at, p.created_at;
```

### 2.2 결과에 따른 다음 단계

먼저 `[확인 2]`의 15·16을 봅니다. 하나라도 1 이상이면 아래 초기화 절차를 중단하고 확정 기록을 보존합니다. 건수만으로 테스트 기록인지 판단할 수 없습니다.

| `[확인 2]`·`[확인 3]` 결과 | 판정 | 다음 단계 |
| :--- | :--- | :--- |
| 01~17이 모두 0, `19 storage.buckets`는 3 | **비어 있음** | 6절 릴리스 → 3절 부트스트랩 |
| `01 stores` = 1, `02 profiles` = 1(`OWNER`, `kakao_linked = false`), 09~17이 모두 0 | **부트스트랩만 됨** | `store_name`·`profile_name`이 받은 값과 같은지 확인. 다르면 [3.4절](#34-매장명프로필-이름-정정). `valid_invite_codes = 0`이면 [3.3절](#33-선물-코드-재발급). 그 뒤 6절 릴리스 |
| 12~17 중 하나라도 1 이상, 또는 `02 profiles`가 2 이상, 또는 `03 profiles (카카오 연결됨)`이 1 이상 | **기록 출처 확인 필요** | 소유자가 전부 테스트용으로 확인한 경우에만 [4절](#4-테스트-기록-초기화) 초기화 → 6절 릴리스. 초기화 A를 했으면 이어서 3절 부트스트랩, 초기화 B·C만 했으면 부트스트랩은 생략(매장과 `OWNER`가 남아 있음). `OWNER`가 친구가 아닌 계정에 연결돼 있으면 초기화 A만 가능 |
| `19 storage.buckets`가 3 미만, 또는 `[확인 1]`에 `main`의 마이그레이션이 빠져 있음 | **스키마가 뒤처짐** | 6절에서 `deploy-prod.yml` 실행 이력을 확인하고 필요하면 수동 실행 |
| 20~22가 1 이상인데 09·10·17은 0 | **연결이 끊긴 파일이 남음** | [4.4절](#44-storage-파일과-로그인-계정-정리)로 파일만 삭제 |

`18 auth.users`가 1 이상이고 `03`이 0이면, 누군가 `prod`에서 카카오 로그인만 하고 초대 코드는 입력하지 않은 상태입니다. 앱 동작에는 영향이 없고, 정리하려면 [4.4절](#44-storage-파일과-로그인-계정-정리)을 따릅니다.

---

## 3. Day-0 `OWNER` 부트스트랩

`prod`의 첫 데이터입니다. 매장 1행, 친구용 `OWNER` 프로필 1행(`auth_user_id = NULL`), 1회용 선물 초대 코드 1행(`created_by = NULL`)만 넣습니다. 개발자 카카오 계정을 이 `OWNER` 행에 연결하지 않습니다([ADR-0002](../adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)).

### 3.1 넣는 값

| 자리표시 | 컬럼 | 제약 (마이그레이션 기준) | 나중에 화면에서 고칠 수 있는지 |
| :--- | :--- | :--- | :--- |
| `<매장명>` | `stores.name` | 공백만으로는 불가, 글자 수 상한 없음 | **불가** (매장 설정 화면은 좌표·반경과 기본 근무 시간을 다룸) |
| `<임시 위도>` · `<임시 경도>` | `stores.latitude` · `longitude` | `NOT NULL`, 위도 -90~90 · 경도 -180~180 | 가능 (`/admin?tab=settings`) |
| `<사장님 표시 이름>` | `profiles.name` | 1~20자 | **불가** (직원 수정 창은 매니저·크루 이름만 고침) |
| 유효 일수 (7일 고정) | `invite_codes.expires_at` | 발급 후 7일. 선물 당일까지 남아 있어야 함 | 화면으로는 재발급 불가 → 3.3절 |

- 좌표는 비워 둘 수 없어 임시 값을 넣습니다. 실제 좌표는 인계 당일 매장에서 측정해 화면으로 저장합니다([5절](#5-자료를-받은-뒤-넣는-순서) 3단계). `seed.sql`의 좌표는 실제 매장 위치와 허용 반경(최대 50m)보다 멀리 떨어져 있으므로 쓰지 않습니다.
- `allowed_radius_m`(기본 40)과 `timezone`(기본 `Asia/Seoul`)은 스키마 기본값을 씁니다.
- `OWNER`는 급여 정산 대상이 아니므로 `employee_pay_profiles`·`employee_pay_terms` 행을 만들지 않습니다([ADR-0010](../adr/0010-m1-영업일-급여-쓰기-권한.md)).
- 초대 코드는 `public._generate_invite_code()`가 만듭니다. 헷갈리는 글자(`I`·`O`·`0`·`1`)를 뺀 6자리이고 기존 코드와 겹치지 않게 발급됩니다.

### 3.2 부트스트랩 SQL

```sql
-- [부트스트랩] Day-0 OWNER 부트스트랩 — 매장이 0건일 때만 반영됨
WITH new_store AS (
  INSERT INTO public.stores (name, latitude, longitude)
  SELECT '<매장명>', <임시 위도>, <임시 경도>
  WHERE NOT EXISTS (SELECT 1 FROM public.stores)
  RETURNING id
),
new_owner AS (
  INSERT INTO public.profiles (store_id, name, role, is_active)
  SELECT id, '<사장님 표시 이름>', 'OWNER', true
  FROM new_store
  RETURNING id, store_id
)
INSERT INTO public.invite_codes (store_id, profile_id, code, expires_at, created_by)
SELECT store_id, id, public._generate_invite_code(), now() + interval '7 days', NULL
FROM new_owner
RETURNING code, expires_at;
```

- 결과 1행의 `code`가 선물 코드입니다. 화면 공유·스크린샷에 남기지 않습니다.
- 결과가 0행이면 매장이 이미 있어 아무것도 넣지 않은 것입니다. `[확인 3]`으로 현재 상태를 봅니다.
- 실행 뒤 `[확인 2]`에서 `01`·`02`·`07`·`08`이 1인지 확인합니다. `18 auth.users`는 실행 전과 같고(로그인만 한 계정이 남아 있으면 1 이상), `19 storage.buckets`는 3이며, 나머지는 0이어야 합니다.

### 3.3 선물 코드 재발급

선물 당일 전에 코드가 만료됐거나 코드를 다시 확인해야 할 때 씁니다. 관리자 화면의 재발급은 로그인한 `OWNER`만 할 수 있어, 아직 아무도 연결되지 않은 `OWNER` 프로필에는 SQL이 유일한 방법입니다. 이전 미사용 코드는 즉시 만료됩니다.

앱의 재발급·연결 함수와 같은 순서(매장 → 프로필 → 초대 코드)로 잠급니다. 친구가 같은 순간 선물 코드를 입력해도 교착(`40P01`) 없이 한쪽이 끝난 뒤 다른 쪽이 실행됩니다.

```sql
-- [선물 코드 재발급] 카카오 미연결 OWNER 프로필의 선물 코드를 새로 발급
WITH locked_store AS (
  SELECT id
  FROM public.stores
  FOR UPDATE
),
owner_profile AS (
  SELECT p.id, p.store_id
  FROM locked_store AS s
  JOIN public.profiles AS p ON p.store_id = s.id
  WHERE p.role = 'OWNER' AND p.is_active = true AND p.auth_user_id IS NULL
  FOR UPDATE OF p
),
expired AS (
  UPDATE public.invite_codes AS ic
  SET expires_at = LEAST(ic.expires_at, now())
  FROM owner_profile AS o
  WHERE ic.profile_id = o.id AND ic.used_at IS NULL
  RETURNING ic.id
)
INSERT INTO public.invite_codes (store_id, profile_id, code, expires_at, created_by)
SELECT o.store_id, o.id, public._generate_invite_code(), now() + interval '7 days', NULL
FROM owner_profile AS o
RETURNING code, expires_at;
```

결과가 0행이면 연결되지 않은 `OWNER` 프로필이 없는 것입니다(이미 누군가 코드를 사용함).

### 3.4 매장명·프로필 이름 정정

매니저·크루 이름은 사장이 관리자 화면에서 고칩니다(`/admin` 직원 목록 → `[급여 · 정보 · 퇴사 관리]` → 이름 칸, 퇴사 처리된 직원 포함). 매장명과 사장님 본인 이름은 화면에서 고칠 수 없어 아래 SQL로 고칩니다. `[이름 정정 2]`는 사장님 본인 이름이나, 화면을 쓸 수 없을 때(사장 계정이 아직 연결되지 않은 인계 전 등)의 대체 절차입니다.

```sql
-- [이름 정정 1] 매장명 — 매장이 1곳일 때만 반영됨
UPDATE public.stores
SET name = '<매장명>'
WHERE (SELECT count(*) FROM public.stores) = 1
RETURNING name;
```

```sql
-- [이름 정정 2] 프로필 이름 — profile_id는 [확인 3]에서 확인
UPDATE public.profiles
SET name = '<정정할 이름>'
WHERE id = '<프로필 id>'
RETURNING name, role;
```

역할(`role`)은 SQL로 바꾸지 않습니다. 급여 조건 행의 유무가 역할에 묶여 있으므로, 역할이 틀렸으면 관리자 화면에서 퇴사 처리한 뒤 다시 등록합니다.

---

## 4. 테스트 기록 초기화

`[확인 2]`에서 테스트 기록이 나왔을 때만 합니다. 출퇴근 기록·영업일·문의·급여 스냅샷·프로필은 앱 화면에 삭제 경로가 없어 SQL로 지웁니다.

### 4.1 원칙

- **`prod` 전용이고, 인계 전(실제 운영 기록이 생기기 전)에만** 실행합니다. 인계 뒤에는 근태 보정 감사 로그와 확정 급여가 실제 기록이므로 이 절의 SQL을 쓰지 않습니다.
- 실행 전에 `[확인 2]` 결과를 남겨 두고, 실행 뒤 다시 `[확인 2]`를 돌려 기대한 행 수가 됐는지 확인합니다.
- 각 블록은 `BEGIN … COMMIT` 한 묶음입니다. 중간에 오류가 나면 전체가 취소됩니다. 삭제는 되돌릴 수 없으므로 자리표시와 대상 프로젝트를 다시 확인한 뒤 실행합니다.
- `prod`에는 매장이 1곳이라는 전제로 조건 없이 지웁니다.

### 4.2 삭제 순서 (외래 키 기준)

아래 순서를 어기면 `violates foreign key constraint` 오류(`23503`)로 전체가 취소됩니다. 급여 두 테이블(순서 1·2)에 행이 있으면 순서를 지켜도 그 두 테이블의 `DELETE`를 불변 트리거가 거부해 전체가 취소됩니다([4.5절](#45-급여-스냅샷-불변성-트리거)).

| 순서 | 테이블 | 먼저 지워야 하는 이유 |
| :--- | :--- | :--- |
| 1 | `payroll_snapshots` | `payroll_runs`와 `profiles`를 참조 |
| 2 | `payroll_runs` | `profiles`(`confirmed_by`)를 참조 |
| 3 | `attendance_logs` | `daily_operations`(`operation_id`)와 `profiles`를 참조 |
| 4 | `daily_operations` | `profiles`(`opened_by`·`closed_by`)를 참조 |
| 5 | `shifts` | `profiles`를 참조 |
| 6 | `support_inquiries` | `profiles`(`reporter_id`)를 참조 |
| 7 | `supply_requests` | `profiles`(`requested_by`·`purchased_by`)를 참조 |
| 8 | `recipes` · `operation_manuals` | `profiles`(`created_by`·`updated_by`)를 참조 |
| 9 | `invite_codes` | `profiles`를 참조 |
| 10 | `profiles` | `stores`를 참조. `employee_pay_profiles`·`employee_pay_terms`는 함께 삭제됨(`ON DELETE CASCADE`) |
| 11 | `stores` | 마지막 |

### 4.3 초기화 SQL

상황에 맞는 것 하나를 고릅니다.

| 선택 | 지우는 범위 | 쓰는 경우 |
| :--- | :--- | :--- |
| **초기화 A** (전체) | 14개 테이블 전부 | `prod`에 실제 값이 아직 하나도 없을 때. 가장 단순하며, 끝난 뒤 3절 부트스트랩을 다시 합니다 |
| **초기화 B** (운영 기록만) | 순서 1~7 | 매장·`OWNER`·레시피·매뉴얼·직원을 이미 실제 값으로 넣었고 테스트 기록만 지울 때. `OWNER` 프로필이 아직 미연결이거나 친구 계정에 연결돼 있어야 합니다 |
| **초기화 C** (프로필 지정 삭제) | 지정한 직원 프로필과 그 초대 코드·급여 조건 | 초기화 B 뒤에 테스트 직원 프로필까지 없앨 때 |

```sql
-- [초기화 A] 전체 초기화 — 끝난 뒤 3절 부트스트랩을 다시 실행
BEGIN;
-- 주의: prod에 급여 불변 트리거(20261209000100 마이그레이션)가 적용된 뒤에는 급여 확정 기록이 1건이라도 있으면
--       아래 두 줄이 거부되어 블록 전체가 취소됨. 두 테이블 모두 0건이면 그대로 통과 → 4.5절
DELETE FROM public.payroll_snapshots;
DELETE FROM public.payroll_runs;
DELETE FROM public.attendance_logs;
DELETE FROM public.daily_operations;
DELETE FROM public.shifts;
DELETE FROM public.support_inquiries;
DELETE FROM public.supply_requests;
DELETE FROM public.recipes;
DELETE FROM public.operation_manuals;
DELETE FROM public.invite_codes;
DELETE FROM public.profiles;   -- employee_pay_profiles, employee_pay_terms는 CASCADE로 함께 삭제
DELETE FROM public.stores;
COMMIT;
```

```sql
-- [초기화 B] 운영 기록만 삭제 — 매장·프로필·급여 조건·초대 코드·레시피·매뉴얼은 유지
BEGIN;
-- 주의: prod에 급여 불변 트리거(20261209000100 마이그레이션)가 적용된 뒤에는 급여 확정 기록이 1건이라도 있으면
--       아래 두 줄이 거부되어 블록 전체가 취소됨. 두 테이블 모두 0건이면 그대로 통과 → 4.5절
DELETE FROM public.payroll_snapshots;
DELETE FROM public.payroll_runs;
DELETE FROM public.attendance_logs;
DELETE FROM public.daily_operations;
DELETE FROM public.shifts;
DELETE FROM public.support_inquiries;
DELETE FROM public.supply_requests;
COMMIT;
```

```sql
-- [초기화 C] 지정한 직원 프로필 삭제 — 반드시 [초기화 B] 뒤에 실행, OWNER는 대상에서 제외됨
BEGIN;
DELETE FROM public.invite_codes
WHERE profile_id IN (
  SELECT id FROM public.profiles
  WHERE id IN ('<삭제할 프로필 id>')
    AND role <> 'OWNER'
);
DELETE FROM public.profiles
WHERE id IN ('<삭제할 프로필 id>')
  AND role <> 'OWNER';       -- employee_pay_profiles, employee_pay_terms는 CASCADE로 함께 삭제
COMMIT;
```

- 초기화 C의 `<삭제할 프로필 id>`는 `[확인 3]`의 `profile_id`입니다. 두 군데에 같은 값을 넣고, 여러 건이면 `'id1', 'id2'`처럼 쉼표로 잇습니다. `OWNER`의 id가 섞여 들어가도 그 프로필과 선물 코드는 지워지지 않습니다.
- 초기화 C에서 `OWNER`를 막아 둔 것은 레시피·매뉴얼이 등록자(`OWNER`)를 참조하기 때문입니다. `OWNER` 프로필까지 바꿔야 하면 초기화 A를 씁니다.
- 초기화 B를 건너뛰고 C만 실행하면, 그 직원의 근무 일정·출퇴근 기록이 남아 있는 한 외래 키 오류로 취소됩니다.
- **초기화 B·C는 카카오 연결(`profiles.auth_user_id`)을 풀지 않고, 매장도 그대로 둡니다.** 그래서 B·C 뒤에는 3.2절 부트스트랩이 아무것도 넣지 않고(매장이 이미 있음), 3.3절 재발급도 0행입니다(미연결 `OWNER`가 없음). `[확인 3]`에서 `OWNER`의 `kakao_linked`가 `true`인데 그 계정이 친구가 아니라면 친구가 연결할 방법이 없으므로 **초기화 A**를 씁니다.

### 4.4 Storage 파일과 로그인 계정 정리

SQL로 지우지 않고 대시보드에서 지웁니다.

- **Storage 파일:** Dashboard → **Storage** → `inquiry-screenshots` · `recipe-images` · `manual-images` 버킷에서 파일을 골라 삭제합니다. `storage.objects`를 SQL로 지우면 실제 파일이 남을 수 있어 쓰지 않습니다. 초기화 A 뒤에는 매장 id가 새로 발급되므로, 이전 매장 id 폴더의 파일은 앱에서 더는 보이지 않습니다. 버킷 3개는 지우지 않습니다.
- **로그인 계정(`auth.users`):** Dashboard → **Authentication** → **Users**에서 테스트에 쓴 카카오 계정을 삭제합니다. `[확인 2]`의 건수로는 누구 계정인지 알 수 없으므로, 가입 시각과 계정 정보로 테스트 계정인지 확인한 뒤 지웁니다. `profiles.auth_user_id`가 이 계정을 참조하는 동안에는 삭제가 거부되므로, 프로필을 먼저 지운 뒤(초기화 A 또는 C) 삭제합니다.

### 4.5 급여 스냅샷 불변성 트리거

`payroll_snapshots`·`payroll_runs`의 수정·삭제를 막는 트리거가 [`20261209000100_m1_rpc_input_integrity.sql`](../../backend/supabase/migrations/20261209000100_m1_rpc_input_integrity.sql) 6절로 추가됐습니다([이슈 #33](https://github.com/k-haechan/bulkuk/issues/33)).

- **적용 확인** — `main`에 포함된 마이그레이션입니다. 대상 DB의 `[확인 1]` 결과에서 `20261209000100`을 확인합니다.
- **동작:**
  - `UPDATE`·`DELETE`는 행 단위 트리거입니다. 지울 행이 0건이면 `DELETE FROM public.payroll_snapshots;`도 그대로 통과합니다. 1건이라도 있으면 `PAYROLL_RECORD_IMMUTABLE:` 뒤에 테이블 이름이 붙은 오류로 거부되고, 초기화 블록 전체가 취소됩니다.
  - `TRUNCATE`는 행 수와 상관없이 항상 거부됩니다. 이 문서의 초기화 SQL은 `TRUNCATE`를 쓰지 않습니다.
  - 트리거는 실행 역할을 가리지 않으므로 SQL Editor에서도 똑같이 거부됩니다.
- **확정 급여가 없으면(`[확인 2]`의 15·16이 모두 0):** 트리거 적용 전후와 상관없이 초기화 A·B를 그대로 실행할 수 있습니다.
- **확정 급여가 1건이라도 있으면(15·16 중 하나라도 1 이상):** 트리거가 적용된 뒤에는 앱 화면으로도 SQL Editor로도 지울 수 없고, 그 기록이 참조하는 직원 프로필도 지울 수 없습니다(초기화 A·B는 트리거, 초기화 C는 외래 키 `23503`으로 취소). 초기화를 중단하고 확정 기록을 유지합니다. 트리거를 끄거나 삭제하지 않습니다.
- 인계 전 `prod`에서 급여 확정 버튼을 누르지 않으면 이 상황은 생기지 않습니다([5절](#5-자료를-받은-뒤-넣는-순서)). 직원이 없어도 확정하면 `payroll_runs`에 1건이 생기므로 마찬가지입니다.

---

## 5. 자료를 받은 뒤 넣는 순서

| 단계 | 누가 | 어디서 | 넣는 것 |
| :--- | :--- | :--- | :--- |
| 1 | 개발자 | Supabase SQL Editor ([3절](#3-day-0-owner-부트스트랩)) | 매장명, 사장님 표시 이름, 선물 코드 |
| 2 | 친구 | `/auth` | 카카오 로그인 → 6자리 선물 코드 입력 → 이름·직급 확인 |
| 3 | 친구 (매장 현장) | `/admin?tab=settings` | 매장 좌표, 출퇴근 체크 허용 반경, 평일·주말 기본 근무 시간 |
| 4 | 친구 | `/store/manuals` | 오픈·마감 매뉴얼 |
| 5 | 친구 | `/store/recipes` | 레시피와 사진 |
| 6 | 친구 | `/admin` 직원 탭 | 직원 등록, 초대 코드 전달 |
| 7 | 친구 | `/shifts` | 근무표 (인계 뒤 운영하면서 입력) |

4~6단계는 친구 계정으로 로그인한 화면에서만 할 수 있습니다. 개발자가 대신 입력하려면 친구 폰이나 친구가 로그인해 둔 브라우저가 필요합니다.

### 단계별 주의점

**1단계 — 부트스트랩.** 매장명과 사장님 표시 이름은 화면에서 고칠 수 없으니 받은 표기 그대로 넣습니다.

**2단계 — 첫 로그인.**
- 선물 코드는 한 번만 쓸 수 있습니다. 만료됐으면 [3.3절](#33-선물-코드-재발급)로 재발급합니다.
- 개발자 카카오 계정으로 `prod`에서 선물 코드를 입력하지 않습니다. 카카오 계정 하나는 프로필 하나에만 연결되고, 연결을 푸는 화면이 없습니다.

**3단계 — 매장 좌표.**
- 매장 입구나 카운터에 서서 `[현재 내 위치로 매장 좌표 설정]`을 누릅니다. 이 버튼은 입력란을 채우기만 하므로, 안내에 나온 정확도(±m)를 확인한 뒤 **`[허용 반경 및 매장 좌표 저장]`을 눌러야 반영**됩니다.
- 허용 반경은 30~50m 정수입니다(기본 40m). 50m를 넘기려면 마이그레이션과 코드 수정이 필요합니다.
- 저장 뒤 같은 자리에서 출근 체크가 되는지, 건물 밖 몇 걸음에서도 되는지 확인합니다. 3단계를 마치기 전에는 임시 좌표가 기준이라 직원의 출퇴근 체크가 거리 초과로 실패할 수 있습니다.
- `기본 근무 시간`에서 평일과 주말의 통상 출퇴근 시각을 확인한 뒤 `[기본 근무 시간 저장]`을 누릅니다. 새 근무 등록 창을 평일과 주말에 각각 열어 확인합니다. 기존 근무 일정은 바뀌지 않습니다.

**4단계 — 오픈·마감 매뉴얼.**
- 항목마다 단계(오픈/마감), 제목(1~80자), 설명(선택), `필수 체크` 여부, 정렬 순서, 참고 사진(선택)을 넣습니다.
- **`필수 체크` 항목은 오픈·마감 버튼을 막습니다.** 하나라도 체크하지 않으면 오픈과 마감이 진행되지 않으므로, 실제로 매번 확인하는 항목만 필수로 둡니다.
- 매뉴얼이 한 건도 없으면 체크 없이 오픈·마감할 수 있습니다. 매뉴얼을 다 넣기 전에도 매장 운영은 막히지 않습니다.

**5단계 — 레시피와 사진.**
- 분류는 `주류`·`음식` 두 가지뿐입니다. 메뉴명 1~60자, 조리·푸어링 가이드 1~1,500자(필수), 재료는 이름 60자·분량 40자로 최대 40개, 정렬 순서는 정수입니다.
- 사진은 JPEG·PNG·WebP만 올라갑니다. 원본은 30MB까지 받고, 긴 변이 1,280px를 넘으면 올리기 전에 자동으로 줄입니다. 줄인 결과가 5MB를 넘으면 올라가지 않습니다. 폰으로 찍은 사진은 미리 줄이지 않아도 됩니다.
- 사진은 파일을 고르는 순간 올라갑니다. 저장하지 않고 창을 닫거나 다른 사진으로 바꾸면 방금 올린 파일은 자동으로 지워집니다([이슈 #33](https://github.com/k-haechan/bulkuk/issues/33) M-9, 2026-12-09 dev 버킷에서 확인). 다만 편집 중에 브라우저 탭이나 앱을 닫으면 파일이 남을 수 있으니, 사진을 고른 뒤에는 저장하거나 창을 닫아 마칩니다.

**6단계 — 직원 등록.**
- **역할(매니저/크루)은 등록 뒤 화면에서 고칠 수 없습니다.** 명단을 확정한 뒤 등록합니다. 틀리면 퇴사 처리 후 다시 등록해야 하고, 퇴사 처리된 프로필은 목록에 남습니다. 이름(1~20자) 오타는 직원 목록의 `[급여 · 정보 · 퇴사 관리]` 창에서 고칩니다.
- 시급·월급 입력란은 빈칸으로 시작합니다. 비운 채 저장하면 그 칸 아래에 `시급을 입력해 주세요.`(또는 `월급을 입력해 주세요.`)가 나오고 등록되지 않습니다.
- 시급은 1~1,000,000원, 월급은 1~50,000,000원 정수입니다. 절사 단위는 10원 또는 1원, 기본 휴게는 0~480분(시급제만 해당, 월급제는 0분 고정)입니다. 연락처는 30자, 급여 계좌는 60자까지입니다.
- 등록하면 직원용 초대 코드가 나옵니다(72시간 유효). 만료되면 직원 목록에서 재발급합니다. 직원 목록 화면에 미사용 코드가 그대로 보이므로 화면 공유에 주의합니다.

**인계 전 `prod`에서 하지 않을 것.**
- **급여 확정 버튼(`/admin?tab=pay`)을 누르지 않습니다.** 확정하면 불변 스냅샷이 생기고 화면에서 지울 수 없으며, 급여 불변 트리거가 적용된 뒤에는 SQL Editor로도 지울 수 없습니다([4.5절](#45-급여-스냅샷-불변성-트리거)). 확정은 대상 월의 다음 달 1일 06:00(KST) 이후에만 열립니다.
- 테스트로 출퇴근 체크·오픈·마감·문의를 남겼다면 인계 전에 [4절](#4-테스트-기록-초기화)로 지웁니다.

---

## 6. `dev` → `main` 릴리스 전 체크리스트

> [!IMPORTANT]
> 이 절의 작업(변수 등록, `main` 머지, 워크플로 수동 실행, 콘솔 설정 변경)은 전부 **저장소 소유자의 승인 사항**입니다.

### 6.1 `main` 머지 때 자동으로 되는 것과 사람이 하는 것

| 구분 | 내용 | 근거 |
| :--- | :--- | :--- |
| 자동 | Cloudflare가 `main`을 빌드해 `bulkuk-prod`에 배포 | Cloudflare Workers GitHub 연동 ([`cloudflare.md` 2.1절](cloudflare.md#21-bulkuk-prod-main-브랜치)) |
| 자동 | `prod` DB에 미적용 마이그레이션 적용. **머지에 `backend/supabase/migrations/**`·`config.toml`·워크플로 파일 변경이 들어 있을 때만** 실행됨. 잡은 `main`만 허용하는 `prod` Environment로 실행됨 | [`deploy-prod.yml`](../../.github/workflows/deploy-prod.yml) |
| 자동 | PR·푸시 검증(`frontend-verify`, `db-verify`) | [`ci.yml`](../../.github/workflows/ci.yml) |
| 자동 | 4시간마다 Keep-Alive 호출(공개 저장소에 60일 동안 커밋이 없으면 GitHub이 끔, [`supabase.md` 5절](supabase.md#5-무료-플랜-7일-휴면-방지-keep-alive)) | [`daily-maintenance-sync.yml`](../../.github/workflows/daily-maintenance-sync.yml) |
| 사람 | Cloudflare 런타임·빌드 변수와 Secrets 등록 | 저장소에 값이 없음 |
| 사람 | Supabase Auth URL 설정, 카카오 콘솔, 디스코드 웹훅 발급 | 대시보드에서만 가능 |
| 사람 | Day-0 부트스트랩, 테스트 기록 초기화 | `db push`는 스키마만 옮기고 행 데이터는 넣지 않음 |

- 앱 배포(Cloudflare)와 DB 마이그레이션(GitHub Actions)은 서로 기다리지 않는 별개 파이프라인입니다. 새 마이그레이션에 기대는 코드가 함께 나갈 때는 머지 직후 둘 다 끝났는지 확인하기 전까지 `prod`가 잠깐 어긋날 수 있습니다.
- 마이그레이션은 `db push`가 파일명 순서대로, 아직 적용되지 않은 것만 한 번에 적용합니다. 순서를 사람이 고를 필요는 없습니다.

### 6.2 머지 전

**매장 현장 검증** — 2026-12-15부터 릴리스 전 `bulkuk-dev` 검증 대신 인계 뒤 `prod` 첫 주 운영으로 확인합니다([ADR-0030](../adr/0030-매장-현장-검증을-인계-후-prod-첫-주-운영으로-대신.md)). 아래 표의 흐름과 통과 기준은 그대로 쓰고, 순서와 기록 방법은 [`handover-agent-runbook.md`](handover-agent-runbook.md) Phase 6을 따릅니다. [#16](https://github.com/k-haechan/bulkuk/issues/16)에 기기·OS, 역할, 통과 여부와 미확인 항목만 남깁니다. [기존 dev QA](../archive/qa/2026-12-07-m1-dev-qa-report.md)와 매장 현장 결과를 구분합니다.

| 확인할 흐름 | 통과 기준 |
| --- | --- |
| iOS·Android | 홈 화면에 설치하고 카카오 로그인 후 앱을 다시 열어도 담당 역할의 화면이 열림 |
| 출퇴근 체크 | 실내에서 허용 반경(30~50m) 내 체크 성공, 반경 밖에서 거부. 좌표는 기록하지 않음 |
| 오픈·마감 | 매니저 혼자 자정이 지나 마감할 때 동시 퇴근이 처리되고 기록은 오픈한 영업일에 남음 |
| 매장 허브·급여 | 레시피·매뉴얼·필요 물품의 역할별 열람과 편집 권한 확인. 매니저·크루 각각 `/payroll`에서 본인 기록만 확인 |
| 디스코드 | 출근·퇴근·보정·근무 변경 요청·결재, 오픈·마감·긴급 물품, 문의까지 9종을 [이벤트 명세](../milestones/m1/prd.md)와 대조. `dev`에서는 테스트 채널, `prod` 첫 주에는 운영 채널에서 수신하고 민감정보는 노출되지 않음 |
| 알림 장애 | 격리된 테스트 환경에서 웹훅 응답 실패·지연 시에도 저장이 끝나고 새로고침 뒤 중복이 없음. 운영 웹훅은 변경하지 않음. 현장에서는 확인하지 않고 `X-12` 근거로 대신함([`e2e-test-list.md`](../milestones/m1/e2e-test-list.md), #102). 테스트로 검증한 것은 웹훅이 429·네트워크 오류여도 `notifyDiscord`가 예외를 던지지 않는 것과 퇴근 체크가 디스코드 시간 초과 전에 응답하는 것뿐임. 3초 뒤 요청 중단과 저장 성공 뒤에만 알림을 예약하는 순서는 코드로만 확인함. 새로고침 뒤 중복이 없는지는 `X-12` 근거에 들어 있지 않음 |

**운영 환경 확인**

- [ ] `20261217000220` 적용 전에는 [#87](https://github.com/k-haechan/bulkuk/pull/87)의 앱 변경을 먼저 배포합니다. 기존 앱이 보내는 퇴사일 인자 2개를 새 DB 함수가 받지 않아 직원 수정이 일시적으로 실패할 수 있습니다. `main`에 아직 앱 변경이 없다면 해당 앱 변경만 먼저 반영하고 `bulkuk-prod` 배포 성공을 확인한 뒤 DB 변경을 포함한 릴리스를 진행합니다([ADR-0026](../adr/0026-퇴사일은-퇴사-처리에서만-기록.md)).
- [x] **`bulkuk-prod`에 `NEXT_PUBLIC_APP_URL` 등록.** 2026-12-13에 Runtime Variables와 Build variables 양쪽에 `prod` 앱 주소를 등록했습니다(GitHub Issue #63). 주소를 바꿀 때는 양쪽을 함께 고치고 `bulkuk-prod`를 다시 빌드·배포합니다. Build variables에 값이 있으면 빌드할 때 번들에 고정되기 때문입니다. 이 값은 서버 코드에서만 읽으므로 Build variables에 없을 때는 Runtime Variables 값을 실행 시점에 읽습니다([`cloudflare.md` 2.3절](cloudflare.md#23-런타임-환경-변수-및-secrets-등록)).
- [ ] `bulkuk-prod`의 나머지 9종이 `prod` 값으로 들어 있는지 확인합니다([`README.md` 4.1절](README.md#41-cloudflare-workers-런타임-변수--secrets-m1-기준-10종)). `NEXT_PUBLIC_SUPABASE_URL`·`NEXT_PUBLIC_SUPABASE_ANON_KEY`도 Build variables에 있어야 합니다.
- [x] 그중 `SESSION_FORWARD_SECRET`은 `bulkuk-dev`와 다른 새 값으로 등록했습니다(2026-12-13, GitHub Issue #47). 다시 등록할 때도 `bulkuk-dev`와 다른 값을 씁니다([`cloudflare.md` 2.3절](cloudflare.md#23-런타임-환경-변수-및-secrets-등록)). 등록하지 않아도 앱은 동작하지만 화면 이동이 느려집니다(페이지마다 세션을 직접 확인).
- [ ] `DISCORD_WEBHOOK_ATTENDANCE`·`OPERATIONS`·`SUPPORT`가 `DEV 테스트` 채널이 아니라 운영 채널(`#출퇴근-근무표`·`#오픈-마감`·`#개발자-문의`)의 웹훅인지 확인합니다. Secret은 등록 뒤 값을 다시 볼 수 없으므로, 확신이 없으면 운영 채널에서 웹훅을 새로 발급해 덮어씁니다([`integrations.md` 3.2절](integrations.md#32-webhook-발급-및-개발자-멘션-id-확인)).
- [ ] `DISCORD_DEVELOPER_USER_ID`가 긴급 문의 때 멘션받을 사람의 ID인지 확인합니다.
- [ ] 카카오 디벨로퍼스 콘솔에서 동의 화면에 보이는 **앱 이름·앱 아이콘**을 확인합니다. 친구와 직원이 첫 로그인 때 보는 화면입니다. `prod` Supabase의 Callback URL이 Redirect URI에 등록돼 있는지도 함께 봅니다([`integrations.md` 2절](integrations.md#2-kakao-developers-oauth-인증)).
- [ ] `prod` Supabase → Authentication의 Site URL과 Redirect URLs가 `prod` 앱 주소인지 확인합니다([`supabase.md` 4.1절](supabase.md#41-url-configuration)).
- [ ] GitHub Secrets 9종이 등록돼 있는지 확인합니다. 저장소 시크릿 7종(`dev` Keep-Alive용 2종 포함)과 `prod` Environment 시크릿 2종입니다([`README.md` 4.2절](README.md#42-github-actions-secrets-9종)).
- [x] GitHub `prod` Environment를 `main`만 허용하도록 만들고 `SUPABASE_PROJECT_ID_PROD`·`SUPABASE_DB_PASSWORD_PROD`를 그곳으로 옮겼습니다(2026-12-10 완료, GitHub Issue #64). 저장소 시크릿의 같은 이름 2개는 지웠고, 지운 뒤 `main`에서 수동 실행한 prod DB 배포가 성공했습니다(실행 48474941189). 머지 전에는 **Settings → Environments → prod**에 두 시크릿이 있고 저장소 시크릿에는 없는지만 봅니다([`README.md` 4.2절](README.md#prod-environment-prod-db-배포-보호)).
- [ ] `main`에 없는 마이그레이션 목록을 확인합니다: `git diff --stat origin/main origin/dev -- backend/supabase/migrations`.
- [ ] `[확인 2]`의 15·16 중 하나라도 1 이상이면 초기화를 중단하고 [4.5절](#45-급여-스냅샷-불변성-트리거)을 확인합니다.
- [ ] `dev`에서 같은 코드가 `bulkuk-dev`에 배포돼 손으로 확인된 상태인지 봅니다.

### 6.3 머지 직후

- [ ] GitHub → Actions에서 `Deploy Prod DB Migrations (Supabase)`가 성공했는지 확인합니다. 마이그레이션 변경이 없는 머지면 실행되지 않는 것이 정상입니다. 실행됐어야 하는데 없으면 `Run workflow`로 수동 실행합니다.
- [ ] Cloudflare → `bulkuk-prod` → Deployments에서 `main` 빌드가 성공했는지 확인합니다.
- [ ] `[확인 1]`을 다시 실행해 `main`의 마이그레이션이 모두 들어갔는지 봅니다.
- [ ] `prod` 앱의 `/auth`가 열리는지 확인합니다.
- [ ] Actions에서 `Maintenance Keep-Alive (every 4h)`를 수동 실행해 `Keep-Alive (prod)` 작업에서 `{"ok":true,"mode":"keep_alive"}`가 나오는지 확인합니다([`integrations.md` 1.2절](integrations.md#12-저장소-secrets-및-운영-수칙)).

디스코드 웹훅과 문의 알림의 상세 링크는 실제 이벤트가 있어야 발송되므로, 인계 당일 첫 출근 체크·오픈에서 확인합니다([`docs/context.md` 8절](../context.md#선물-및-소유권-인계-시점) 5번).

---

## 7. SQL 템플릿 검증 방법

이 문서의 SQL은 원격 DB가 아니라 로컬 임시 PostgreSQL 17에서 검증합니다. `backend/supabase/tests/ci_bootstrap.sql` → 마이그레이션 전체 → `seed.sql` 순으로 적용한 뒤, RPC(`create_staff_profile`·`create_shift`·`open_store`·`record_attendance`·`close_store`·`confirm_payroll`)로 운영 기록을 만들고 각 블록을 실행합니다. `confirm_payroll`은 확정 급여가 있는 경우를 확인할 때만 씁니다. 블록은 슈퍼유저가 아니라 `public` 테이블·함수를 소유한 일반 역할로 실행합니다. 템플릿을 고치면 같은 방법으로 다시 확인합니다.

| 블록 | 로컬 검증 | 비고 |
| :--- | :--- | :--- |
| `[확인 2]` · `[확인 3]` | 검증함 | `auth.users`·`storage.*`는 CI용 간이 테이블 기준 |
| `[부트스트랩]` · `[선물 코드 재발급]` · `[이름 정정 1·2]` | 검증함 | 부트스트랩 뒤 `redeem_invite_code` → `open_store`까지 확인. `[선물 코드 재발급]`은 연결 요청이 매장을 먼저 잠근 상태에서 실행하면 그 연결이 끝날 때까지 기다렸다가 0행으로 끝나는 것을 2세션으로 확인함(매장을 먼저 잠그지 않던 이전 템플릿은 `40P01`) |
| `[초기화 A]` · `[초기화 B]` · `[초기화 C]` | 검증함 | 순서를 바꾸면 `23503`으로 실패하는 것도 확인. 급여 불변 트리거(`20261209000100`)까지 적용한 상태에서 세 경우를 확인함: ① 확정 급여 0건이면 A·B·C 모두 통과 ② 확정 급여가 있으면(runs 1·snapshots 3) A·B는 `PAYROLL_RECORD_IMMUTABLE:payroll_snapshots`, C는 `23503`으로 실패하고 롤백 뒤 모든 행 수가 그대로 ③ 직원 0명 매장에서 확정하면(runs 1·snapshots 0) A·B가 `PAYROLL_RECORD_IMMUTABLE:payroll_runs`로 실패하고 행 수가 그대로. 두 테이블이 0건이어도 `TRUNCATE`는 거부됨 |
| `[확인 1]` | **미검증** | `supabase_migrations.schema_migrations`는 Supabase에만 있는 테이블 |
| 4.4절 대시보드 삭제(Storage 파일, `auth.users`) | **미검증** | 로컬에는 Supabase Storage·Auth가 없음 |
| SQL Editor에서의 `BEGIN … COMMIT` 동작 | **미검증** | 실행 뒤 `[확인 2]`로 결과를 확인 |
| SQL Editor 실행 역할의 실제 권한 | **미검증** | 로컬에서는 테이블·함수를 소유한 일반 역할(슈퍼유저 아님)로 실행해 확인했지만, Supabase의 `postgres` 역할이 `auth`·`storage`·`supabase_migrations` 스키마에 가진 권한은 로컬에서 재현할 수 없음. 권한 오류(`42501`)가 나면 중단하고 오류 문구를 확인 |
