-- ============================================================================
-- Bulkuk (벌컥) M1 크루의 영업일 조회 범위 테스트 (PostgreSQL 17)
-- GitHub Issue #47 · ADR-0023: can_crew_read_operation 을 오늘 또는 열려 있는 영업일의 배정으로 한정
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
-- 상황: 어제 영업일을 마감하지 못한 채 06:00 KST 를 넘겼다. 그제는 마감됐고 오늘 행은 아직 없다.
--   A. 어제 오픈 권한 크루   아직 열려 있는 어제 행과 그 직전 마감(그제) 행을 본다
--   B. 오늘 오픈 권한 크루   오늘 기준 직전 마감(그제) 행만 본다. 남의 배정일인 어제 행은 못 본다
--   C. 앞날 배정만 있는 크루 아무 행도 못 본다(이전에는 가장 최근 마감 행을 읽었다)
--   D. 지난(마감된) 배정만 있는 크루  아무 행도 못 본다(이전에는 그 배정일의 직전 마감 행을 읽었다)
--   E. 오늘 오픈 권한이 미근무 처리된 크루  아무 행도 못 본다
--   F. 어제를 마감한 뒤      어제 권한 크루는 0행, 오늘 권한 크루는 새 직전 마감(어제) 행만
--   G. 다른 매장             같은 조건이어도 다른 매장 행은 못 본다
--
-- 날짜는 전부 kst_business_date(now()) 기준 상대값이다(CI 는 아무 시각에나 돈다).
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

CREATE FUNCTION pg_temp.visible_operation_dates(p_auth_user_id uuid)
RETURNS date[]
LANGUAGE plpgsql
AS $$
DECLARE
  v_dates date[];
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_auth_user_id::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(business_date ORDER BY business_date) INTO v_dates FROM public.daily_operations;
  RESET ROLE;
  RETURN v_dates;
END;
$$;

DO $$
DECLARE
  v_store uuid := 'dddddddd-dddd-dddd-dddd-dddddddd4701';
  v_store_b uuid := 'dddddddd-dddd-dddd-dddd-dddddddd4702';
  v_owner_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4701';
  v_yday_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4702';
  v_today_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4703';
  v_future_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4704';
  v_past_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4705';
  v_absent_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4706';
  v_owner_b_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4707';
  v_owner uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4701';
  v_yday uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4702';
  v_todayc uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4703';
  v_future uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4704';
  v_past uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4705';
  v_absent uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4706';
  v_owner_b uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4707';

  v_today date := public.kst_business_date(now());
  v_d1 date := public.kst_business_date(now()) - 1;
  v_d2 date := public.kst_business_date(now()) - 2;
  v_d3 date := public.kst_business_date(now()) - 3;
  v_next date := public.kst_business_date(now()) + 3;
  v_dates date[];
  v_n integer;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'scope-owner@test.local'), (v_yday_auth, 'scope-yday@test.local'),
    (v_today_auth, 'scope-today@test.local'), (v_future_auth, 'scope-future@test.local'),
    (v_past_auth, 'scope-past@test.local'), (v_absent_auth, 'scope-absent@test.local'),
    (v_owner_b_auth, 'scope-owner-b@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store, '조회범위테스트점', 37.5085, 127.1095, 40),
    (v_store_b, '조회범위다른점', 37.5185, 127.1195, 40);

  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner, v_store, v_owner_auth, '범위사장', 'OWNER', true),
    (v_yday, v_store, v_yday_auth, '어제권한크루', 'CREW', true),
    (v_todayc, v_store, v_today_auth, '오늘권한크루', 'CREW', true),
    (v_future, v_store, v_future_auth, '앞날배정크루', 'CREW', true),
    (v_past, v_store, v_past_auth, '지난배정크루', 'CREW', true),
    (v_absent, v_store, v_absent_auth, '미근무크루', 'CREW', true),
    (v_owner_b, v_store_b, v_owner_b_auth, '다른점사장', 'OWNER', true);

  -- 오픈 권한 배정: 어제(미마감), 오늘, 사흘 뒤, 그제(마감됨), 오늘(미근무 처리)
  INSERT INTO public.shifts
    (store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at, is_open_shift, is_absent, absent_note)
  SELECT v_store, t.profile_id, t.d,
    (t.d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (t.d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    true, t.absent, CASE WHEN t.absent THEN '개인 사정' END
  FROM (VALUES
    (v_yday, v_d1, false), (v_todayc, v_today, false), (v_future, v_next, false),
    (v_past, v_d2, false), (v_absent, v_today, true)
  ) AS t(profile_id, d, absent);

  -- 영업일: 사흘 전·그제 마감, 어제는 열린 채 06:00 을 넘김, 오늘 행 없음. 다른 매장은 그제 마감 1행.
  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
     attendance_confirmed_at, closing_handover_memo, no_handover_issue, closed_by, closed_at)
  SELECT t.store_id, t.d, 'CLOSED', t.owner_id,
    (t.d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (t.d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (t.d::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul', t.memo, false, t.owner_id,
    (t.d::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul'
  FROM (VALUES
    (v_store, v_d3, v_owner, '사흘 전 전달사항'),
    (v_store, v_d2, v_owner, '그제 전달사항'),
    (v_store_b, v_d2, v_owner_b, '다른 매장 전달사항')
  ) AS t(store_id, d, owner_id, memo);

  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
  VALUES (v_store, v_d1, 'OPENED', v_yday,
    (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d1::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul');

  -- A. 어제 오픈 권한: 아직 열려 있는 어제 행 + 그 직전 마감(그제)
  v_dates := pg_temp.visible_operation_dates(v_yday_auth);
  ASSERT v_dates = ARRAY[v_d2, v_d1],
    format('A failed: crew of a still-open business date must see that row and its previous close, got %s', v_dates);

  -- B. 오늘 오픈 권한: 오늘 기준 직전 마감(그제)만. 어제의 OPENED 행은 본인 배정일이 아니다.
  v_dates := pg_temp.visible_operation_dates(v_today_auth);
  ASSERT v_dates = ARRAY[v_d2],
    format('B failed: crew with today''s open duty must see only the latest close before today, got %s', v_dates);

  -- C. 앞날 배정만: 0행
  v_dates := pg_temp.visible_operation_dates(v_future_auth);
  ASSERT v_dates IS NULL,
    format('C failed: crew with only a future open duty must see 0 operations, got %s', v_dates);

  -- D. 지난(마감된) 배정만: 0행
  v_dates := pg_temp.visible_operation_dates(v_past_auth);
  ASSERT v_dates IS NULL,
    format('D failed: crew with only a closed past open duty must see 0 operations, got %s', v_dates);

  -- E. 오늘 배정이 미근무 처리됨: 0행
  v_dates := pg_temp.visible_operation_dates(v_absent_auth);
  ASSERT v_dates IS NULL,
    format('E failed: absent open-duty crew must see 0 operations, got %s', v_dates);

  -- F. 어제를 마감하면 어제 권한 크루의 배정은 지난 배정이 되고, 오늘 권한 크루의 직전 마감은 어제로 바뀐다.
  UPDATE public.daily_operations
  SET status = 'CLOSED', attendance_confirmed_at = now(), closing_handover_memo = '어제 전달사항',
      closed_by = v_owner, closed_at = now()
  WHERE store_id = v_store AND business_date = v_d1;

  v_dates := pg_temp.visible_operation_dates(v_yday_auth);
  ASSERT v_dates IS NULL,
    format('F1 failed: once the business date is closed its open-duty crew must see 0 operations, got %s', v_dates);

  v_dates := pg_temp.visible_operation_dates(v_today_auth);
  ASSERT v_dates = ARRAY[v_d1],
    format('F2 failed: crew with today''s open duty must see the new latest close, got %s', v_dates);

  PERFORM set_config('request.jwt.claim.sub', v_today_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.daily_operations WHERE closing_handover_memo = '어제 전달사항';
  RESET ROLE;
  ASSERT v_n = 1, 'F3 failed: crew with today''s open duty must read the latest closing handover memo';

  -- G. 다른 매장 행은 어느 크루에게도 보이지 않는다(위 결과에 v_store_b 의 날짜가 섞이지 않았다).
  PERFORM set_config('request.jwt.claim.sub', v_today_auth::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.daily_operations WHERE store_id = v_store_b;
  RESET ROLE;
  ASSERT v_n = 0, 'G failed: crew sees another store''s operations';

  RAISE NOTICE 'ALL M1 CREW OPERATION READ SCOPE TESTS PASSED!';
END;
$$;

ROLLBACK;
