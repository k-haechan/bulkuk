-- ============================================================================
-- Bulkuk (벌컥) M1 매장 기본 근무 시간·슬라이더 시각 회귀 테스트 (PostgreSQL 17)
-- 대상 마이그레이션: 20261216000100_m1_store_default_shift_hours.sql (GitHub Issue #80)
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. 새 매장과 기존 매장 모두 평일 17:00~23:00, 주말 17:00~익일 01:00 으로 시작한다
--   B. 값은 영업일 0시 기준 분이며 30분 단위, 06:00~익일 06:00 안, 출근 < 퇴근만 받는다
--   C. 같은 매장 재직자는 모두 읽고, 사장만 고친다(매니저·크루·다른 매장 사장은 0행)
--   D. 슬라이더는 출근 시각도 자정 뒤(익일 06:00 전)로 보낼 수 있다. 그런 일정과 변경 요청은
--      화면이 고른 영업일에 그대로 저장되고, 그 시각은 06:00 KST 경계로도 같은 영업일이다
--
-- Supabase 는 public 테이블에 authenticated 기본 권한을 주지만 이 CI 부트스트랩은 주지 않는다.
-- 그래서 이 파일 안에서 stores 의 조회·수정 권한만 준다(ROLLBACK 으로 되돌아간다).
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

GRANT SELECT, UPDATE ON public.stores TO authenticated;
GRANT SELECT ON public.profiles TO authenticated;

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa8001';
  v_other_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa8002';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb8001';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb8002';
  v_crew_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb8003';
  v_other_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb8004';
  v_started date := public.kst_business_date(now()) - 30;
  v_res jsonb;
  v_err text;
  v_rows integer;
  v_seen text;
  v_case record;
  v_crew_id uuid;
  v_shift_id uuid;
  v_day date := public.kst_business_date(now()) + 3;
  v_shift public.shifts%ROWTYPE;
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i80-owner@test.local'),
    (v_mgr_auth, 'i80-mgr@test.local'),
    (v_crew_auth, 'i80-crew@test.local'),
    (v_other_owner_auth, 'i80-other-owner@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store_id, '기본시간테스트점', 37.5085, 127.1095, 40),
    (v_other_store_id, '기본시간다른점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active) VALUES
    (v_store_id, v_owner_auth, '기본시간사장', 'OWNER', true),
    (v_other_store_id, v_other_owner_auth, '다른점사장', 'OWNER', true);

  v_res := public.create_staff_profile(
    v_owner_auth, '기본시간매니저', 'MANAGER', 'MONTHLY', NULL, 2000000, v_started
  );
  UPDATE public.profiles SET auth_user_id = v_mgr_auth WHERE id = (v_res ->> 'profile_id')::uuid;

  v_res := public.create_staff_profile(
    v_owner_auth, '기본시간크루', 'CREW', 'HOURLY', 10000, NULL, v_started
  );
  v_crew_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew_auth WHERE id = v_crew_id;

  -- ==========================================================================
  -- A. 시작 값: 평일 17:00~23:00, 주말 17:00~익일 01:00
  -- ==========================================================================
  ASSERT (SELECT weekday_shift_start_min || '|' || weekday_shift_end_min || '|' ||
                 weekend_shift_start_min || '|' || weekend_shift_end_min
          FROM public.stores WHERE id = v_store_id) = '1020|1380|1020|1500',
    'A failed: a store must start with weekday 17:00~23:00 and weekend 17:00~01:00(+1)';

  -- ==========================================================================
  -- B. 받는 값과 거부하는 값
  -- ==========================================================================
  -- B1. 경계 값(06:00, 익일 06:00)과 30분 단위는 받는다.
  UPDATE public.stores
  SET weekday_shift_start_min = 360, weekday_shift_end_min = 1800,
      weekend_shift_start_min = 990, weekend_shift_end_min = 1530
  WHERE id = v_store_id;
  ASSERT (SELECT weekday_shift_start_min || '|' || weekday_shift_end_min || '|' ||
                 weekend_shift_start_min || '|' || weekend_shift_end_min
          FROM public.stores WHERE id = v_store_id) = '360|1800|990|1530',
    'B1 failed: boundary values and 30-minute steps must be accepted';

  -- B2. 30분 단위가 아니거나, 범위를 벗어나거나, 출근이 퇴근보다 늦거나 같으면 거부한다.
  FOR v_case IN
    SELECT * FROM (VALUES
      ('weekday start off-step', 1030, 1380, 1020, 1500),
      ('weekday end off-step', 1020, 1390, 1020, 1500),
      ('weekday start before 06:00', 330, 1380, 1020, 1500),
      ('weekday end after 06:00 next day', 1020, 1830, 1020, 1500),
      ('weekday start equals end', 1020, 1020, 1020, 1500),
      ('weekday start after end', 1380, 1020, 1020, 1500),
      ('weekend start off-step', 1020, 1380, 1045, 1500),
      ('weekend end off-step', 1020, 1380, 1020, 1510),
      ('weekend start before 06:00', 1020, 1380, 300, 1500),
      ('weekend end after 06:00 next day', 1020, 1380, 1020, 1860),
      ('weekend start equals end', 1020, 1380, 1500, 1500),
      ('weekend start after end', 1020, 1380, 1500, 1020)
    ) AS t(label, wd_start, wd_end, we_start, we_end)
  LOOP
    v_err := NULL;
    BEGIN
      UPDATE public.stores
      SET weekday_shift_start_min = v_case.wd_start, weekday_shift_end_min = v_case.wd_end,
          weekend_shift_start_min = v_case.we_start, weekend_shift_end_min = v_case.we_end
      WHERE id = v_store_id;
    EXCEPTION WHEN check_violation THEN
      v_err := 'CHECK';
    END;
    ASSERT v_err = 'CHECK',
      format('B2 failed (%s): the value must be rejected by a CHECK constraint', v_case.label);
  END LOOP;
  ASSERT (SELECT weekday_shift_start_min || '|' || weekday_shift_end_min || '|' ||
                 weekend_shift_start_min || '|' || weekend_shift_end_min
          FROM public.stores WHERE id = v_store_id) = '360|1800|990|1530',
    'B2 failed: a rejected value must not change the stored hours';

  UPDATE public.stores
  SET weekday_shift_start_min = 1020, weekday_shift_end_min = 1380,
      weekend_shift_start_min = 1020, weekend_shift_end_min = 1500
  WHERE id = v_store_id;

  -- ==========================================================================
  -- C. 로그인 세션 권한: 재직자는 읽고, 사장만 고친다
  -- ==========================================================================
  -- C1. 매니저·크루도 같은 매장의 기본 근무 시간을 읽는다(일정 등록·요청 화면이 쓴다).
  FOR v_case IN
    SELECT * FROM (VALUES ('manager', v_mgr_auth), ('crew', v_crew_auth)) AS t(label, auth_id)
  LOOP
    PERFORM set_config('request.jwt.claim.sub', v_case.auth_id::text, true);
    SET LOCAL ROLE authenticated;
    SELECT string_agg(weekday_shift_start_min || '|' || weekend_shift_end_min, ',')
    INTO v_seen
    FROM public.stores;
    RESET ROLE;
    ASSERT v_seen = '1020|1500',
      format('C1 failed (%s): must read only the own store hours, got %s', v_case.label, COALESCE(v_seen, 'NULL'));
  END LOOP;

  -- C2. 매니저·크루·다른 매장 사장의 수정은 0행이고 값이 그대로다.
  FOR v_case IN
    SELECT * FROM (VALUES
      ('manager', v_mgr_auth), ('crew', v_crew_auth), ('other store owner', v_other_owner_auth)
    ) AS t(label, auth_id)
  LOOP
    PERFORM set_config('request.jwt.claim.sub', v_case.auth_id::text, true);
    SET LOCAL ROLE authenticated;
    UPDATE public.stores
    SET weekday_shift_start_min = 1080, weekday_shift_end_min = 1320
    WHERE id = v_store_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RESET ROLE;
    ASSERT v_rows = 0,
      format('C2 failed (%s): must not update the store hours, updated %s row(s)', v_case.label, v_rows);
  END LOOP;
  ASSERT (SELECT weekday_shift_start_min || '|' || weekday_shift_end_min
          FROM public.stores WHERE id = v_store_id) = '1020|1380',
    'C2 failed: a rejected session must not change the stored hours';

  -- C3. 사장은 고친다. 다른 매장 값은 그대로다.
  PERFORM set_config('request.jwt.claim.sub', v_owner_auth::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.stores
  SET weekday_shift_start_min = 1080, weekday_shift_end_min = 1410,
      weekend_shift_start_min = 960, weekend_shift_end_min = 1560
  WHERE id = v_store_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RESET ROLE;
  ASSERT v_rows = 1, format('C3 failed: the owner must update the store hours, updated %s row(s)', v_rows);
  ASSERT (SELECT weekday_shift_start_min || '|' || weekday_shift_end_min || '|' ||
                 weekend_shift_start_min || '|' || weekend_shift_end_min
          FROM public.stores WHERE id = v_store_id) = '1080|1410|960|1560',
    'C3 failed: the owner update must be stored';
  ASSERT (SELECT weekday_shift_start_min || '|' || weekday_shift_end_min || '|' ||
                 weekend_shift_start_min || '|' || weekend_shift_end_min
          FROM public.stores WHERE id = v_other_store_id) = '1020|1380|1020|1500',
    'C3 failed: another store must keep its own hours';

  -- ==========================================================================
  -- D. 출근이 자정 뒤인 일정 (슬라이더 값 1440 이상)
  -- ==========================================================================
  -- D1. 영업일 D 의 익일 01:00 ~ 익일 02:00 일정은 영업일 D 로 저장된다.
  v_res := public.create_shift(
    v_owner_auth, v_crew_id, v_day,
    (v_day::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul',
    (v_day::timestamp + interval '26 hours') AT TIME ZONE 'Asia/Seoul',
    true
  );
  v_shift_id := (v_res ->> 'shift_id')::uuid;
  SELECT * INTO v_shift FROM public.shifts WHERE id = v_shift_id;
  ASSERT v_shift.business_date = v_day,
    format('D1 failed: the shift must stay on the chosen business date, got %s', v_shift.business_date);
  ASSERT public.kst_business_date(v_shift.scheduled_start_at) = v_day,
    'D1 failed: a start before 06:00 next day must fall on the same business date by the 06:00 KST rule';
  ASSERT v_shift.is_open_shift,
    'D1 failed: the open permission must be stored as sent';

  -- D2. 희망 시각이 자정 뒤에서 시작하는 변경 요청도 받고, 승인하면 같은 영업일에 반영된다.
  PERFORM set_config('request.jwt.claim.sub', v_crew_auth::text, true);
  PERFORM public.request_shift_change(
    v_shift_id, NULL,
    (v_day::timestamp + interval '24 hours 30 minutes') AT TIME ZONE 'Asia/Seoul',
    (v_day::timestamp + interval '27 hours') AT TIME ZONE 'Asia/Seoul',
    '늦게 시작'
  );
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM public.review_shift(v_owner_auth, v_shift_id, 'APPROVED');
  SELECT * INTO v_shift FROM public.shifts WHERE id = v_shift_id;
  ASSERT v_shift.business_date = v_day
     AND v_shift.scheduled_start_at = (v_day::timestamp + interval '24 hours 30 minutes') AT TIME ZONE 'Asia/Seoul'
     AND v_shift.scheduled_end_at = (v_day::timestamp + interval '27 hours') AT TIME ZONE 'Asia/Seoul',
    format('D2 failed: the approved times must be applied on the same business date, got %s %s~%s',
           v_shift.business_date, v_shift.scheduled_start_at, v_shift.scheduled_end_at);

  RAISE NOTICE 'ALL STORE DEFAULT SHIFT HOURS TESTS PASSED!';
END;
$$;

ROLLBACK;
