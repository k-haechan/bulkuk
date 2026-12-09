-- ============================================================================
-- Bulkuk (벌컥) M1 RLS 역할별 SELECT 매트릭스 테스트 (PostgreSQL 17)
-- 기준 문서: docs/milestones/m1/trd.md 2.2절 "테이블별 RLS 매트릭스" (GitHub Issue #33 테스트 공백)
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
-- 로그인 세션(authenticated 역할 + request.jwt.claim.sub)을 역할별로 만들어, 도메인 테이블 14개에서
-- 보이는 행 수를 단언한다. 0 행 단언이 빈 테이블 때문에 통과하지 않도록 테이블마다 여러 프로필의
-- 행과 다른 매장의 행을 넣고, 사장은 0 보다 큰 정확한 행 수를 보는 것까지 확인한다.
--
--   세션       OWNER / MANAGER / CREW(오늘 오픈 담당) / CREW(지난 영업일 오픈 담당) /
--              CREW(오늘 오픈 담당이지만 미근무 처리) / CREW(오픈 담당 아님) /
--              퇴사자(is_active = false) / 프로필 없는 로그인 계정 / 다른 매장 OWNER·CREW
--   A. 매트릭스      세션 10종 x 테이블 14개의 보이는 행 수
--   B. 급여·연락처·계좌  본인과 사장 외에는 보이지 않음(행 단위로 직접 확인)
--   C. daily_operations  크루에게 보이는 행이 정확히 어느 영업일인지
--   D. 퇴사 처리 즉시 차단, 시도 제한 테이블, profiles 에 민감 컬럼 없음
--
-- Supabase 는 public 테이블에 authenticated 기본 권한을 주지만 이 CI 부트스트랩은 주지 않는다.
-- 그래서 이 파일 안에서 조회 권한만 테이블을 지정해 준다(ROLLBACK 으로 되돌아간다).
-- invite_code_attempts 는 마이그레이션이 권한을 회수한 테이블이라 일부러 주지 않는다.
--
-- 날짜는 전부 kst_business_date(now()) 기준 상대값으로 만든다(CI 는 아무 시각에나 돈다).
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

GRANT SELECT ON
  public.stores, public.profiles, public.employee_pay_profiles, public.employee_pay_terms,
  public.invite_codes, public.shifts, public.daily_operations, public.attendance_logs,
  public.payroll_runs, public.payroll_snapshots, public.support_inquiries, public.recipes,
  public.operation_manuals, public.supply_requests
TO authenticated;

DO $$
DECLARE
  v_store_a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa35';
  v_store_b uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa36';

  -- 로그인 계정(auth.users.id)
  v_oa_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3501';
  v_ma_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3502';
  v_c1_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3503';
  v_c2_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3504';
  v_c3_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3505';
  v_c4_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3506';
  v_x_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3507';
  v_stranger_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3508';
  v_ob_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3601';
  v_cb_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3602';

  -- 프로필
  v_oa uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3501';
  v_ma uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3502';
  v_c1 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3503';  -- 오늘 오픈 담당
  v_c2 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3504';  -- 어제 오픈 담당, 오늘은 일반 근무
  v_c3 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3505';  -- 오늘 오픈 담당이지만 미근무 처리
  v_c4 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3506';  -- 오픈 담당이 된 적 없음
  v_x uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3507';   -- 퇴사자
  v_ob uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3601';
  v_cb uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3602';

  v_today date := public.kst_business_date(now());
  v_d1 date := public.kst_business_date(now()) - 1;
  v_d2 date := public.kst_business_date(now()) - 2;
  v_ym char(7) := to_char(public.kst_business_date(now()) - interval '3 months', 'YYYY-MM');
  v_started date := public.kst_business_date(now()) - 400;

  v_op_a_d2 uuid;
  v_op_a_d1 uuid;
  v_op_a_today uuid;
  v_op_b_d1 uuid;
  v_op_b_today uuid;

  v_tables text[] := ARRAY[
    'stores', 'profiles', 'employee_pay_profiles', 'employee_pay_terms', 'invite_codes',
    'shifts', 'daily_operations', 'attendance_logs', 'payroll_runs', 'payroll_snapshots',
    'support_inquiries', 'recipes', 'operation_manuals', 'supply_requests'
  ];
  v_personas text[] := ARRAY[
    'OWNER', 'MANAGER', 'CREW_OPEN_TODAY', 'CREW_OPEN_YESTERDAY', 'CREW_OPEN_ABSENT',
    'CREW_PLAIN', 'RESIGNED', 'NO_PROFILE', 'OTHER_STORE_OWNER', 'OTHER_STORE_CREW'
  ];
  v_auth jsonb;
  v_expected jsonb;
  v_zero jsonb;
  v_persona text;
  v_table text;
  v_n integer;
  v_want integer;
  v_cells integer := 0;
  v_mismatch text[] := ARRAY[]::text[];
  v_dates date[];
  v_err text;
  v_self uuid;
  v_self_auth uuid;
  v_i integer;
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture (테이블 소유자 권한으로 직접 넣는다)
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_oa_auth, 'rls-owner-a@test.local'), (v_ma_auth, 'rls-mgr-a@test.local'),
    (v_c1_auth, 'rls-crew1@test.local'), (v_c2_auth, 'rls-crew2@test.local'),
    (v_c3_auth, 'rls-crew3@test.local'), (v_c4_auth, 'rls-crew4@test.local'),
    (v_x_auth, 'rls-resigned@test.local'), (v_stranger_auth, 'rls-stranger@test.local'),
    (v_ob_auth, 'rls-owner-b@test.local'), (v_cb_auth, 'rls-crew-b@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store_a, '벌컥 RLS테스트 A점', 37.5085, 127.1095, 40),
    (v_store_b, '벌컥 RLS테스트 B점', 37.5185, 127.1195, 40);

  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_oa, v_store_a, v_oa_auth, 'A사장', 'OWNER', true),
    (v_ma, v_store_a, v_ma_auth, 'A매니저', 'MANAGER', true),
    (v_c1, v_store_a, v_c1_auth, 'A크루1', 'CREW', true),
    (v_c2, v_store_a, v_c2_auth, 'A크루2', 'CREW', true),
    (v_c3, v_store_a, v_c3_auth, 'A크루3', 'CREW', true),
    (v_c4, v_store_a, v_c4_auth, 'A크루4', 'CREW', true),
    (v_x, v_store_a, v_x_auth, 'A퇴사자', 'CREW', false),
    (v_ob, v_store_b, v_ob_auth, 'B사장', 'OWNER', true),
    (v_cb, v_store_b, v_cb_auth, 'B크루', 'CREW', true);

  -- 연락처·계좌(민감 정보): A 6행, B 1행
  INSERT INTO public.employee_pay_profiles
    (profile_id, store_id, employment_started_on, employment_ended_on, phone, bank_account)
  VALUES
    (v_ma, v_store_a, v_started, NULL, '010-0000-0002', '테스트은행 000-02'),
    (v_c1, v_store_a, v_started, NULL, '010-0000-0003', '테스트은행 000-03'),
    (v_c2, v_store_a, v_started, NULL, '010-0000-0004', '테스트은행 000-04'),
    (v_c3, v_store_a, v_started, NULL, '010-0000-0005', '테스트은행 000-05'),
    (v_c4, v_store_a, v_started, NULL, '010-0000-0006', '테스트은행 000-06'),
    (v_x, v_store_a, v_started, v_d1, '010-0000-0007', '테스트은행 000-07'),
    (v_cb, v_store_b, v_started, NULL, '010-0000-0102', '테스트은행 001-02');

  -- 급여 조건: A 7행(크루1 은 2행), B 1행
  INSERT INTO public.employee_pay_terms
    (profile_id, store_id, effective_from, pay_type, hourly_wage, monthly_salary, rounding_unit, default_break_minutes)
  VALUES
    (v_ma, v_store_a, v_started, 'MONTHLY', NULL, 2800000, 10, 0),
    (v_c1, v_store_a, v_started, 'HOURLY', 11000, NULL, 10, 30),
    (v_c1, v_store_a, v_started + 200, 'HOURLY', 12000, NULL, 10, 30),
    (v_c2, v_store_a, v_started, 'HOURLY', 11500, NULL, 10, 0),
    (v_c3, v_store_a, v_started, 'HOURLY', 11500, NULL, 10, 0),
    (v_c4, v_store_a, v_started, 'HOURLY', 11500, NULL, 10, 0),
    (v_x, v_store_a, v_started, 'HOURLY', 11500, NULL, 10, 0),
    (v_cb, v_store_b, v_started, 'HOURLY', 13000, NULL, 10, 0);

  -- 초대 코드: A 2행, B 1행
  INSERT INTO public.invite_codes (store_id, profile_id, code, expires_at, created_by) VALUES
    (v_store_a, v_c4, 'RLSA01', now() + interval '1 day', v_oa),
    (v_store_a, v_x, 'RLSA02', now() - interval '1 day', v_oa),
    (v_store_b, v_cb, 'RLSB01', now() + interval '1 day', v_ob);

  -- 근무 일정: A 7행(오늘 5, 어제 2), B 1행
  INSERT INTO public.shifts
    (store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at, is_open_shift, is_absent, absent_note)
  VALUES
    (v_store_a, v_c1, v_today, (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_today::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', true, false, NULL),
    (v_store_a, v_c2, v_today, (v_today::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
      (v_today::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', false, false, NULL),
    (v_store_a, v_c3, v_today, (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_today::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', true, true, '개인 사정'),
    (v_store_a, v_c4, v_today, (v_today::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
      (v_today::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', false, false, NULL),
    (v_store_a, v_ma, v_today, (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_today::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul', false, false, NULL),
    (v_store_a, v_c2, v_d1, (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', true, false, NULL),
    (v_store_a, v_x, v_d1, (v_d1::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', false, false, NULL),
    (v_store_b, v_cb, v_today, (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_today::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', true, false, NULL);

  -- 영업일: A 3행(그제·어제 마감, 오늘 영업 중), B 2행(어제 마감, 오늘 영업 중)
  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
     attendance_confirmed_at, closing_handover_memo, no_handover_issue, closed_by, closed_at)
  VALUES
    (v_store_a, v_d2, 'CLOSED', v_oa, (v_d2::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d2::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d2::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul', 'A 그제 전달사항', false, v_oa,
      (v_d2::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul')
  RETURNING id INTO v_op_a_d2;

  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
     attendance_confirmed_at, closing_handover_memo, no_handover_issue, closed_by, closed_at)
  VALUES
    (v_store_a, v_d1, 'CLOSED', v_oa, (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul', 'A 어제 전달사항', false, v_oa,
      (v_d1::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul')
  RETURNING id INTO v_op_a_d1;

  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
  VALUES (v_store_a, v_today, 'OPENED', v_oa, now(), now())
  RETURNING id INTO v_op_a_today;

  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
     attendance_confirmed_at, closing_handover_memo, no_handover_issue, closed_by, closed_at)
  VALUES
    (v_store_b, v_d1, 'CLOSED', v_ob, (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul', 'B 어제 전달사항', false, v_ob,
      (v_d1::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul')
  RETURNING id INTO v_op_b_d1;

  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
  VALUES (v_store_b, v_today, 'OPENED', v_ob, now(), now())
  RETURNING id INTO v_op_b_today;

  -- 근태: A 6행, B 1행
  INSERT INTO public.attendance_logs
    (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES
    (v_store_a, v_today, v_op_a_today, v_c1, now() - interval '1 minute', NULL, NULL),
    (v_store_a, v_today, v_op_a_today, v_ma, now() - interval '1 minute', NULL, NULL),
    (v_store_a, v_d1, v_op_a_d1, v_c2, (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', 0),
    (v_store_a, v_d1, v_op_a_d1, v_c4, (v_d1::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', 0),
    (v_store_a, v_d1, v_op_a_d1, v_x, (v_d1::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d1::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', 0),
    (v_store_a, v_d2, v_op_a_d2, v_c1, (v_d2::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d2::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', 30),
    (v_store_b, v_today, v_op_b_today, v_cb, now() - interval '1 minute', NULL, NULL);

  -- 급여 확정: A 1건 + 명세 4행, B 1건 + 명세 1행
  INSERT INTO public.payroll_runs (store_id, year_month, confirmed_by) VALUES
    (v_store_a, v_ym, v_oa),
    (v_store_b, v_ym, v_ob);

  INSERT INTO public.payroll_snapshots
    (store_id, profile_id, year_month, pay_type_snapshot, total_work_minutes, rounding_unit_snapshot,
     monthly_salary_snapshot, base_pay, total_pay, confirmed_by)
  VALUES
    (v_store_a, v_ma, v_ym, 'MONTHLY', 9600, NULL, 2800000, 2800000, 2800000, v_oa),
    (v_store_a, v_c1, v_ym, 'HOURLY', 4800, 10, 0, 880000, 880000, v_oa),
    (v_store_a, v_c2, v_ym, 'HOURLY', 3600, 10, 0, 690000, 690000, v_oa),
    (v_store_a, v_x, v_ym, 'HOURLY', 2400, 10, 0, 460000, 460000, v_oa),
    (v_store_b, v_cb, v_ym, 'HOURLY', 3000, 10, 0, 650000, 650000, v_ob);

  -- 문의: A 4행, B 1행
  INSERT INTO public.support_inquiries (store_id, reporter_id, category, title, description) VALUES
    (v_store_a, v_oa, 'BUG', '사장 문의', '사장이 남긴 문의'),
    (v_store_a, v_ma, 'HOWTO', '매니저 문의', '매니저가 남긴 문의'),
    (v_store_a, v_c1, 'FEATURE', '크루1 문의', '크루1 이 남긴 문의'),
    (v_store_a, v_x, 'BUG', '퇴사자 문의', '퇴사 전에 남긴 문의'),
    (v_store_b, v_cb, 'BUG', 'B크루 문의', 'B 매장 문의');

  -- 레시피·매뉴얼: A 2행씩, B 1행씩
  INSERT INTO public.recipes (store_id, category, name, description, created_by, updated_by) VALUES
    (v_store_a, 'DRINK', 'A 하이볼', '테스트 레시피', v_oa, v_oa),
    (v_store_a, 'FOOD', 'A 안주', '테스트 레시피', v_oa, v_oa),
    (v_store_b, 'DRINK', 'B 하이볼', '테스트 레시피', v_ob, v_ob);

  INSERT INTO public.operation_manuals (store_id, phase, title, is_required, created_by, updated_by) VALUES
    (v_store_a, 'OPEN', 'A 오픈 점검', false, v_oa, v_oa),
    (v_store_a, 'CLOSE', 'A 마감 점검', false, v_oa, v_oa),
    (v_store_b, 'OPEN', 'B 오픈 점검', false, v_ob, v_ob);

  -- 필요 물품: A 3행, B 1행
  INSERT INTO public.supply_requests (store_id, item_name, status, requested_by, purchased_by, purchased_at) VALUES
    (v_store_a, 'A 라임', 'NEEDED', v_c1, NULL, NULL),
    (v_store_a, 'A 얼음', 'PURCHASED', v_ma, v_oa, now()),
    (v_store_a, 'A 냅킨', 'NEEDED', v_x, NULL, NULL),
    (v_store_b, 'B 라임', 'NEEDED', v_cb, NULL, NULL);

  -- --------------------------------------------------------------------------
  -- A. 매트릭스: 세션별·테이블별 보이는 행 수
  --    TRD 2.2절 매트릭스를 행 수로 옮긴 것이다. 숫자가 바뀌면 TRD 와 정책을 함께 확인한다.
  -- --------------------------------------------------------------------------
  v_auth := jsonb_build_object(
    'OWNER', v_oa_auth, 'MANAGER', v_ma_auth,
    'CREW_OPEN_TODAY', v_c1_auth, 'CREW_OPEN_YESTERDAY', v_c2_auth,
    'CREW_OPEN_ABSENT', v_c3_auth, 'CREW_PLAIN', v_c4_auth,
    'RESIGNED', v_x_auth, 'NO_PROFILE', v_stranger_auth,
    'OTHER_STORE_OWNER', v_ob_auth, 'OTHER_STORE_CREW', v_cb_auth
  );

  v_zero := '{"stores":0,"profiles":0,"employee_pay_profiles":0,"employee_pay_terms":0,"invite_codes":0,
    "shifts":0,"daily_operations":0,"attendance_logs":0,"payroll_runs":0,"payroll_snapshots":0,
    "support_inquiries":0,"recipes":0,"operation_manuals":0,"supply_requests":0}'::jsonb;

  v_expected := jsonb_build_object(
    -- 사장: 소속 매장 전체. 다른 매장 행은 하나도 섞이지 않는다.
    'OWNER', '{"stores":1,"profiles":7,"employee_pay_profiles":6,"employee_pay_terms":7,"invite_codes":2,
      "shifts":7,"daily_operations":3,"attendance_logs":6,"payroll_runs":1,"payroll_snapshots":4,
      "support_inquiries":4,"recipes":2,"operation_manuals":2,"supply_requests":3}'::jsonb,
    -- 매니저: 운영 데이터는 매장 전체, 급여·연락처·명세·문의는 본인 행만, 초대 코드·급여 확정 기록은 0
    'MANAGER', '{"stores":1,"profiles":7,"employee_pay_profiles":1,"employee_pay_terms":1,"invite_codes":0,
      "shifts":7,"daily_operations":3,"attendance_logs":6,"payroll_runs":0,"payroll_snapshots":1,
      "support_inquiries":1,"recipes":2,"operation_manuals":2,"supply_requests":3}'::jsonb,
    -- 크루(오늘 오픈 담당): 본인 행 + 오늘 영업 중 행과 직전 마감 행
    'CREW_OPEN_TODAY', '{"stores":1,"profiles":7,"employee_pay_profiles":1,"employee_pay_terms":2,"invite_codes":0,
      "shifts":1,"daily_operations":2,"attendance_logs":2,"payroll_runs":0,"payroll_snapshots":1,
      "support_inquiries":1,"recipes":2,"operation_manuals":2,"supply_requests":3}'::jsonb,
    -- 크루(어제 오픈 담당): 어제의 직전 마감 행(그제) 1건만. 섹션 C 참고
    'CREW_OPEN_YESTERDAY', '{"stores":1,"profiles":7,"employee_pay_profiles":1,"employee_pay_terms":1,"invite_codes":0,
      "shifts":2,"daily_operations":1,"attendance_logs":1,"payroll_runs":0,"payroll_snapshots":1,
      "support_inquiries":0,"recipes":2,"operation_manuals":2,"supply_requests":3}'::jsonb,
    -- 크루(오픈 담당이지만 미근무 처리): 영업일 행 0
    'CREW_OPEN_ABSENT', '{"stores":1,"profiles":7,"employee_pay_profiles":1,"employee_pay_terms":1,"invite_codes":0,
      "shifts":1,"daily_operations":0,"attendance_logs":0,"payroll_runs":0,"payroll_snapshots":0,
      "support_inquiries":0,"recipes":2,"operation_manuals":2,"supply_requests":3}'::jsonb,
    -- 크루(오픈 담당 아님): 영업일 행 0
    'CREW_PLAIN', '{"stores":1,"profiles":7,"employee_pay_profiles":1,"employee_pay_terms":1,"invite_codes":0,
      "shifts":1,"daily_operations":0,"attendance_logs":1,"payroll_runs":0,"payroll_snapshots":0,
      "support_inquiries":0,"recipes":2,"operation_manuals":2,"supply_requests":3}'::jsonb,
    -- 퇴사자: 본인 과거 근태·명세·문의·물품이 있어도 전 테이블 0
    'RESIGNED', v_zero,
    -- 프로필이 없는 로그인 계정: 전 테이블 0
    'NO_PROFILE', v_zero,
    -- 다른 매장: 자기 매장 행만
    'OTHER_STORE_OWNER', '{"stores":1,"profiles":2,"employee_pay_profiles":1,"employee_pay_terms":1,"invite_codes":1,
      "shifts":1,"daily_operations":2,"attendance_logs":1,"payroll_runs":1,"payroll_snapshots":1,
      "support_inquiries":1,"recipes":1,"operation_manuals":1,"supply_requests":1}'::jsonb,
    'OTHER_STORE_CREW', '{"stores":1,"profiles":2,"employee_pay_profiles":1,"employee_pay_terms":1,"invite_codes":0,
      "shifts":1,"daily_operations":2,"attendance_logs":1,"payroll_runs":0,"payroll_snapshots":1,
      "support_inquiries":1,"recipes":1,"operation_manuals":1,"supply_requests":1}'::jsonb
  );

  FOREACH v_persona IN ARRAY v_personas LOOP
    PERFORM set_config('request.jwt.claim.sub', v_auth ->> v_persona, true);
    SET LOCAL ROLE authenticated;

    FOREACH v_table IN ARRAY v_tables LOOP
      EXECUTE format('SELECT count(*)::integer FROM public.%I', v_table) INTO v_n;
      v_want := (v_expected -> v_persona ->> v_table)::integer;
      v_cells := v_cells + 1;
      IF v_n IS DISTINCT FROM v_want THEN
        v_mismatch := array_append(
          v_mismatch,
          format('%s/%s: expected %s, got %s', v_persona, v_table, COALESCE(v_want::text, 'NULL'), v_n)
        );
      END IF;
    END LOOP;

    RESET ROLE;
  END LOOP;

  ASSERT v_cells = 140, format('A0 failed: expected 140 matrix cells, checked %s', v_cells);
  ASSERT cardinality(v_mismatch) = 0,
    format('A1 failed: RLS SELECT matrix mismatch (%s): %s',
      cardinality(v_mismatch), array_to_string(v_mismatch, '; '));

  -- 퇴사자·프로필 없는 계정은 헬퍼 함수부터 NULL 이다.
  PERFORM set_config('request.jwt.claim.sub', v_x_auth::text, true);
  SET LOCAL ROLE authenticated;
  ASSERT public.current_profile_id() IS NULL
     AND public.current_store_id() IS NULL
     AND public.current_user_role() IS NULL,
    'A2 failed: RLS helpers must return NULL for a resigned profile';
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_stranger_auth::text, true);
  SET LOCAL ROLE authenticated;
  ASSERT public.current_profile_id() IS NULL
     AND public.current_store_id() IS NULL
     AND public.current_user_role() IS NULL,
    'A3 failed: RLS helpers must return NULL for an account without a profile';
  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- B. 급여·연락처·계좌는 본인과 사장 외에 보이지 않는다(행 단위로 직접 확인)
  -- --------------------------------------------------------------------------
  FOR v_i IN 1..3 LOOP
    IF v_i = 1 THEN
      v_persona := 'MANAGER'; v_self := v_ma; v_self_auth := v_ma_auth;
    ELSIF v_i = 2 THEN
      v_persona := 'CREW_OPEN_TODAY'; v_self := v_c1; v_self_auth := v_c1_auth;
    ELSE
      v_persona := 'CREW_PLAIN'; v_self := v_c4; v_self_auth := v_c4_auth;
    END IF;

    PERFORM set_config('request.jwt.claim.sub', v_self_auth::text, true);
    SET LOCAL ROLE authenticated;

    -- 연락처·계좌: 본인 행 1건만, 값도 본인 것
    SELECT count(*) INTO v_n FROM public.employee_pay_profiles WHERE profile_id <> v_self;
    ASSERT v_n = 0, format('B1 failed (%s): sees %s other pay profiles', v_persona, v_n);

    SELECT count(*) INTO v_n
    FROM public.employee_pay_profiles
    WHERE phone IS NOT NULL OR bank_account IS NOT NULL;
    ASSERT v_n = 1, format('B2 failed (%s): expected only own contact row, got %s', v_persona, v_n);

    -- 다른 직원 행을 키로 직접 찍어도 0건
    SELECT count(*) INTO v_n FROM public.employee_pay_profiles WHERE profile_id = v_c2;
    ASSERT v_n = 0, format('B3 failed (%s): fetched another crew pay profile by key', v_persona);

    SELECT count(*) INTO v_n FROM public.employee_pay_profiles WHERE profile_id = v_x;
    ASSERT v_n = 0, format('B4 failed (%s): fetched a resigned crew pay profile by key', v_persona);

    -- 급여 조건(시급·월급): 본인 행만
    SELECT count(*) INTO v_n FROM public.employee_pay_terms WHERE profile_id <> v_self;
    ASSERT v_n = 0, format('B5 failed (%s): sees %s other pay terms', v_persona, v_n);

    SELECT count(*) INTO v_n FROM public.employee_pay_terms WHERE profile_id = v_c2;
    ASSERT v_n = 0, format('B6 failed (%s): fetched another crew pay term by key', v_persona);

    -- 급여 명세: 본인 행만, 급여 확정 기록은 0
    SELECT count(*) INTO v_n FROM public.payroll_snapshots WHERE profile_id <> v_self;
    ASSERT v_n = 0, format('B7 failed (%s): sees %s other payroll snapshots', v_persona, v_n);

    SELECT count(*) INTO v_n FROM public.payroll_runs;
    ASSERT v_n = 0, format('B8 failed (%s): sees %s payroll runs', v_persona, v_n);

    RESET ROLE;
  END LOOP;

  -- 매니저도 다른 직원의 금액은 볼 수 없다(매니저 본인 행은 월급제 1건).
  PERFORM set_config('request.jwt.claim.sub', v_ma_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.employee_pay_terms WHERE hourly_wage IS NOT NULL;
  ASSERT v_n = 0, format('B9 failed: MANAGER sees %s hourly wage rows', v_n);
  SELECT count(*) INTO v_n FROM public.payroll_snapshots WHERE profile_id = v_c1;
  ASSERT v_n = 0, 'B10 failed: MANAGER fetched a crew payroll snapshot by key';
  RESET ROLE;

  -- 사장은 소속 매장의 연락처·계좌·금액을 모두 본다(다른 매장 것은 못 본다).
  PERFORM set_config('request.jwt.claim.sub', v_oa_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n
  FROM public.employee_pay_profiles
  WHERE phone IS NOT NULL AND bank_account IS NOT NULL;
  ASSERT v_n = 6, format('B11 failed: OWNER expected 6 contact rows, got %s', v_n);
  SELECT count(*) INTO v_n FROM public.employee_pay_terms WHERE hourly_wage IS NOT NULL;
  ASSERT v_n = 6, format('B12 failed: OWNER expected 6 hourly wage rows, got %s', v_n);
  SELECT count(*) INTO v_n FROM public.employee_pay_profiles WHERE store_id = v_store_b;
  ASSERT v_n = 0, 'B13 failed: OWNER sees another store''s pay profiles';
  SELECT count(*) INTO v_n FROM public.payroll_snapshots WHERE store_id = v_store_b;
  ASSERT v_n = 0, 'B14 failed: OWNER sees another store''s payroll snapshots';
  SELECT count(*) INTO v_n FROM public.employee_pay_terms WHERE profile_id = v_cb;
  ASSERT v_n = 0, 'B15 failed: OWNER fetched another store''s pay term by key';
  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- C. daily_operations: 크루에게 보이는 행이 정확히 어느 영업일인지
  --    정책은 "오픈 담당으로 배정된 영업일"마다 그 영업일의 영업 중(OPENED) 행과
  --    그 영업일 직전의 마감(CLOSED) 행을 열어 준다. 미근무 처리된 배정은 제외한다.
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_c1_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(business_date ORDER BY business_date) INTO v_dates FROM public.daily_operations;
  ASSERT v_dates = ARRAY[v_d1, v_today],
    format('C1 failed: open-duty crew must see yesterday (CLOSED) and today (OPENED), got %s', v_dates);
  SELECT count(*) INTO v_n FROM public.daily_operations WHERE business_date = v_d1 AND closing_handover_memo = 'A 어제 전달사항';
  ASSERT v_n = 1, 'C2 failed: open-duty crew must read the previous closing handover memo';
  SELECT count(*) INTO v_n FROM public.daily_operations WHERE store_id = v_store_b;
  ASSERT v_n = 0, 'C3 failed: open-duty crew sees another store''s operations';
  RESET ROLE;

  -- 현재 동작 고정: 지난 영업일의 오픈 담당 배정도 "그 영업일의 직전 마감 행"을 계속 열어 준다.
  -- (배정 당일에 읽었던 전달사항이다. 금액·연락처는 없다. 정책을 "오늘 배정"으로 좁히면 이 단언을 함께 바꾼다.)
  PERFORM set_config('request.jwt.claim.sub', v_c2_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(business_date ORDER BY business_date) INTO v_dates FROM public.daily_operations;
  ASSERT v_dates = ARRAY[v_d2],
    format('C4 failed: crew with open duty yesterday must see only the day before (CLOSED), got %s', v_dates);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_c3_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.daily_operations;
  ASSERT v_n = 0, format('C5 failed: absent open-duty crew must see 0 operations, got %s', v_n);
  RESET ROLE;

  -- 오늘 영업일이 마감되면 오늘 오픈 담당에게는 직전 마감 행만 남는다(CLOSED 가 된 오늘 행은 안 보인다).
  UPDATE public.attendance_logs
  SET clock_out_at = now()
  WHERE store_id = v_store_a AND business_date = v_today;
  UPDATE public.daily_operations
  SET status = 'CLOSED', attendance_confirmed_at = now(), no_handover_issue = true, closed_by = v_oa, closed_at = now()
  WHERE id = v_op_a_today;

  PERFORM set_config('request.jwt.claim.sub', v_c1_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(business_date ORDER BY business_date) INTO v_dates FROM public.daily_operations;
  ASSERT v_dates = ARRAY[v_d1],
    format('C6 failed: after closing, open-duty crew must see only the previous CLOSED row, got %s', v_dates);
  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- D. 퇴사 처리 즉시 차단, 시도 제한 테이블, profiles 민감 컬럼
  -- --------------------------------------------------------------------------
  -- 재직 중에 보이던 행이 비활성화하는 순간 전 테이블에서 0 이 된다.
  UPDATE public.profiles SET is_active = false WHERE id = v_c4;

  PERFORM set_config('request.jwt.claim.sub', v_c4_auth::text, true);
  SET LOCAL ROLE authenticated;
  v_mismatch := ARRAY[]::text[];
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('SELECT count(*)::integer FROM public.%I', v_table) INTO v_n;
    IF v_n <> 0 THEN
      v_mismatch := array_append(v_mismatch, format('%s=%s', v_table, v_n));
    END IF;
  END LOOP;
  RESET ROLE;
  ASSERT cardinality(v_mismatch) = 0,
    format('D1 failed: a just-deactivated profile still sees rows: %s', array_to_string(v_mismatch, ', '));

  -- 시도 제한 테이블은 사장 세션으로도 읽을 수 없다(권한 자체가 없다).
  PERFORM set_config('request.jwt.claim.sub', v_oa_auth::text, true);
  SET LOCAL ROLE authenticated;
  v_err := NULL;
  BEGIN
    PERFORM 1 FROM public.invite_code_attempts;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  RESET ROLE;
  ASSERT v_err = '42501',
    format('D2 failed: expected 42501 reading invite_code_attempts as OWNER, got %s', COALESCE(v_err, 'NONE'));

  -- profiles 는 재직자 전원에게 보이므로 민감 컬럼이 없어야 한다.
  SELECT count(*) INTO v_n
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'profiles'
    AND column_name NOT IN (
      'id', 'store_id', 'auth_user_id', 'name', 'role', 'is_active', 'created_at', 'updated_at'
    );
  ASSERT v_n = 0,
    format('D3 failed: profiles has %s unexpected column(s); it is readable by every store member', v_n);

  -- 도메인 테이블 전부 RLS 가 켜져 있다.
  SELECT count(*) INTO v_n
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND c.relrowsecurity = false;
  ASSERT v_n = 0, format('D4 failed: %s public table(s) have RLS disabled', v_n);

  RAISE NOTICE 'ALL M1 RLS SELECT MATRIX TESTS PASSED! (% matrix cells)', v_cells;
END;
$$;

ROLLBACK;
