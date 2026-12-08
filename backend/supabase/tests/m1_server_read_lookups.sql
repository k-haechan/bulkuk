-- ============================================================================
-- Bulkuk (벌컥) M1 서버 전용 읽기 조회 회귀 테스트 (GitHub Issue #33 · H-1 / H-2)
-- 마이그레이션이 적용된 DB에서 실행하며 ROLLBACK 으로 흔적을 남기지 않는다.
-- 검증 항목:
--   1. 반환 컬럼 계약: 금액 · 연락처 · 계좌 · 마감 메모 · 체크리스트 · 담당자 미포함
--   2. get_staff_break_defaults: MANAGER 가 다른 직원의 기본 휴게시간을 받는다 (H-1)
--   3. get_staff_break_defaults: 역할 · 퇴사자 · 타 매장 격리
--   4. get_store_operation_states: CREW 가 마감된 영업일 상태를 받는다 (H-2)
--   5. get_store_operation_states: 기간 밖 OPENED 영업일 포함, 타 매장 격리, 입력 검증
--   6. authenticated / anon 세션은 두 함수를 실행할 수 없다 (42501)
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_store_id uuid := 'f1f1f1f1-f1f1-f1f1-f1f1-f1f1f1f1f101';
  v_other_store_id uuid := 'f1f1f1f1-f1f1-f1f1-f1f1-f1f1f1f1f102';
  v_owner_auth uuid := 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f201';
  v_mgr_auth uuid := 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f202';
  v_crew_auth uuid := 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f203';
  v_retired_auth uuid := 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f204';
  v_other_owner_auth uuid := 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f205';
  v_owner_id uuid := 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f301';
  v_mgr_id uuid := 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f302';
  v_crew_id uuid := 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f303';
  v_retired_id uuid := 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f304';
  v_other_owner_id uuid := 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f305';
  v_other_crew_id uuid := 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f306';
  v_closed_op_id uuid;
  v_open_op_id uuid;
  v_other_op_id uuid;
  v_names text[];
  v_closed_op_ids uuid[];
  v_count integer;
  v_break integer;
  v_status public.operation_status;
  v_err text;
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture: 매장 2곳, 사장 · 매니저(월급) · 크루(시급) · 퇴사 크루, 타 매장 사장 · 크루
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'lookup-owner@test.local'),
    (v_mgr_auth, 'lookup-mgr@test.local'),
    (v_crew_auth, 'lookup-crew@test.local'),
    (v_retired_auth, 'lookup-retired@test.local'),
    (v_other_owner_auth, 'lookup-other-owner@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store_id, '조회테스트점', 37.5085, 127.1095, 40),
    (v_other_store_id, '조회테스트 타매장', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner_id, v_store_id, v_owner_auth, '조회사장', 'OWNER', true),
    (v_mgr_id, v_store_id, v_mgr_auth, '조회매니저', 'MANAGER', true),
    (v_crew_id, v_store_id, v_crew_auth, '조회크루', 'CREW', true),
    (v_retired_id, v_store_id, v_retired_auth, '조회퇴사크루', 'CREW', false),
    (v_other_owner_id, v_other_store_id, v_other_owner_auth, '타매장사장', 'OWNER', true),
    (v_other_crew_id, v_other_store_id, NULL, '타매장크루', 'CREW', true);

  INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on, phone, bank_account) VALUES
    (v_owner_id, v_store_id, DATE '2026-10-01', NULL, NULL),
    (v_mgr_id, v_store_id, DATE '2026-10-01', '010-0000-0002', '테스트은행 000-02'),
    (v_crew_id, v_store_id, DATE '2026-10-01', '010-0000-0003', '테스트은행 000-03'),
    (v_other_crew_id, v_other_store_id, DATE '2026-10-01', NULL, NULL);

  INSERT INTO public.employee_pay_terms (
    profile_id, store_id, effective_from, pay_type, hourly_wage, monthly_salary, rounding_unit, default_break_minutes
  ) VALUES
    -- 규약상 OWNER 는 급여 조건을 갖지 않지만, 행이 생겨도 조회에서 빠지는지 확인한다.
    (v_owner_id, v_store_id, DATE '2026-10-01', 'HOURLY', 99000, NULL, 10, 15),
    (v_mgr_id, v_store_id, DATE '2026-10-01', 'MONTHLY', NULL, 2800000, 10, 0),
    (v_crew_id, v_store_id, DATE '2026-10-01', 'HOURLY', 12000, NULL, 10, 30),
    (v_crew_id, v_store_id, DATE '2026-11-15', 'HOURLY', 13000, NULL, 10, 45),
    (v_other_crew_id, v_other_store_id, DATE '2026-10-01', 'HOURLY', 11000, NULL, 10, 20);

  INSERT INTO public.daily_operations (
    store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
    attendance_confirmed_at, closing_handover_memo, no_handover_issue, closed_by, closed_at
  )
  VALUES (
    v_store_id, DATE '2026-11-10', 'CLOSED', v_owner_id, TIMESTAMPTZ '2026-11-10 17:00:00+09',
    TIMESTAMPTZ '2026-11-10 17:00:00+09', TIMESTAMPTZ '2026-11-11 02:00:00+09',
    '크루에게 보이면 안 되는 마감 메모', false, v_mgr_id, TIMESTAMPTZ '2026-11-11 02:00:00+09'
  )
  RETURNING id INTO v_closed_op_id;

  INSERT INTO public.daily_operations (
    store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at
  )
  VALUES (
    v_store_id, DATE '2026-12-05', 'OPENED', v_mgr_id, TIMESTAMPTZ '2026-12-05 17:00:00+09',
    TIMESTAMPTZ '2026-12-05 17:00:00+09'
  )
  RETURNING id INTO v_open_op_id;

  INSERT INTO public.daily_operations (
    store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
    attendance_confirmed_at, no_handover_issue, closed_by, closed_at
  )
  VALUES (
    v_other_store_id, DATE '2026-11-10', 'CLOSED', v_other_owner_id, TIMESTAMPTZ '2026-11-10 17:00:00+09',
    TIMESTAMPTZ '2026-11-10 17:00:00+09', TIMESTAMPTZ '2026-11-11 02:00:00+09',
    true, v_other_owner_id, TIMESTAMPTZ '2026-11-11 02:00:00+09'
  )
  RETURNING id INTO v_other_op_id;

  INSERT INTO public.attendance_logs (
    store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes, status
  )
  VALUES (
    v_store_id, DATE '2026-11-10', v_closed_op_id, v_crew_id,
    TIMESTAMPTZ '2026-11-10 17:00:00+09', TIMESTAMPTZ '2026-11-11 01:00:00+09', 30, 'NORMAL'
  );

  -- --------------------------------------------------------------------------
  -- Test 1: 반환 컬럼 계약 (새 컬럼을 싣는 변경은 이 단언을 함께 고쳐야 한다)
  -- --------------------------------------------------------------------------
  SELECT proargnames INTO v_names
  FROM pg_proc
  WHERE oid = 'public.get_staff_break_defaults(uuid)'::regprocedure;
  ASSERT v_names = ARRAY[
      'p_actor_auth_user_id', 'profile_id', 'effective_from', 'pay_type', 'default_break_minutes'
    ],
    format('Test 1a failed: unexpected get_staff_break_defaults columns %s', v_names::text);

  SELECT proargnames INTO v_names
  FROM pg_proc
  WHERE oid = 'public.get_store_operation_states(uuid, date, date)'::regprocedure;
  ASSERT v_names = ARRAY[
      'p_actor_auth_user_id', 'p_from', 'p_to', 'id', 'business_date', 'status', 'opened_at', 'closed_at'
    ],
    format('Test 1b failed: unexpected get_store_operation_states columns %s', v_names::text);

  -- 이후 호출은 앱 서버와 같은 service_role 권한으로 수행한다.
  SET LOCAL ROLE service_role;

  -- --------------------------------------------------------------------------
  -- Test 2: MANAGER 가 다른 직원의 급여 형태 · 기본 휴게시간을 받는다 (H-1)
  -- --------------------------------------------------------------------------
  SELECT COUNT(*) INTO v_count FROM public.get_staff_break_defaults(v_mgr_auth);
  ASSERT v_count = 3,
    format('Test 2a failed: MANAGER should get 3 same-store non-owner terms, got %s', v_count);

  SELECT t.default_break_minutes INTO v_break
  FROM public.get_staff_break_defaults(v_mgr_auth) AS t
  WHERE t.profile_id = v_crew_id AND t.effective_from <= DATE '2026-11-10'
  ORDER BY t.effective_from DESC
  LIMIT 1;
  ASSERT v_break = 30,
    format('Test 2b failed: crew default break on 2026-11-10 should be 30, got %s', v_break);

  SELECT t.default_break_minutes INTO v_break
  FROM public.get_staff_break_defaults(v_mgr_auth) AS t
  WHERE t.profile_id = v_crew_id AND t.effective_from <= DATE '2026-11-20'
  ORDER BY t.effective_from DESC
  LIMIT 1;
  ASSERT v_break = 45,
    format('Test 2c failed: crew default break on 2026-11-20 should be 45, got %s', v_break);

  SELECT COUNT(*) INTO v_count FROM public.get_staff_break_defaults(v_owner_auth);
  ASSERT v_count = 3,
    format('Test 2d failed: OWNER should get 3 same-store non-owner terms, got %s', v_count);

  -- --------------------------------------------------------------------------
  -- Test 3: 역할 · 퇴사자 · 타 매장 격리
  -- --------------------------------------------------------------------------
  SELECT COUNT(*) INTO v_count
  FROM public.get_staff_break_defaults(v_mgr_auth) AS t
  WHERE t.profile_id IN (v_owner_id, v_other_crew_id);
  ASSERT v_count = 0,
    format('Test 3a failed: OWNER and other-store terms must be excluded, got %s', v_count);

  SELECT COUNT(*) INTO v_count FROM public.get_staff_break_defaults(v_other_owner_auth);
  ASSERT v_count = 1,
    format('Test 3b failed: other-store OWNER should only get own-store terms, got %s', v_count);

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_staff_break_defaults(v_crew_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'FORBIDDEN_ROLE',
    format('Test 3c failed: CREW should get FORBIDDEN_ROLE, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_staff_break_defaults(v_retired_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INACTIVE_PROFILE',
    format('Test 3d failed: inactive profile should get INACTIVE_PROFILE, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_staff_break_defaults(NULL);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INACTIVE_PROFILE',
    format('Test 3e failed: NULL actor should get INACTIVE_PROFILE, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- --------------------------------------------------------------------------
  -- Test 4: CREW 가 마감된 영업일 상태를 받아 본인 근태가 급여 인정 대상임을 알 수 있다 (H-2)
  -- --------------------------------------------------------------------------
  SELECT o.status INTO v_status
  FROM public.get_store_operation_states(v_crew_auth, DATE '2026-11-01', DATE '2026-11-30') AS o
  WHERE o.id = v_closed_op_id;
  ASSERT v_status = 'CLOSED',
    format('Test 4a failed: CREW should see the CLOSED operation state, got %s', COALESCE(v_status::text, 'NO_ROW'));

  SELECT array_agg(o.id) INTO v_closed_op_ids
  FROM public.get_store_operation_states(v_crew_auth, DATE '2026-11-01', DATE '2026-11-30') AS o
  WHERE o.status = 'CLOSED';

  -- --------------------------------------------------------------------------
  -- Test 5: 기간 밖 OPENED 포함, 타 매장 격리, 입력 검증
  -- --------------------------------------------------------------------------
  SELECT COUNT(*) INTO v_count
  FROM public.get_store_operation_states(v_crew_auth, DATE '2026-11-01', DATE '2026-11-30');
  ASSERT v_count = 2,
    format('Test 5a failed: expected in-range CLOSED + out-of-range OPENED = 2 rows, got %s', v_count);

  SELECT o.status INTO v_status
  FROM public.get_store_operation_states(v_crew_auth, DATE '2026-11-01', DATE '2026-11-30') AS o
  WHERE o.id = v_open_op_id;
  ASSERT v_status = 'OPENED',
    format('Test 5b failed: the currently OPENED operation must be returned regardless of range, got %s', COALESCE(v_status::text, 'NO_ROW'));

  SELECT COUNT(*) INTO v_count
  FROM public.get_store_operation_states(v_crew_auth, DATE '2026-11-01', DATE '2026-12-31') AS o
  WHERE o.id = v_other_op_id;
  ASSERT v_count = 0,
    format('Test 5c failed: other-store operations must be excluded, got %s', v_count);

  SELECT COUNT(*) INTO v_count
  FROM public.get_store_operation_states(v_other_owner_auth, DATE '2026-11-01', DATE '2026-12-31');
  ASSERT v_count = 1,
    format('Test 5d failed: other-store OWNER should only get own-store operations, got %s', v_count);

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_store_operation_states(v_crew_auth, DATE '2026-11-30', DATE '2026-11-01');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INVALID_DATE_RANGE',
    format('Test 5e failed: reversed range should get INVALID_DATE_RANGE, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_store_operation_states(v_retired_auth, DATE '2026-11-01', DATE '2026-11-30');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INACTIVE_PROFILE',
    format('Test 5f failed: inactive profile should get INACTIVE_PROFILE, got %s', COALESCE(v_err, 'NO_ERROR'));

  RESET ROLE;

  -- Test 4b: 내 급여 화면의 인정 조건과 같은 식 (출퇴근 완료 + 연결된 영업일이 CLOSED).
  -- 근태 테이블은 앱에서 세션으로 읽으므로, 여기서는 테스트 소유자 권한으로 대조한다.
  SELECT COUNT(*) INTO v_count
  FROM public.attendance_logs AS a
  WHERE a.store_id = v_store_id
    AND a.profile_id = v_crew_id
    AND a.business_date BETWEEN DATE '2026-11-01' AND DATE '2026-11-30'
    AND a.clock_in_at IS NOT NULL
    AND a.clock_out_at IS NOT NULL
    AND a.operation_id = ANY (v_closed_op_ids);
  ASSERT v_count = 1,
    format('Test 4b failed: crew attendance on a CLOSED day should qualify, got %s', v_count);

  -- --------------------------------------------------------------------------
  -- Test 6: 세션 역할은 두 함수를 실행할 수 없다
  -- --------------------------------------------------------------------------
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claim.sub = 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f201';

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_staff_break_defaults(v_owner_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('Test 6a failed: authenticated must not execute get_staff_break_defaults, got %s', COALESCE(v_err, 'NONE'));

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_store_operation_states(v_owner_auth, DATE '2026-11-01', DATE '2026-11-30');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('Test 6b failed: authenticated must not execute get_store_operation_states, got %s', COALESCE(v_err, 'NONE'));

  RESET ROLE;
  SET LOCAL ROLE anon;

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_staff_break_defaults(v_owner_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('Test 6c failed: anon must not execute get_staff_break_defaults, got %s', COALESCE(v_err, 'NONE'));

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_store_operation_states(v_owner_auth, DATE '2026-11-01', DATE '2026-11-30');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('Test 6d failed: anon must not execute get_store_operation_states, got %s', COALESCE(v_err, 'NONE'));

  RESET ROLE;

  RAISE NOTICE 'ALL M1 SERVER READ LOOKUP TESTS PASSED!';
END;
$$;

ROLLBACK;
