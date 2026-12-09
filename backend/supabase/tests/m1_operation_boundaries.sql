-- ============================================================================
-- Bulkuk (벌컥) M1 영업일 경계·마감 휴게 맵 테스트 (PostgreSQL 17)
-- GitHub Issue #33 테스트 공백: 06:00 KST 경계, close_store 휴게 맵
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. kst_business_date        05:59:59 / 06:00:00 경계(월·연 경계 포함)
--   B. PREV_OPERATION_UNCLOSED  전 영업일 미마감 상태에서의 오픈·출근·퇴근·마감,
--                               같은 영업일 재오픈 불가(OPERATION_ALREADY_OPEN / OPERATION_CLOSED)
--   C. 급여 확정 게이트         이번 달은 거부, 반환되는 확정 가능 시각 = 익월 1일 06:00 KST,
--                               지난달은 통과
--   D. close_store 휴게 맵      맵 값 우선, 맵에 없으면 기록된 값 → 직원 기본 휴게,
--                               매니저 동시 퇴근이 섞인 마감이 실패하면 전부 롤백
--
-- RPC 는 시각을 now() 로만 얻고 now() 는 트랜잭션 안에서 고정이다. 그래서 "지금"을 옮기는 대신
-- 데이터의 business_date 를 kst_business_date(now()) 기준 상대값으로 배치한다. 이 방식은 실행
-- 시각(06:00 직전·직후, 월말·월초)과 무관하게 같은 결과를 낸다.
-- 만들지 못한 것: now() 가 정확히 05:59:59 / 06:00:00 인 순간의 RPC 동작. now() 를 바꿀 수 없고,
-- 시각을 인자로 받게 만들면 "서버 시각만 쓴다"는 규칙이 깨지기 때문이다. 대신 그 판정에 쓰이는
-- kst_business_date() 의 경계(A)와 확정 가능 시각 계산(C)을 직접 단언한다.
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

-- 마감 실패 뒤 "아무것도 바뀌지 않았다"를 한 번에 비교하기 위한 상태 요약(이 트랜잭션에서만 쓴다).
CREATE FUNCTION pg_temp.close_state(p_store_id uuid)
RETURNS text
LANGUAGE sql
AS $$
  SELECT
    COALESCE((
      SELECT string_agg(
        format('%s|%s|%s|%s', op.business_date, op.status, COALESCE(op.closed_at::text, '-'),
          COALESCE(op.attendance_confirmed_at::text, '-')),
        ';' ORDER BY op.business_date)
      FROM public.daily_operations AS op
      WHERE op.store_id = p_store_id
    ), '')
    || ' # ' ||
    COALESCE((
      SELECT string_agg(
        format('%s|%s|%s|%s|%s', a.id, COALESCE(a.clock_in_at::text, '-'), COALESCE(a.clock_out_at::text, '-'),
          COALESCE(a.break_minutes::text, '-'), a.status),
        ';' ORDER BY a.id)
      FROM public.attendance_logs AS a
      WHERE a.store_id = p_store_id
    ), '');
$$;

-- ----------------------------------------------------------------------------
-- A. kst_business_date: 06:00 KST 경계
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_session_tz text := current_setting('TimeZone');
BEGIN
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-08 05:59:59+09') = DATE '2026-12-07',
    'A1 failed: 05:59:59 KST must belong to the previous business date';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-08 05:59:59.999999+09') = DATE '2026-12-07',
    'A2 failed: 05:59:59.999999 KST must belong to the previous business date';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-08 06:00:00+09') = DATE '2026-12-08',
    'A3 failed: 06:00:00 KST must start the new business date';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-08 00:30:00+09') = DATE '2026-12-07',
    'A4 failed: after-midnight time must stay on the business date that opened the evening before';

  -- 월 경계·연 경계: 1일 05:59:59 는 아직 지난달이다.
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-01 05:59:59+09') = DATE '2026-11-30',
    'A5 failed: the 1st 05:59:59 KST must still belong to the previous month';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-01 06:00:00+09') = DATE '2026-12-01',
    'A6 failed: the 1st 06:00:00 KST must start the new month';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2027-01-01 05:59:59+09') = DATE '2026-12-31',
    'A7 failed: Jan 1st 05:59:59 KST must still belong to the previous year';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2027-01-01 06:00:00+09') = DATE '2027-01-01',
    'A8 failed: Jan 1st 06:00:00 KST must start the new year';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2028-03-01 05:59:59+09') = DATE '2028-02-29',
    'A9 failed: leap-day boundary';

  -- 입력의 시간대 표기와 무관하게 같은 순간이면 같은 영업일이다(06:00 KST = 21:00 UTC 전날).
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-07 21:00:00+00') = DATE '2026-12-08',
    'A10 failed: 21:00 UTC equals 06:00 KST next day';
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-07 20:59:59+00') = DATE '2026-12-07',
    'A11 failed: 20:59:59 UTC equals 05:59:59 KST';

  -- 세션 시간대를 바꿔도 결과가 같다.
  PERFORM set_config('TimeZone', 'America/New_York', true);
  ASSERT public.kst_business_date(TIMESTAMPTZ '2026-12-08 05:59:59+09') = DATE '2026-12-07'
     AND public.kst_business_date(TIMESTAMPTZ '2026-12-08 06:00:00+09') = DATE '2026-12-08',
    'A12 failed: the boundary must not depend on the session time zone';
  PERFORM set_config('TimeZone', v_session_tz, true);

  RAISE NOTICE 'A. kst_business_date boundary tests passed';
END;
$$;

-- ----------------------------------------------------------------------------
-- B. PREV_OPERATION_UNCLOSED 와 같은 영업일 재오픈
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_store uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa37';
  v_store2 uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa38';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3701';
  v_c1_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3702';
  v_c2_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3703';
  v_c3_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3704';
  v_owner2_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3801';
  v_c21_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3802';
  v_owner uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3701';
  v_c1 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3702';
  v_c2 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3703';
  v_c3 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3704';
  v_owner2 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3801';
  v_c21 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3802';
  v_today date := public.kst_business_date(now());
  v_d1 date := public.kst_business_date(now()) - 1;
  v_d3 date := public.kst_business_date(now()) - 3;
  v_started date := public.kst_business_date(now()) - 400;
  v_op_d1 uuid;
  v_op_today uuid;
  v_att_c1 uuid;
  v_res jsonb;
  v_err text;
  v_n integer;
  v_op public.daily_operations%ROWTYPE;
  v_att public.attendance_logs%ROWTYPE;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'bnd-owner@test.local'), (v_c1_auth, 'bnd-crew1@test.local'),
    (v_c2_auth, 'bnd-crew2@test.local'), (v_c3_auth, 'bnd-crew3@test.local'),
    (v_owner2_auth, 'bnd-owner2@test.local'), (v_c21_auth, 'bnd-crew21@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store, '벌컥 경계테스트 1점', 37.5085, 127.1095, 40),
    (v_store2, '벌컥 경계테스트 2점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner, v_store, v_owner_auth, '경계사장', 'OWNER', true),
    (v_c1, v_store, v_c1_auth, '경계크루1', 'CREW', true),
    (v_c2, v_store, v_c2_auth, '경계크루2', 'CREW', true),
    (v_c3, v_store, v_c3_auth, '경계크루3', 'CREW', true),
    (v_owner2, v_store2, v_owner2_auth, '경계사장2', 'OWNER', true),
    (v_c21, v_store2, v_c21_auth, '경계크루21', 'CREW', true);

  INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on) VALUES
    (v_c1, v_store, v_started), (v_c2, v_store, v_started), (v_c3, v_store, v_started),
    (v_c21, v_store2, v_started);

  INSERT INTO public.employee_pay_terms
    (profile_id, store_id, effective_from, pay_type, hourly_wage, rounding_unit, default_break_minutes)
  VALUES
    (v_c1, v_store, v_started, 'HOURLY', 12000, 10, 0),
    (v_c2, v_store, v_started, 'HOURLY', 12000, 10, 0),
    (v_c3, v_store, v_started, 'HOURLY', 12000, 10, 0),
    (v_c21, v_store2, v_started, 'HOURLY', 12000, 10, 0);

  -- 어제 영업일이 열린 채 06:00 을 넘긴 상태: 어제 OPENED 행 + 어제 출근해 아직 퇴근하지 않은 크루1
  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
  VALUES (
    v_store, v_d1, 'OPENED', v_owner,
    (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul'
  )
  RETURNING id INTO v_op_d1;

  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at)
  VALUES (v_store, v_d1, v_op_d1, v_c1, (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul')
  RETURNING id INTO v_att_c1;

  -- B1. 새 영업일 오픈은 전 영업일 미마감으로 막힌다(막힌 영업일을 알려 준다).
  v_err := NULL;
  BEGIN
    PERFORM public.open_store(v_owner_auth, true, '[]'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PREV_OPERATION_UNCLOSED:' || v_d1,
    format('B1 failed: expected PREV_OPERATION_UNCLOSED:%s on open, got %s', v_d1, COALESCE(v_err, 'NO_ERROR'));

  -- B2. 새 영업일 출근도 막힌다. 근태 행은 생기지 않는다.
  v_err := NULL;
  BEGIN
    PERFORM public.record_attendance(v_c2_auth, 'CLOCK_IN', 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PREV_OPERATION_UNCLOSED:' || v_d1,
    format('B2 failed: expected PREV_OPERATION_UNCLOSED:%s on clock-in, got %s', v_d1, COALESCE(v_err, 'NO_ERROR'));
  SELECT count(*) INTO v_n FROM public.attendance_logs WHERE store_id = v_store AND profile_id = v_c2;
  ASSERT v_n = 0, 'B3 failed: blocked clock-in must not create an attendance row';

  -- B4. 06:00 을 넘겨 한 퇴근은 막히지 않고, 출근했던 전 영업일 행에 귀속된다(새 행을 만들지 않는다).
  v_res := public.record_attendance(v_c1_auth, 'CLOCK_OUT', 37.5085, 127.1095, 5.0);
  ASSERT (v_res ->> 'business_date')::date = v_d1 AND (v_res ->> 'attendance_id')::uuid = v_att_c1,
    format('B4 failed: late clock-out must stay on the previous business date, got %s', v_res);
  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_att_c1;
  ASSERT v_att.clock_out_at = now() AND v_att.business_date = v_d1 AND v_att.operation_id = v_op_d1,
    'B5 failed: clock-out must be written on the previous business date row';
  ASSERT public.kst_business_date(v_att.clock_out_at) = v_today,
    'B6 failed: test premise broken (clock-out instant must fall on the current business date)';
  SELECT count(*) INTO v_n FROM public.attendance_logs WHERE store_id = v_store AND business_date = v_today;
  ASSERT v_n = 0, 'B7 failed: late clock-out must not create a row on the current business date';

  -- B8. 06:00 이후의 마감도 전 영업일 행 1건을 닫는다(영업일을 날짜로 쪼개지 않는다).
  v_res := public.close_store(v_owner_auth, v_op_d1, true, '{}'::jsonb, '[]'::jsonb, NULL, true);
  ASSERT (v_res ->> 'business_date')::date = v_d1,
    format('B8 failed: closing after 06:00 must close the previous business date, got %s', v_res);
  SELECT * INTO v_op FROM public.daily_operations WHERE id = v_op_d1;
  ASSERT v_op.status = 'CLOSED' AND v_op.business_date = v_d1 AND v_op.closed_at = now()
     AND public.kst_business_date(v_op.closed_at) = v_today,
    'B9 failed: the previous business date row must be CLOSED with a closing time on the next business date';
  SELECT count(*) INTO v_n FROM public.daily_operations WHERE store_id = v_store;
  ASSERT v_n = 1, format('B10 failed: closing must not create another operation row, got %s', v_n);

  -- B11. 전 영업일을 마감하면 새 영업일 오픈·출근이 풀린다.
  v_res := public.open_store(v_owner_auth, true, '[]'::jsonb);
  v_op_today := (v_res ->> 'operation_id')::uuid;
  ASSERT (v_res ->> 'business_date')::date = v_today,
    format('B11 failed: open after closing must create the current business date, got %s', v_res);

  v_res := public.record_attendance(v_c2_auth, 'CLOCK_IN', 37.5085, 127.1095, 5.0);
  ASSERT (v_res ->> 'business_date')::date = v_today AND (v_res ->> 'operation_id')::uuid = v_op_today,
    format('B12 failed: clock-in must attach to the current business date operation, got %s', v_res);

  -- 어제 근무를 마친 크루1 도 새 영업일에는 다시 출근할 수 있다.
  v_res := public.record_attendance(v_c1_auth, 'CLOCK_IN', 37.5085, 127.1095, 5.0);
  ASSERT (v_res ->> 'business_date')::date = v_today,
    format('B13 failed: a crew who worked yesterday must clock in for today, got %s', v_res);

  -- B14. 영업일이 아직 바뀌지 않은 상태(= 06:00 이전): 열린 영업일이 현재 영업일이면
  --      PREV_OPERATION_UNCLOSED 가 아니라 OPERATION_ALREADY_OPEN 이다.
  v_err := NULL;
  BEGIN
    PERFORM public.open_store(v_owner_auth, true, '[]'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'OPERATION_ALREADY_OPEN:' || v_today,
    format('B14 failed: expected OPERATION_ALREADY_OPEN:%s, got %s', v_today, COALESCE(v_err, 'NO_ERROR'));

  -- B15. 오늘 영업일을 마감하면 같은 영업일(다음 06:00 전까지)에는 다시 오픈·출근할 수 없다.
  --      (같은 트랜잭션이라 now() 가 같으므로 퇴근 시각은 직접 넣는다.)
  UPDATE public.attendance_logs
  SET clock_in_at = now() - interval '2 hours',
      clock_out_at = now() - interval '1 hour'
  WHERE store_id = v_store AND business_date = v_today;

  PERFORM public.close_store(v_owner_auth, v_op_today, true, '{}'::jsonb, '[]'::jsonb, NULL, true);

  v_err := NULL;
  BEGIN
    PERFORM public.open_store(v_owner_auth, true, '[]'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'OPERATION_CLOSED:' || v_today,
    format('B15 failed: expected OPERATION_CLOSED:%s on re-open, got %s', v_today, COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM public.record_attendance(v_c3_auth, 'CLOCK_IN', 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'OPERATION_CLOSED:' || v_today,
    format('B16 failed: expected OPERATION_CLOSED:%s on clock-in, got %s', v_today, COALESCE(v_err, 'NO_ERROR'));

  SELECT count(*) INTO v_n FROM public.daily_operations WHERE store_id = v_store;
  ASSERT v_n = 2, format('B17 failed: expected exactly two operation rows (yesterday, today), got %s', v_n);

  -- B18. 며칠 묵은 미마감 영업일도 같은 방식으로 막고, 실제로 열려 있는 영업일을 알려 준다.
  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
  VALUES (
    v_store2, v_d3, 'OPENED', v_owner2,
    (v_d3::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d3::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul'
  );

  v_err := NULL;
  BEGIN
    PERFORM public.open_store(v_owner2_auth, true, '[]'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PREV_OPERATION_UNCLOSED:' || v_d3,
    format('B18 failed: expected PREV_OPERATION_UNCLOSED:%s, got %s', v_d3, COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM public.record_attendance(v_c21_auth, 'CLOCK_IN', 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PREV_OPERATION_UNCLOSED:' || v_d3,
    format('B19 failed: expected PREV_OPERATION_UNCLOSED:%s on clock-in, got %s', v_d3, COALESCE(v_err, 'NO_ERROR'));

  -- 다른 매장의 미마감은 이 매장에 영향을 주지 않는다(위 B11~B13 이 같은 시점에 성공했다).
  SELECT count(*) INTO v_n FROM public.daily_operations WHERE store_id = v_store2;
  ASSERT v_n = 1, 'B20 failed: blocked open must not create an operation row';

  RAISE NOTICE 'B. PREV_OPERATION_UNCLOSED boundary tests passed';
END;
$$;

-- ----------------------------------------------------------------------------
-- C. 급여 확정 게이트: 익월 1일 06:00 KST
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_store uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa39';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3901';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3902';
  v_owner uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3901';
  v_mgr uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee3902';
  v_today date := public.kst_business_date(now());
  v_started date := public.kst_business_date(now()) - 400;
  v_cur_start date := date_trunc('month', public.kst_business_date(now()))::date;
  v_next_start date;
  v_prev_start date;
  v_cur_ym char(7);
  v_next_ym char(7);
  v_prev_ym char(7);
  v_gate timestamptz;
  v_res jsonb;
  v_n integer;
BEGIN
  v_next_start := (v_cur_start + interval '1 month')::date;
  v_prev_start := (v_cur_start - interval '1 month')::date;
  v_cur_ym := to_char(v_cur_start, 'YYYY-MM');
  v_next_ym := to_char(v_next_start, 'YYYY-MM');
  v_prev_ym := to_char(v_prev_start, 'YYYY-MM');

  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'gate-owner@test.local'), (v_mgr_auth, 'gate-mgr@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store, '벌컥 확정게이트테스트점', 37.5085, 127.1095, 40);
  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner, v_store, v_owner_auth, '게이트사장', 'OWNER', true),
    (v_mgr, v_store, v_mgr_auth, '게이트매니저', 'MANAGER', true);
  INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on)
  VALUES (v_mgr, v_store, v_started);
  INSERT INTO public.employee_pay_terms
    (profile_id, store_id, effective_from, pay_type, monthly_salary, rounding_unit, default_break_minutes)
  VALUES (v_mgr, v_store, v_started, 'MONTHLY', 2800000, 10, 0);

  -- C1. 현재 영업일이 속한 달은 아직 끝나지 않았으므로 확정할 수 없다.
  --     (1일 05:59:59 KST 에 돌면 현재 영업일은 전달 말일이고, 그 달이 "이번 달"이 되어 역시 거부된다.)
  v_res := public.confirm_payroll(v_owner_auth, v_cur_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = false AND v_res ->> 'code' = 'PAYROLL_MONTH_NOT_ENDED',
    format('C1 failed: the current business month must not be confirmable, got %s', v_res);

  -- C2. 반환되는 확정 가능 시각은 정확히 익월 1일 06:00:00 KST 다.
  v_gate := (v_res ->> 'confirmable_at')::timestamptz;
  ASSERT v_gate = (v_next_start::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Seoul',
    format('C2 failed: expected the gate at %s 06:00 KST, got %s', v_next_start, v_gate);
  ASSERT (v_gate AT TIME ZONE 'Asia/Seoul') = (v_next_start::timestamp + TIME '06:00:00'),
    'C3 failed: the gate must read 06:00:00 on the 1st in KST';

  -- C4. 그 시각은 영업일이 다음 달로 넘어가는 바로 그 순간이다.
  --     1초 전(05:59:59)은 아직 이번 달 말일 영업일이고, 그 시각부터는 다음 달 1일 영업일이다.
  ASSERT public.kst_business_date(v_gate) = v_next_start,
    'C4 failed: at the gate instant the business date must be the 1st of the next month';
  ASSERT public.kst_business_date(v_gate - interval '1 second') = v_next_start - 1,
    'C5 failed: one second before the gate the business date must still be the last day of the month';
  ASSERT to_char(public.kst_business_date(v_gate - interval '1 microsecond'), 'YYYY-MM') = v_cur_ym,
    'C6 failed: just before the gate the business month must still be the target month';
  ASSERT v_gate > now(),
    'C7 failed: test premise broken (the gate of the current business month must be in the future)';

  SELECT count(*) INTO v_n FROM public.payroll_runs WHERE store_id = v_store;
  ASSERT v_n = 0, 'C8 failed: a rejected confirmation must not create a payroll run';

  -- C9. 다음 달도 당연히 거부된다.
  v_res := public.confirm_payroll(v_owner_auth, v_next_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = false AND v_res ->> 'code' = 'PAYROLL_MONTH_NOT_ENDED',
    format('C9 failed: a future month must not be confirmable, got %s', v_res);

  -- C10. 지난달의 확정 가능 시각(이번 달 1일 06:00 KST)은 이미 지났으므로 게이트를 통과한다.
  --      현재 영업일이 이번 달이라는 것 자체가 "지금 >= 이번 달 1일 06:00 KST"를 뜻한다.
  ASSERT (v_cur_start::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Seoul' <= now(),
    'C10 failed: test premise broken (the gate of the previous month must have passed)';

  v_res := public.confirm_payroll(v_owner_auth, v_prev_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = true
     AND (v_res ->> 'already_confirmed')::boolean = false
     AND (v_res ->> 'snapshot_count')::integer = 1,
    format('C11 failed: the previous month must pass the gate and confirm, got %s', v_res);

  SELECT count(*) INTO v_n FROM public.payroll_runs WHERE store_id = v_store AND year_month = v_prev_ym;
  ASSERT v_n = 1, 'C12 failed: confirming the previous month must create exactly one payroll run';

  -- C13. 확정된 지난달만 잠기고, 이번 달 영업은 계속된다.
  v_res := public.open_store(v_owner_auth, true, '[]'::jsonb);
  ASSERT (v_res ->> 'business_date')::date = v_today,
    format('C13 failed: the current month must stay open for business after confirming the previous month, got %s', v_res);

  RAISE NOTICE 'C. payroll confirmation gate tests passed';
END;
$$;

-- ----------------------------------------------------------------------------
-- D. close_store 휴게 맵과 롤백
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_store uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa40';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb4001';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb4002';
  v_mgr2_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb4003';
  v_owner uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4001';
  v_mgr uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4002';
  v_mgr2 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4003';
  -- 시급제 크루 A~H (H 는 "다른 직원 미퇴근" 실패 사례에만 쓴다)
  v_ca uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4011';
  v_cb uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4012';
  v_cc uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4013';
  v_cd uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4014';
  v_ce uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4015';
  v_cf uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4016';
  v_cg uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4017';
  v_ch uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4018';
  v_today date := public.kst_business_date(now());
  v_d1 date := public.kst_business_date(now()) - 1;
  v_started date := public.kst_business_date(now()) - 400;
  -- 근무 구간은 now() 와 무관하게 고정한다: 어제 영업일 17:00 ~ 23:00 KST (360분)
  v_in timestamptz;
  v_out timestamptz;
  v_op uuid;
  v_op2 uuid;
  v_att_a uuid;
  v_att_b uuid;
  v_att_c uuid;
  v_att_d uuid;
  v_att_e uuid;
  v_att_f uuid;
  v_att_g uuid;
  v_att_h uuid;
  v_att_mgr uuid;
  v_map jsonb;
  v_res jsonb;
  v_err text;
  v_sig text;
  v_n integer;
  v_att public.attendance_logs%ROWTYPE;
  v_oprow public.daily_operations%ROWTYPE;
BEGIN
  v_in := (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul';
  v_out := (v_d1::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul';

  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'brk-owner@test.local'), (v_mgr_auth, 'brk-mgr@test.local'),
    (v_mgr2_auth, 'brk-mgr2@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store, '벌컥 휴게맵테스트점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner, v_store, v_owner_auth, '휴게사장', 'OWNER', true),
    (v_mgr, v_store, v_mgr_auth, '휴게매니저', 'MANAGER', true),
    (v_mgr2, v_store, v_mgr2_auth, '휴게매니저2', 'MANAGER', true),
    (v_ca, v_store, NULL, '휴게크루A', 'CREW', true),
    (v_cb, v_store, NULL, '휴게크루B', 'CREW', true),
    (v_cc, v_store, NULL, '휴게크루C', 'CREW', true),
    (v_cd, v_store, NULL, '휴게크루D', 'CREW', true),
    (v_ce, v_store, NULL, '휴게크루E', 'CREW', true),
    (v_cf, v_store, NULL, '휴게크루F', 'CREW', true),
    (v_cg, v_store, NULL, '휴게크루G', 'CREW', true),
    (v_ch, v_store, NULL, '휴게크루H', 'CREW', true);

  INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on)
  SELECT p.id, v_store, v_started
  FROM public.profiles AS p
  WHERE p.store_id = v_store AND p.role <> 'OWNER';

  INSERT INTO public.employee_pay_terms
    (profile_id, store_id, effective_from, pay_type, hourly_wage, monthly_salary, rounding_unit, default_break_minutes)
  VALUES
    (v_mgr, v_store, v_started, 'MONTHLY', NULL, 2800000, 10, 0),
    (v_mgr2, v_store, v_started, 'MONTHLY', NULL, 2800000, 10, 0),
    (v_ca, v_store, v_started, 'HOURLY', 12000, NULL, 10, 30),
    (v_cb, v_store, v_started, 'HOURLY', 12000, NULL, 10, 0),
    (v_cc, v_store, v_started, 'HOURLY', 12000, NULL, 10, 30),
    (v_cd, v_store, v_started, 'HOURLY', 12000, NULL, 10, 45),
    (v_ce, v_store, v_started, 'HOURLY', 12000, NULL, 10, 30),
    (v_cf, v_store, v_started, 'HOURLY', 12000, NULL, 10, 20),
    (v_cg, v_store, v_started, 'HOURLY', 12000, NULL, 10, 30),
    (v_ch, v_store, v_started, 'HOURLY', 12000, NULL, 10, 30);

  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
  VALUES (v_store, v_d1, 'OPENED', v_owner, v_in, v_in)
  RETURNING id INTO v_op;

  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (v_store, v_d1, v_op, v_ca, v_in, v_out, NULL) RETURNING id INTO v_att_a;
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (v_store, v_d1, v_op, v_cb, v_in, v_out, NULL) RETURNING id INTO v_att_b;
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (v_store, v_d1, v_op, v_cc, v_in, v_out, NULL) RETURNING id INTO v_att_c;
  -- 크루D 는 이미 기록된 휴게 10분이 있다(기본 휴게는 45분).
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (v_store, v_d1, v_op, v_cd, v_in, v_out, 10) RETURNING id INTO v_att_d;
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (v_store, v_d1, v_op, v_ce, v_in, v_out, NULL) RETURNING id INTO v_att_e;
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (v_store, v_d1, v_op, v_cf, v_in, v_out, NULL) RETURNING id INTO v_att_f;
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (v_store, v_d1, v_op, v_cg, v_in, v_out, NULL) RETURNING id INTO v_att_g;
  -- 매니저는 출근만 한 상태(마감과 동시에 퇴근할 대상)
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at)
  VALUES (v_store, v_d1, v_op, v_mgr, v_in) RETURNING id INTO v_att_mgr;

  v_sig := pg_temp.close_state(v_store);

  -- ------------------------------------------------------------------------
  -- 실패하는 마감은 아무것도 남기지 않는다.
  -- ------------------------------------------------------------------------
  -- D1. 사장은 동시 퇴근을 쓸 수 없다.
  v_err := NULL;
  BEGIN
    PERFORM public.close_store(v_owner_auth, v_op, true, '{}'::jsonb, '[]'::jsonb, NULL, true, true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SELF_CLOCK_OUT_ONLY_FOR_MANAGER',
    format('D1 failed: expected SELF_CLOCK_OUT_ONLY_FOR_MANAGER, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D2 failed: a rejected close must leave every row unchanged';

  -- D3. 동시 퇴근 자체가 실패(출근 기록 없는 매니저) → 마감 전체가 실패한다.
  v_err := NULL;
  BEGIN
    PERFORM public.close_store(v_mgr2_auth, v_op, true, '{}'::jsonb, '[]'::jsonb, NULL, true, true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'NOT_CLOCKED_IN',
    format('D3 failed: expected NOT_CLOCKED_IN for a manager without attendance, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D4 failed: failed self clock-out must leave the operation OPENED and rows unchanged';

  -- D5. 동시 퇴근은 성공했지만 뒤의 검사가 실패(근태 확인 체크 없음) → 매니저 퇴근과 휴게 기록까지 롤백된다.
  --     이 시점이면 함수 안에서 매니저 clock_out_at 과 크루 break_minutes 가 이미 쓰인 뒤다.
  v_err := NULL;
  BEGIN
    PERFORM public.close_store(
      v_mgr_auth, v_op, false, jsonb_build_object(v_att_a::text, 15), '[]'::jsonb, NULL, true,
      true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'ATTENDANCE_CONFIRM_REQUIRED',
    format('D5 failed: expected ATTENDANCE_CONFIRM_REQUIRED, got %s', COALESCE(v_err, 'NO_ERROR'));
  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_att_mgr;
  ASSERT v_att.clock_out_at IS NULL, 'D6 failed: manager self clock-out must be rolled back when the close fails';
  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_att_a;
  ASSERT v_att.break_minutes IS NULL, 'D7 failed: break minutes written before the failure must be rolled back';
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D8 failed: a failed close must leave every row unchanged';

  -- D9. 같은 상황에서 전달사항 누락으로 실패해도 동일하다.
  v_err := NULL;
  BEGIN
    PERFORM public.close_store(
      v_mgr_auth, v_op, true, '{}'::jsonb, '[]'::jsonb, NULL, false,
      true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'HANDOVER_MEMO_REQUIRED',
    format('D9 failed: expected HANDOVER_MEMO_REQUIRED, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D10 failed: a failed close must leave every row unchanged';

  -- D11. 다른 직원이 아직 퇴근하지 않았으면 매니저 동시 퇴근도 함께 취소된다.
  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at)
  VALUES (v_store, v_d1, v_op, v_ch, v_in) RETURNING id INTO v_att_h;

  v_err := NULL;
  BEGIN
    PERFORM public.close_store(
      v_mgr_auth, v_op, true, '{}'::jsonb, '[]'::jsonb, NULL, true,
      true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'UNCLOSED_ATTENDANCE_EXISTS',
    format('D11 failed: expected UNCLOSED_ATTENDANCE_EXISTS, got %s', COALESCE(v_err, 'NO_ERROR'));
  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_att_mgr;
  ASSERT v_att.clock_out_at IS NULL, 'D12 failed: manager self clock-out must be rolled back with the close';

  DELETE FROM public.attendance_logs WHERE id = v_att_h;
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D13 failed: state must be back to the starting point';

  -- D14. 휴게가 근무 구간(360분)을 넘거나 음수면 마감 전체가 실패한다
  --      (다른 직원 값도 쓰이지 않고, 매니저 동시 퇴근도 취소된다).
  v_err := NULL;
  BEGIN
    PERFORM public.close_store(
      v_mgr_auth, v_op, true, jsonb_build_object(v_att_a::text, 15, v_att_c::text, 361), '[]'::jsonb, NULL, true,
      true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INVALID_BREAK_MINUTES:' || v_att_c,
    format('D14 failed: expected INVALID_BREAK_MINUTES for break longer than the span, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D15 failed: a rejected break map must leave every row unchanged';

  v_err := NULL;
  BEGIN
    PERFORM public.close_store(
      v_mgr_auth, v_op, true, jsonb_build_object(v_att_a::text, -1), '[]'::jsonb, NULL, true,
      true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INVALID_BREAK_MINUTES:' || v_att_a,
    format('D16 failed: expected INVALID_BREAK_MINUTES for a negative break, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D17 failed: a rejected break map must leave every row unchanged';

  -- D18. 숫자가 아닌 값도 저장되지 않고 실패한다.
  v_err := NULL;
  BEGIN
    PERFORM public.close_store(
      v_mgr_auth, v_op, true, jsonb_build_object(v_att_a::text, 'abc'), '[]'::jsonb, NULL, true,
      true, 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err IS NOT NULL, 'D18 failed: a non-numeric break value must fail the close';
  ASSERT pg_temp.close_state(v_store) = v_sig, 'D19 failed: a rejected break map must leave every row unchanged';

  -- ------------------------------------------------------------------------
  -- D20. 성공하는 마감: 값이 정해지는 순서는 맵 → 이미 기록된 값 → 직원 기본 휴게
  -- ------------------------------------------------------------------------
  v_map := jsonb_build_object(
    v_att_a::text, 15,     -- 근태 ID 키: 기본 30분을 덮어쓴다
    v_cb::text, 25,        -- 프로필 ID 키: 기본 0분을 덮어쓴다
    v_att_e::text, 0,      -- 명시한 0 은 "값 없음"이 아니다(기본 30분으로 되돌아가지 않는다)
    v_att_f::text, 5,      -- 근태 ID 키와 프로필 ID 키가 함께 오면 근태 ID 키가 이긴다
    v_cf::text, 99,
    v_att_g::text, NULL,   -- JSON null 은 값 없음으로 본다 → 기본 30분
    v_att_mgr::text, 40    -- 월급제는 휴게를 기록하지 않는다
  );

  v_res := public.close_store(
    v_mgr_auth, v_op, true, v_map, '[]'::jsonb, '테스트 전달사항', false,
    true, 37.5085, 127.1095, 7.5);

  ASSERT (v_res ->> 'self_clocked_out')::boolean = true AND (v_res ->> 'business_date')::date = v_d1,
    format('D20 failed: close with manager self clock-out must succeed, got %s', v_res);

  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE id = v_att_a;
  ASSERT v_n = 15, format('D21 failed: map value by attendance id must win over the default (30), got %s', v_n);
  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE id = v_att_b;
  ASSERT v_n = 25, format('D22 failed: map value by profile id must be applied, got %s', v_n);
  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE id = v_att_c;
  ASSERT v_n = 30, format('D23 failed: attendance missing from the map must fall back to the default (30), got %s', v_n);
  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE id = v_att_d;
  ASSERT v_n = 10, format('D24 failed: an already recorded break (10) must win over the default (45), got %s', v_n);
  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE id = v_att_e;
  ASSERT v_n = 0, format('D25 failed: an explicit 0 in the map must be stored as 0, got %s', v_n);
  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE id = v_att_f;
  ASSERT v_n = 5, format('D26 failed: the attendance-id key must win over the profile-id key, got %s', v_n);
  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE id = v_att_g;
  ASSERT v_n = 30, format('D27 failed: JSON null must fall back to the default (30), got %s', v_n);

  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_att_mgr;
  ASSERT v_att.clock_out_at = now() AND v_att.clock_out_distance_m = 7.5
     AND v_att.clock_out_lat = 37.5085 AND v_att.clock_out_lng = 127.1095,
    'D28 failed: manager self clock-out must be recorded with server time and GPS values';
  ASSERT v_att.break_minutes IS NULL AND v_att.status = 'NORMAL',
    'D29 failed: a monthly-paid attendance must not get break minutes from the map';

  SELECT * INTO v_oprow FROM public.daily_operations WHERE id = v_op;
  ASSERT v_oprow.status = 'CLOSED' AND v_oprow.closed_by = v_mgr AND v_oprow.closed_at = now()
     AND v_oprow.attendance_confirmed_at = now() AND v_oprow.closing_handover_memo = '테스트 전달사항',
    'D30 failed: the operation must be CLOSED by the manager with the handover memo';

  -- 마감이 끝나면 시급제 완료 근태에 휴게 미확정(NULL)이 남지 않는다.
  SELECT count(*) INTO v_n
  FROM public.attendance_logs AS a
  JOIN public.employee_pay_terms AS t ON t.profile_id = a.profile_id
  WHERE a.store_id = v_store AND a.business_date = v_d1
    AND t.pay_type = 'HOURLY' AND a.break_minutes IS NULL;
  ASSERT v_n = 0, format('D31 failed: %s hourly attendance row(s) left without break minutes after close', v_n);

  -- 이미 마감한 영업일은 다시 마감할 수 없다.
  v_err := NULL;
  BEGIN
    PERFORM public.close_store(v_owner_auth, v_op, true, '{}'::jsonb, '[]'::jsonb, NULL, true);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'OPERATION_ALREADY_CLOSED',
    format('D32 failed: expected OPERATION_ALREADY_CLOSED, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- ------------------------------------------------------------------------
  -- D33. 맵을 아예 보내지 않거나(NULL) 객체가 아니어도 기본 휴게로 채운다.
  --      기본 휴게가 0분인 직원은 NULL 이 아니라 0 이 기록된다.
  -- ------------------------------------------------------------------------
  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
  VALUES (v_store, v_today, 'OPENED', v_owner, now() - interval '3 hours', now() - interval '3 hours')
  RETURNING id INTO v_op2;

  INSERT INTO public.attendance_logs (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at)
  VALUES
    (v_store, v_today, v_op2, v_cb, now() - interval '3 hours', now() - interval '1 hour'),
    (v_store, v_today, v_op2, v_cc, now() - interval '3 hours', now() - interval '1 hour');

  PERFORM public.close_store(v_owner_auth, v_op2, true, NULL, '[]'::jsonb, NULL, true);

  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE operation_id = v_op2 AND profile_id = v_cb;
  ASSERT v_n = 0, format('D33 failed: default break 0 must be stored as 0 (not NULL), got %s', COALESCE(v_n::text, 'NULL'));
  SELECT break_minutes INTO v_n FROM public.attendance_logs WHERE operation_id = v_op2 AND profile_id = v_cc;
  ASSERT v_n = 30, format('D34 failed: without a map the default (30) must be stored, got %s', COALESCE(v_n::text, 'NULL'));

  RAISE NOTICE 'D. close_store break map tests passed';
  RAISE NOTICE 'ALL M1 OPERATION BOUNDARY TESTS PASSED!';
END;
$$;

ROLLBACK;
