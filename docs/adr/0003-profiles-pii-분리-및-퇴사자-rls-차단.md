# ADR-0003: 직원 공용 신원(`profiles`)·PII(`employee_pay_profiles`) 분리 및 퇴사자 RLS 차단

- **상태:** Superseded by [ADR-0010](0010-m1-영업일-급여-쓰기-권한.md) *(쓰기 경로만 대체: 급여 조건·연락처 쓰기는 서버 전용 RPC가 하고, 급여 조건 컬럼은 [M1 TRD 1.2절](../milestones/m1/trd.md#12-m1-코어-테이블-명세)의 `employee_pay_terms`를 따른다. `profiles`·PII 분리, 퇴사자 RLS 차단, 사장·본인 읽기 범위는 유지)*
- **결정일:** 2026-12-01
- **관련 문서:** [`docs/context.md` 7절](../context.md#7-공통-보안--rls--시크릿-관리) · [`docs/milestones/m1/trd.md` 1.2절](../milestones/m1/trd.md#12-m1-코어-테이블-명세) · [`docs/milestones/m1/trd.md` 2절](../milestones/m1/trd.md#2-m1-postgresql-rls-정책-및-헬퍼-보안)

---

## 배경 (Context)

근무표 조회, 대타 후보 선택, 오픈·마감 담당자 표시, 필요 물품 등록자 표시 등 매장 앱 전반에서 재직 직원들이 서로의 **이름과 역할**을 조회해야 합니다. 반면 직원의 **시급·월급·수당 규칙·연락처·계좌번호(PII)**는 반드시 `OWNER`와 본인만 열람 가능해야 합니다. 또한 퇴사 처리된 직원이 기존 카카오 세션으로 재접속해 매장 레시피·매뉴얼·과거 데이터를 열람하는 것을 DB 레벨에서 차단해야 합니다.

## 결정 (Decision)

1. **테이블 물리 분리 (`profiles` vs `employee_pay_profiles`):**
   - `profiles`: `id`, `store_id`, `auth_user_id`, `name`, `role`, `is_active`만 담아 **PII 0%**를 유지합니다. 소속 매장 재직자 전원(`OWNER`/`MANAGER`/`CREW`)의 `SELECT`를 직접 허용합니다.
   - `employee_pay_profiles`: `pay_type`, `hourly_wage`, `monthly_salary`, `pay_rules`, `phone`, `bank_account`를 1:1 격리하고, `(profile_id, store_id)` 복합 FK로 `profiles(id, store_id)`를 참조해 매장 불일치를 DB 레벨에서 차단합니다. RLS는 **`OWNER` 및 본인 행만 `SELECT`**(쓰기는 `OWNER` 전용)로 잠급니다.
2. **RLS 헬퍼 함수 보안 및 퇴사자 완전 차단:**
   - `current_profile_id()`, `current_store_id()`, `current_user_role()`은 `profiles` RLS 평가 시 무한 재귀(`42P17`)와 search_path 하이재킹을 막기 위해 반드시 **`SECURITY DEFINER STABLE SET search_path = public`**으로 선언합니다.
   - 모든 헬퍼 내부 조건에 **`WHERE auth_user_id = auth.uid() AND is_active = true`**를 강제합니다. 퇴사자(`is_active = false`)는 헬퍼가 `NULL`을 반환해 모든 테이블·Storage RLS가 즉시 차단되며 Next.js 세션 가드에서 `/auth/inactive`로 리다이렉트됩니다.
3. **소프트 비활성화 & 자폭 방지:** 직원은 과거 근태·급여 감사 이력 보존을 위해 물리 삭제하지 않고 `is_active = false`로 비활성화하며(`ON DELETE RESTRICT`), `OWNER` 본인 계정의 실수 비활성화(Self-lockout)는 서버에서 차단합니다.

## 검토한 대안 (Considered Alternatives)

- **`profiles` 단일 테이블 + 공용 View(`v_store_members`) 우회:** PostgreSQL RLS는 컬럼 단위가 아니라 행 단위이므로, `profiles`에 시급·계좌가 섞여 있으면 `SELECT` 정책과 별도 `SECURITY DEFINER` View를 병행해야 해 조인·유지보수 복잡도와 실수로 PII를 노출할 위험이 커 기각.
- **퇴사자 과거 급여 명세 열람 허용:** 퇴사 후에도 매장 앱 로그인 세션을 열어두면 권한 분기 실수로 레시피·매뉴얼·운영 현황에 접근할 공격 면적이 넓어지므로, 퇴사 즉시 전면 차단하고 필요 시 사장이 급여 내역을 별도 전달하는 정책 채택.

## 결과 및 트레이드오프 (Consequences)

- **장점:**
  - 별도 우회 View 없이 `profiles` 조인으로 근무표·오픈/마감·필요 물품 작성자 이름을 안전하고 단순하게 조회 가능.
  - PII 컬럼이 물리 분리되어 실수로 타인 시급·월급·계좌가 응답에 섞일 위험을 원천 차단.
  - 퇴사 처리 1회(`is_active = false`)로 전 테이블·Storage·API 접근이 즉시 무효화됨.
- **제약 / 주의사항:**
  - 직원 등록 시 `profiles` + `employee_pay_profiles` + `invite_codes`를 반드시 `create_staff_profile` 원자적 RPC로 동시 생성해야 함.
  - 향후 `profiles` 테이블에 어떤 개인정보(PII) 컬럼도 추가하지 않는 규칙을 엄격히 유지해야 함.
