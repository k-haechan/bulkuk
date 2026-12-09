-- ============================================================================
-- Bulkuk (벌컥) M1 전체 리뷰 후속 회귀 테스트 (PostgreSQL 17)
-- 대상 마이그레이션: 20261210000100_m1_review_followup_integrity.sql (GitHub Issue #55)
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. confirm_payroll           사장의 미퇴근 근태도 미해결 항목으로 확정을 보류한다
--   B. update_staff_pay_profile  중도 입사자의 첫 조건(입사일 조건)을 같은 적용일로 정정할 수 있다
--   C. update_shift              담당자를 바꿀 때 대기 중 요청·출근 기록이 있으면 거부한다
--
-- 날짜는 전부 kst_business_date(now()) 기준 상대값으로 만든다(CI 는 아무 시각에나 돈다).
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa55';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb5501';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb5502';
  v_crew1_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb5503';
  v_crew2_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb5504';
  v_crew3_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb5505';
  v_owner_id uuid;
  v_mgr_id uuid;
  v_crew1_id uuid;
  v_crew2_id uuid;
  v_crew3_id uuid;
  v_today date := public.kst_business_date(now());
  v_started date := public.kst_business_date(now()) - 400;
  v_month date;
  v_ym char(7);
  v_d date;
  v_op_id uuid;
  v_res jsonb;
  v_err text;
  v_start date;
  v_hire_hourly uuid;
  v_hire_monthly uuid;
  v_term public.employee_pay_terms%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
  v_shift_id uuid;
  v_shift2_id uuid;
  v_f date;
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i55-owner@test.local'),
    (v_mgr_auth, 'i55-mgr@test.local'),
    (v_crew1_auth, 'i55-crew1@test.local'),
    (v_crew2_auth, 'i55-crew2@test.local'),
    (v_crew3_auth, 'i55-crew3@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 리뷰후속테스트점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '후속사장', 'OWNER', true)
  RETURNING id INTO v_owner_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '후속매니저', 'MANAGER', 'MONTHLY', NULL, 2800000, v_started
  );
  v_mgr_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_mgr_auth WHERE id = v_mgr_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '후속크루1', 'CREW', 'HOURLY', 12000, NULL, v_started
  );
  v_crew1_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew1_auth WHERE id = v_crew1_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '후속크루2', 'CREW', 'HOURLY', 12000, NULL, v_started
  );
  v_crew2_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew2_auth WHERE id = v_crew2_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '후속크루3', 'CREW', 'HOURLY', 12000, NULL, v_started
  );
  v_crew3_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew3_auth WHERE id = v_crew3_id;

  -- ==========================================================================
  -- A. confirm_payroll: 사장 미퇴근 근태
  -- ==========================================================================
  -- 두 달 전 10일: 마감된 영업일에 사장이 출근만 하고 퇴근 체크를 빠뜨렸다.
  -- (마감은 사장 미퇴근을 검사하지 않고, 마감 동시 퇴근은 매니저만 한다.)
  v_month := (date_trunc('month', v_today) - interval '2 months')::date;
  v_ym := to_char(v_month, 'YYYY-MM');
  v_d := v_month + 9;

  INSERT INTO public.daily_operations (
    store_id, business_date, status, opened_by, opened_at,
    prev_handover_confirmed_at, attendance_confirmed_at, no_handover_issue,
    closed_by, closed_at
  )
  VALUES (
    v_store_id, v_d, 'CLOSED', v_mgr_id,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    true, v_mgr_id,
    (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul'
  )
  RETURNING id INTO v_op_id;

  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at)
  VALUES (
    v_store_id, v_d, v_op_id, v_owner_id,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul'
  );

  -- A1. 사장 미퇴근이 남아 있으면 확정하지 않고 미해결 항목으로 돌려준다.
  v_res := public.confirm_payroll(v_owner_auth, v_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = false,
    format('A1 failed: confirm must be held while the owner has an unclosed attendance, got %s', v_res);
  ASSERT v_res ->> 'code' = 'PAYROLL_UNRESOLVED',
    format('A1 failed: expected PAYROLL_UNRESOLVED, got %s', v_res ->> 'code');
  ASSERT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_res -> 'unresolved') AS u
    WHERE u ->> 'profile_id' = v_owner_id::text
      AND u ->> 'reason' = 'UNCLOSED_ATTENDANCE'
      AND (u ->> 'business_date')::date = v_d
  ), format('A1 failed: owner unclosed row must be listed as UNCLOSED_ATTENDANCE, got %s', v_res -> 'unresolved');
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.payroll_runs WHERE store_id = v_store_id AND year_month = v_ym
  ), 'A1 failed: no payroll run may be written while unresolved items exist';

  -- A2. 사장이 본인 근태를 보정해 퇴근을 채우면 확정된다.
  PERFORM public.adjust_attendance(
    v_owner_auth, v_owner_id, v_d,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '22 hours') AT TIME ZONE 'Asia/Seoul',
    0, '퇴근 체크 누락 보정', NULL, false
  );
  v_res := public.confirm_payroll(v_owner_auth, v_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = true,
    format('A2 failed: confirm must succeed once the owner row is closed, got %s', v_res);

  -- A3. 사장의 퇴근까지 끝난 근태는 미해결이 아니다(급여 대상이 아니므로 다른 검사도 받지 않는다).
  v_month := (date_trunc('month', v_today) - interval '3 months')::date;
  v_ym := to_char(v_month, 'YYYY-MM');
  v_d := v_month + 4;
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at, clock_out_at)
  VALUES (
    v_store_id, v_d, v_owner_id,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '22 hours') AT TIME ZONE 'Asia/Seoul'
  );
  v_res := public.confirm_payroll(v_owner_auth, v_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = true,
    format('A3 failed: a closed owner row without an operation must not hold the confirm, got %s', v_res);

  RAISE NOTICE 'A. confirm_payroll owner unclosed attendance tests passed';

  -- ==========================================================================
  -- B. update_staff_pay_profile: 중도 입사자의 첫 조건 정정
  -- ==========================================================================
  -- 다음 달 15일 입사(아직 확정되지 않은 달의 월 중간).
  v_start := (date_trunc('month', v_today) + interval '1 month')::date + 14;

  v_res := public.create_staff_profile(
    v_owner_auth, '중도입사시급', 'CREW', 'HOURLY', 10000, NULL, v_start
  );
  v_hire_hourly := (v_res ->> 'profile_id')::uuid;

  -- B1. 시급제 첫 조건을 같은 적용일로 정정한다.
  PERFORM public.update_staff_pay_profile(
    p_actor_auth_user_id => v_owner_auth, p_target_profile_id => v_hire_hourly,
    p_effective_from => v_start, p_pay_type => 'HOURLY', p_hourly_wage => 12000
  );
  SELECT * INTO v_term FROM public.employee_pay_terms
  WHERE profile_id = v_hire_hourly AND effective_from = v_start;
  ASSERT v_term.hourly_wage = 12000,
    format('B1 failed: first hourly term must be corrected to 12000, got %s', v_term.hourly_wage);
  ASSERT (SELECT COUNT(*) FROM public.employee_pay_terms WHERE profile_id = v_hire_hourly) = 1,
    'B1 failed: correcting the first term must overwrite it, not add a row';

  -- B2. 첫 조건은 급여 형태도 정정할 수 있다(입사 조건을 잘못 고른 경우).
  PERFORM public.update_staff_pay_profile(
    p_actor_auth_user_id => v_owner_auth, p_target_profile_id => v_hire_hourly,
    p_effective_from => v_start, p_pay_type => 'MONTHLY', p_monthly_salary => 2300000
  );
  SELECT * INTO v_term FROM public.employee_pay_terms
  WHERE profile_id = v_hire_hourly AND effective_from = v_start;
  ASSERT v_term.pay_type = 'MONTHLY' AND v_term.monthly_salary = 2300000 AND v_term.hourly_wage IS NULL,
    format('B2 failed: first term pay type must be correctable, got %s/%s/%s',
      v_term.pay_type, v_term.monthly_salary, v_term.hourly_wage);

  -- B3. 월급제 입사자의 첫 조건 월급을 같은 적용일로 정정한다.
  v_res := public.create_staff_profile(
    v_owner_auth, '중도입사월급', 'MANAGER', 'MONTHLY', NULL, 2500000, v_start
  );
  v_hire_monthly := (v_res ->> 'profile_id')::uuid;
  PERFORM public.update_staff_pay_profile(
    p_actor_auth_user_id => v_owner_auth, p_target_profile_id => v_hire_monthly,
    p_effective_from => v_start, p_pay_type => 'MONTHLY', p_monthly_salary => 2800000
  );
  SELECT * INTO v_term FROM public.employee_pay_terms
  WHERE profile_id = v_hire_monthly AND effective_from = v_start;
  ASSERT v_term.monthly_salary = 2800000,
    format('B3 failed: first monthly term must be corrected to 2800000, got %s', v_term.monthly_salary);

  -- B4. 첫 조건보다 앞선 월 중간 날짜에 새 조건을 끼워 넣는 것은 계속 막는다.
  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      p_actor_auth_user_id => v_owner_auth, p_target_profile_id => v_hire_monthly,
      p_effective_from => v_start - 3, p_pay_type => 'MONTHLY', p_monthly_salary => 2900000
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM',
    format('B4 failed: expected MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- B5. 첫 조건 뒤의 월중 변경 규칙은 그대로다(월급제 월중 변경 거부).
  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      p_actor_auth_user_id => v_owner_auth, p_target_profile_id => v_hire_monthly,
      p_effective_from => v_start + 3, p_pay_type => 'MONTHLY', p_monthly_salary => 2900000
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'MID_MONTH_CHANGE_ONLY_HOURLY_WAGE_ALLOWED',
    format('B5 failed: expected MID_MONTH_CHANGE_ONLY_HOURLY_WAGE_ALLOWED, got %s', COALESCE(v_err, 'NO_ERROR'));

  RAISE NOTICE 'B. update_staff_pay_profile first-term correction tests passed';

  -- ==========================================================================
  -- C. update_shift: 담당자 변경 보호
  -- ==========================================================================
  v_f := v_today + 3;
  v_res := public.create_shift(
    v_owner_auth, v_crew1_id, v_f,
    (v_f::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_f::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    false
  );
  v_shift_id := (v_res ->> 'shift_id')::uuid;

  -- 크루1이 크루2에게 대타를 요청한다.
  PERFORM set_config('request.jwt.claim.sub', v_crew1_auth::text, true);
  PERFORM public.request_shift_change(v_shift_id, v_crew2_id, NULL, NULL, '크루1 개인 사정');
  PERFORM set_config('request.jwt.claim.sub', '', true);

  -- C1. 대기 중 요청이 있으면 담당자를 바꿀 수 없다.
  v_err := NULL;
  BEGIN
    PERFORM public.update_shift(
      v_owner_auth, v_shift_id, v_crew3_id,
      (v_f::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_f::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
      false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SHIFT_REQUEST_PENDING',
    format('C1 failed: expected SHIFT_REQUEST_PENDING, got %s', COALESCE(v_err, 'NO_ERROR'));
  SELECT * INTO v_shift FROM public.shifts WHERE id = v_shift_id;
  ASSERT v_shift.profile_id = v_crew1_id AND v_shift.request_status = 'PENDING',
    'C1 failed: the shift and its pending request must stay unchanged';

  -- C2. 담당자를 그대로 두면 대기 중 요청이 있어도 시간은 고칠 수 있다(기존 동작 유지).
  PERFORM public.update_shift(
    v_owner_auth, v_shift_id, v_crew1_id,
    (v_f::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
    (v_f::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    false
  );

  -- C3. 요청을 반려한 뒤에는 담당자를 바꿀 수 있다.
  PERFORM public.review_shift(v_mgr_auth, v_shift_id, 'REJECTED');
  PERFORM public.update_shift(
    v_owner_auth, v_shift_id, v_crew3_id,
    (v_f::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
    (v_f::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    false
  );
  SELECT * INTO v_shift FROM public.shifts WHERE id = v_shift_id;
  ASSERT v_shift.profile_id = v_crew3_id,
    'C3 failed: reassignment must succeed once the request is resolved';

  -- C4. 출근 기록이 있는 일정은 다른 직원에게 넘길 수 없다(delete_shift 와 같은 보호).
  v_res := public.create_shift(
    v_owner_auth, v_crew2_id, v_today,
    (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_today::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    false
  );
  v_shift2_id := (v_res ->> 'shift_id')::uuid;
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at)
  VALUES (
    v_store_id, v_today, v_crew2_id,
    (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul'
  );

  v_err := NULL;
  BEGIN
    PERFORM public.update_shift(
      v_owner_auth, v_shift2_id, v_crew3_id,
      (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_today::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
      false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SHIFT_HAS_ATTENDANCE',
    format('C4 failed: expected SHIFT_HAS_ATTENDANCE, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT (SELECT profile_id FROM public.shifts WHERE id = v_shift2_id) = v_crew2_id,
    'C4 failed: the attended shift must keep its assignee';

  -- C5. 출근한 담당자 그대로 시간만 고치는 것은 허용한다(기존 동작 유지).
  PERFORM public.update_shift(
    v_owner_auth, v_shift2_id, v_crew2_id,
    (v_today::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_today::timestamp + interval '24 hours') AT TIME ZONE 'Asia/Seoul',
    false
  );

  RAISE NOTICE 'C. update_shift reassignment guard tests passed';
  RAISE NOTICE 'ALL REVIEW FOLLOW-UP TESTS PASSED!';
END;
$$;

ROLLBACK;
