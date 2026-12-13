-- ============================================================================
-- Bulkuk (벌컥) M1 미근무(VOID) 확인 근태의 실제 근무 복구 회귀 테스트 (PostgreSQL 17)
-- 대상 마이그레이션: 20261217000100_m1_void_attendance_recovery.sql (GitHub Issue #64, ADR-0021)
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. 권한      크루·퇴사한 매니저·다른 매장 사장은 복구할 수 없고 행은 그대로다
--   B. 입력      사유·시각·시급제 휴게가 없거나 휴게가 범위를 벗어나면 거부하고 행은 그대로다
--   C. 복구      매니저가 WORKED 로 복구하면 감사 필드가 새로 남고, 반환값이 이전 확인(VOID)을
--                알려 주며, 같은 영업일의 미근무 표시가 풀린다
--   D. 처음 확인 아직 확인하지 않은 행의 반환값에는 이전 확인이 없다
--   E. 확정 잠금 급여를 확정한 달의 VOID 행은 복구할 수 없다
--   F. 급여      복구한 행은 그 달 급여에 들어간다
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa6401';
  v_other_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa6402';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6401';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6402';
  v_crew_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6403';
  v_retired_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6404';
  v_other_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6405';
  v_owner_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee6401';
  v_mgr_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee6402';
  v_crew_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee6403';
  v_retired_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee6404';
  v_other_owner_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee6405';
  v_hourly_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee6406';
  v_first_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee6407';
  v_started date := public.kst_business_date(now()) - 400;
  v_month date := (date_trunc('month', public.kst_business_date(now())) - interval '1 month')::date;
  v_locked_month date := (date_trunc('month', public.kst_business_date(now())) - interval '2 months')::date;
  v_ym char(7);
  v_locked_ym char(7);
  v_day date;
  v_locked_day date;
  v_in timestamptz;
  v_out timestamptz;
  v_before public.attendance_logs%ROWTYPE;
  v_att public.attendance_logs%ROWTYPE;
  v_res jsonb;
  v_err text;
  v_minutes integer;
  v_base_pay integer;
  v_absent boolean;
  v_case record;
BEGIN
  v_ym := to_char(v_month, 'YYYY-MM');
  v_locked_ym := to_char(v_locked_month, 'YYYY-MM');
  v_day := v_month + 4;
  v_locked_day := v_locked_month + 4;
  v_in := (v_day::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul';
  v_out := (v_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul';

  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i64-void-owner@test.local'),
    (v_mgr_auth, 'i64-void-manager@test.local'),
    (v_crew_auth, 'i64-void-crew@test.local'),
    (v_retired_auth, 'i64-void-retired@test.local'),
    (v_other_owner_auth, 'i64-void-other-owner@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store_id, '벌컥 미근무복구테스트점', 37.5085, 127.1095, 40),
    (v_other_store_id, '벌컥 미근무복구타매장', 37.5085, 127.1095, 40);
  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner_id, v_store_id, v_owner_auth, '복구사장', 'OWNER', true),
    (v_mgr_id, v_store_id, v_mgr_auth, '복구매니저', 'MANAGER', true),
    (v_crew_id, v_store_id, v_crew_auth, '복구크루', 'CREW', true),
    (v_retired_id, v_store_id, v_retired_auth, '퇴사매니저', 'MANAGER', false),
    (v_other_owner_id, v_other_store_id, v_other_owner_auth, '타매장사장', 'OWNER', true),
    (v_hourly_id, v_store_id, NULL, '시급크루', 'CREW', true),
    (v_first_id, v_store_id, NULL, '처음크루', 'CREW', true);
  INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on) VALUES
    (v_mgr_id, v_store_id, v_started),
    (v_crew_id, v_store_id, v_started),
    (v_hourly_id, v_store_id, v_started),
    (v_first_id, v_store_id, v_started);
  INSERT INTO public.employee_pay_terms
    (profile_id, store_id, effective_from, pay_type, hourly_wage, rounding_unit, default_break_minutes)
  VALUES
    (v_mgr_id, v_store_id, v_started, 'HOURLY', 10000, 10, 0),
    (v_crew_id, v_store_id, v_started, 'HOURLY', 10000, 10, 0),
    (v_hourly_id, v_store_id, v_started, 'HOURLY', 10000, 10, 0),
    (v_first_id, v_store_id, v_started, 'HOURLY', 10000, 10, 0);

  -- 확정할 달(두 달 전)의 오픈 없는 날 기록을 미근무로 확인해 둔다. 휴게는 아직 기록이 없다.
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at, clock_out_at)
  VALUES (
    v_store_id, v_locked_day, v_hourly_id,
    (v_locked_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_locked_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul'
  );
  PERFORM public.adjust_attendance(
    v_owner_auth, v_hourly_id, v_locked_day, NULL, NULL, NULL, '매장 휴무 · 미근무 오작동', 'VOID', false
  );

  -- 지난달의 오픈 없는 날: 퇴근 체크가 없는 출근 기록(17:00)과 미근무 표시가 된 근무 일정.
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at)
  VALUES (
    v_store_id, v_day, v_hourly_id,
    (v_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul'
  );
  INSERT INTO public.shifts
    (store_id, business_date, profile_id, scheduled_start_at, scheduled_end_at, is_absent, absent_note)
  VALUES (
    v_store_id, v_day, v_hourly_id,
    (v_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    true, '개인 사정 결근'
  );
  v_res := public.adjust_attendance(
    v_owner_auth, v_hourly_id, v_day, NULL, NULL, NULL, '출근 취소 · 실제 미근무', 'VOID', false
  );
  ASSERT (v_res ->> 'no_open_resolution') = 'VOID',
    format('fixture failed: the no-open row must be resolved as VOID, got %s', v_res::text);
  SELECT * INTO v_before FROM public.attendance_logs
  WHERE store_id = v_store_id AND business_date = v_day AND profile_id = v_hourly_id;
  ASSERT v_before.adjusted_by = v_owner_id AND v_before.adjustment_reason = '출근 취소 · 실제 미근무',
    'fixture failed: the VOID confirmation must record the owner and the reason';

  -- A. 권한: 크루, 퇴사한 매니저, 다른 매장 사장은 복구하지 못한다.
  FOR v_case IN
    SELECT * FROM (VALUES
      ('A1 crew', v_crew_auth, 'FORBIDDEN_ROLE'),
      ('A2 retired manager', v_retired_auth, 'INACTIVE_PROFILE'),
      ('A3 other store owner', v_other_owner_auth, 'TARGET_PROFILE_NOT_FOUND'),
      ('A4 no session', NULL::uuid, 'INACTIVE_PROFILE')
    ) AS t(label, actor, expected)
  LOOP
    v_err := NULL;
    BEGIN
      PERFORM public.adjust_attendance(
        v_case.actor, v_hourly_id, v_day, v_in, v_out, 30, '실제 근무 확인', 'WORKED', false
      );
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
    END;
    ASSERT v_err = v_case.expected,
      format('%s failed: expected %s, got %s', v_case.label, v_case.expected, COALESCE(v_err, 'NO_ERROR'));
  END LOOP;

  -- B. 입력: 사유, 시각, 시급제 휴게, 휴게 범위.
  FOR v_case IN
    SELECT * FROM (VALUES
      ('B1 blank reason', v_in, v_out, 30, '   ', 'ADJUSTMENT_REASON_REQUIRED'),
      ('B2 no clock-out', v_in, NULL::timestamptz, 30, '실제 근무 확인', 'INVALID_CLOCK_ORDER'),
      ('B3 clock-out before clock-in', v_out, v_in, 30, '실제 근무 확인', 'INVALID_CLOCK_ORDER'),
      ('B4 hourly without break', v_in, v_out, NULL::integer, '실제 근무 확인', 'BREAK_MINUTES_REQUIRED'),
      ('B5 negative break', v_in, v_out, -5, '실제 근무 확인', 'INVALID_BREAK_MINUTES'),
      ('B6 break longer than the work', v_in, v_out, 301, '실제 근무 확인', 'INVALID_BREAK_MINUTES')
    ) AS t(label, clock_in, clock_out, break_minutes, reason, expected)
  LOOP
    v_err := NULL;
    BEGIN
      PERFORM public.adjust_attendance(
        v_mgr_auth, v_hourly_id, v_day,
        v_case.clock_in, v_case.clock_out, v_case.break_minutes, v_case.reason, 'WORKED', false
      );
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
    END;
    ASSERT v_err = v_case.expected,
      format('%s failed: expected %s, got %s', v_case.label, v_case.expected, COALESCE(v_err, 'NO_ERROR'));
  END LOOP;

  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_before.id;
  ASSERT v_att.no_open_resolution = 'VOID'
     AND v_att.clock_in_at = v_before.clock_in_at
     AND v_att.clock_out_at IS NULL
     AND v_att.break_minutes IS NULL
     AND v_att.adjusted_by = v_owner_id
     AND v_att.adjusted_at = v_before.adjusted_at
     AND v_att.adjustment_reason = v_before.adjustment_reason,
    'A/B failed: a rejected recovery must leave the VOID row unchanged';
  SELECT is_absent INTO v_absent FROM public.shifts
  WHERE store_id = v_store_id AND business_date = v_day AND profile_id = v_hourly_id;
  ASSERT v_absent = true, 'A/B failed: a rejected recovery must keep the absent mark';

  -- C. 매니저가 실제 근무로 복구한다(18:00 ~ 23:00, 휴게 30분).
  v_res := public.adjust_attendance(
    v_mgr_auth, v_hourly_id, v_day, v_in, v_out, 30, '  실제 근무 확인 · 현장 확인  ', 'WORKED', false
  );
  ASSERT (v_res ->> 'no_open_resolution') = 'WORKED'
     AND (v_res ->> 'status') = 'ADJUSTED'
     AND (v_res ->> 'target_name') = '시급크루'
     AND (v_res ->> 'clock_in_at')::timestamptz = v_in
     AND (v_res ->> 'clock_out_at')::timestamptz = v_out,
    format('C1 failed: recovery must return the WORKED confirmation, got %s', v_res::text);
  ASSERT (v_res ->> 'previous_resolution') = 'VOID',
    format('C2 failed: recovery must report the previous VOID confirmation, got %s', v_res::text);

  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_before.id;
  ASSERT v_att.no_open_resolution = 'WORKED'
     AND v_att.status = 'ADJUSTED'
     AND v_att.operation_id IS NULL
     AND v_att.clock_in_at = v_in
     AND v_att.clock_out_at = v_out
     AND v_att.break_minutes = 30,
    'C3 failed: the recovered row must store the confirmed times and break without an operation link';
  ASSERT v_att.adjusted_by = v_mgr_id
     AND v_att.adjusted_at = now()
     AND v_att.adjustment_reason = '실제 근무 확인 · 현장 확인',
    'C4 failed: recovery must record who recovered it, the server time and the trimmed reason';
  SELECT is_absent INTO v_absent FROM public.shifts
  WHERE store_id = v_store_id AND business_date = v_day AND profile_id = v_hourly_id;
  ASSERT v_absent = false, 'C5 failed: recovery must clear the absent mark of the same business date';

  -- 복구한 행은 다시 미근무로 돌릴 수도 있고(같은 확인 경로), 그때도 이전 확인을 알려 준다.
  v_res := public.adjust_attendance(
    v_owner_auth, v_hourly_id, v_day, NULL, NULL, NULL, '다시 확인: 미근무', 'VOID', false
  );
  ASSERT (v_res ->> 'no_open_resolution') = 'VOID' AND (v_res ->> 'previous_resolution') = 'WORKED',
    format('C6 failed: re-confirming as VOID must report the previous WORKED, got %s', v_res::text);
  v_res := public.adjust_attendance(
    v_mgr_auth, v_hourly_id, v_day, v_in, v_out, 30, '실제 근무 확인 · 현장 확인', 'WORKED', false
  );
  ASSERT (v_res ->> 'previous_resolution') = 'VOID',
    format('C7 failed: the second recovery must report VOID again, got %s', v_res::text);

  -- D. 아직 확인하지 않은 행은 이전 확인이 없다.
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at, clock_out_at)
  VALUES (v_store_id, v_day, v_first_id, v_in, v_out);
  v_res := public.adjust_attendance(
    v_owner_auth, v_first_id, v_day, NULL, NULL, 0, '실제 근무 확인', 'WORKED', false
  );
  ASSERT (v_res ->> 'no_open_resolution') = 'WORKED'
     AND v_res ? 'previous_resolution'
     AND (v_res ->> 'previous_resolution') IS NULL,
    format('D1 failed: a first confirmation must report no previous resolution, got %s', v_res::text);

  -- E. 두 달 전을 확정하면 그 달의 VOID 행은 복구할 수 없다.
  v_res := public.confirm_payroll(v_owner_auth, v_locked_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = true,
    format('E0 failed: the month with only a VOID row must confirm, got %s', v_res::text);
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_hourly_id, v_locked_day,
      (v_locked_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_locked_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
      0, '실제 근무 확인', 'WORKED', false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_LOCKED:' || v_locked_ym,
    format('E1 failed: recovery in a confirmed month must be locked, got %s', COALESCE(v_err, 'NO_ERROR'));
  SELECT * INTO v_att FROM public.attendance_logs
  WHERE store_id = v_store_id AND business_date = v_locked_day AND profile_id = v_hourly_id;
  ASSERT v_att.no_open_resolution = 'VOID' AND v_att.adjusted_by = v_owner_id,
    'E2 failed: a locked recovery must leave the VOID row unchanged';
  SELECT total_work_minutes INTO v_minutes
  FROM public.payroll_snapshots
  WHERE store_id = v_store_id AND profile_id = v_hourly_id AND year_month = v_locked_ym;
  ASSERT v_minutes = 0,
    format('E3 failed: a VOID row must stay out of the confirmed month, got %s min', v_minutes);

  -- F. 지난달을 확정하면 복구한 행이 근무 300분, 휴게 30분을 뺀 45,000원으로 들어간다.
  v_res := public.confirm_payroll(v_owner_auth, v_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = true,
    format('F0 failed: the month must confirm after the recovery, got %s', v_res::text);
  SELECT total_work_minutes, base_pay INTO v_minutes, v_base_pay
  FROM public.payroll_snapshots
  WHERE store_id = v_store_id AND profile_id = v_hourly_id AND year_month = v_ym;
  ASSERT v_minutes = 300 AND v_base_pay = 45000,
    format('F1 failed: the recovered row must count in payroll (300 min, 45000), got %s min, %s',
      v_minutes, v_base_pay);

  RAISE NOTICE 'ALL VOID ATTENDANCE RECOVERY TESTS PASSED!';
END;
$$;

ROLLBACK;
