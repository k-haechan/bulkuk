-- ============================================================================
-- Bulkuk (벌컥) M1 급여 확정 월 서버 전용 읽기 조회 회귀 테스트 (GitHub Issue #64 · ADR-0027)
-- 마이그레이션이 적용된 DB에서 실행하며 ROLLBACK 으로 흔적을 남기지 않는다.
-- 검증 항목:
--   1. 반환 컬럼 계약: year_month 하나. 확정자 · 확정 시각 · 금액 · 근무 시간 미포함
--   2. OWNER 와 MANAGER 가 소속 매장의 확정 월을 같은 결과로 받는다
--   3. 타 매장 격리: 다른 매장의 확정 월은 섞이지 않고, 타 매장 사장은 자기 매장 것만 받는다
--   4. CREW · 퇴사자 · NULL 호출자 차단
--   5. authenticated / anon 세션은 함수를 실행할 수 없다 (42501)
--   6. payroll_runs 의 RLS 는 그대로다: MANAGER 세션이 테이블을 직접 읽으면 0행
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

-- Supabase 는 public 테이블의 SELECT 를 authenticated 에 기본 부여한다. 빈 PostgreSQL 에는 그
-- 부여가 없으므로 Test 6 이 테이블 권한이 아니라 RLS 정책을 검증하도록 여기서 준다 (ROLLBACK 됨).
GRANT SELECT ON public.payroll_runs TO authenticated;

DO $$
DECLARE
  v_store_id uuid := 'c7c7c7c7-c7c7-c7c7-c7c7-c7c7c7c7c701';
  v_other_store_id uuid := 'c7c7c7c7-c7c7-c7c7-c7c7-c7c7c7c7c702';
  v_owner_auth uuid := 'c8c8c8c8-c8c8-c8c8-c8c8-c8c8c8c8c801';
  v_mgr_auth uuid := 'c8c8c8c8-c8c8-c8c8-c8c8-c8c8c8c8c802';
  v_crew_auth uuid := 'c8c8c8c8-c8c8-c8c8-c8c8-c8c8c8c8c803';
  v_retired_mgr_auth uuid := 'c8c8c8c8-c8c8-c8c8-c8c8-c8c8c8c8c804';
  v_other_owner_auth uuid := 'c8c8c8c8-c8c8-c8c8-c8c8-c8c8c8c8c805';
  v_other_mgr_auth uuid := 'c8c8c8c8-c8c8-c8c8-c8c8-c8c8c8c8c806';
  v_owner_id uuid := 'c9c9c9c9-c9c9-c9c9-c9c9-c9c9c9c9c901';
  v_mgr_id uuid := 'c9c9c9c9-c9c9-c9c9-c9c9-c9c9c9c9c902';
  v_crew_id uuid := 'c9c9c9c9-c9c9-c9c9-c9c9-c9c9c9c9c903';
  v_retired_mgr_id uuid := 'c9c9c9c9-c9c9-c9c9-c9c9-c9c9c9c9c904';
  v_other_owner_id uuid := 'c9c9c9c9-c9c9-c9c9-c9c9-c9c9c9c9c905';
  v_other_mgr_id uuid := 'c9c9c9c9-c9c9-c9c9-c9c9-c9c9c9c9c906';
  v_names text[];
  v_types text;
  v_months text[];
  v_count integer;
  v_err text;
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture: 매장 2곳. 이 매장은 2026-09 · 2026-10 확정, 타 매장은 2026-11 확정.
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'months-owner@test.local'),
    (v_mgr_auth, 'months-mgr@test.local'),
    (v_crew_auth, 'months-crew@test.local'),
    (v_retired_mgr_auth, 'months-retired-mgr@test.local'),
    (v_other_owner_auth, 'months-other-owner@test.local'),
    (v_other_mgr_auth, 'months-other-mgr@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store_id, '확정월테스트점', 37.5085, 127.1095, 40),
    (v_other_store_id, '확정월테스트 타매장', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner_id, v_store_id, v_owner_auth, '확정월사장', 'OWNER', true),
    (v_mgr_id, v_store_id, v_mgr_auth, '확정월매니저', 'MANAGER', true),
    (v_crew_id, v_store_id, v_crew_auth, '확정월크루', 'CREW', true),
    (v_retired_mgr_id, v_store_id, v_retired_mgr_auth, '확정월퇴사매니저', 'MANAGER', false),
    (v_other_owner_id, v_other_store_id, v_other_owner_auth, '타매장사장', 'OWNER', true),
    (v_other_mgr_id, v_other_store_id, v_other_mgr_auth, '타매장매니저', 'MANAGER', true);

  INSERT INTO public.payroll_runs (store_id, year_month, confirmed_by) VALUES
    (v_store_id, '2026-10', v_owner_id),
    (v_store_id, '2026-09', v_owner_id),
    (v_other_store_id, '2026-11', v_other_owner_id);

  -- --------------------------------------------------------------------------
  -- Test 1: 반환 컬럼 계약 (새 컬럼을 싣는 변경은 이 단언을 함께 고쳐야 한다)
  -- --------------------------------------------------------------------------
  SELECT proargnames, pg_get_function_result(oid) INTO v_names, v_types
  FROM pg_proc
  WHERE oid = 'public.get_confirmed_payroll_months(uuid)'::regprocedure;
  ASSERT v_names = ARRAY['p_actor_auth_user_id', 'year_month'],
    format('Test 1a failed: unexpected get_confirmed_payroll_months columns %s', v_names::text);
  ASSERT v_types = 'TABLE(year_month text)',
    format('Test 1b failed: the lookup must return only a text year_month, got %s', v_types);

  -- 이후 호출은 앱 서버와 같은 service_role 권한으로 수행한다.
  SET LOCAL ROLE service_role;

  -- --------------------------------------------------------------------------
  -- Test 2: OWNER 와 MANAGER 가 소속 매장의 확정 월을 받는다
  -- --------------------------------------------------------------------------
  SELECT array_agg(m.year_month ORDER BY m.year_month) INTO v_months
  FROM public.get_confirmed_payroll_months(v_mgr_auth) AS m;
  ASSERT v_months = ARRAY['2026-09', '2026-10'],
    format('Test 2a failed: MANAGER should get the store''s confirmed months, got %s', v_months::text);

  SELECT array_agg(m.year_month ORDER BY m.year_month) INTO v_months
  FROM public.get_confirmed_payroll_months(v_owner_auth) AS m;
  ASSERT v_months = ARRAY['2026-09', '2026-10'],
    format('Test 2b failed: OWNER should get the same confirmed months, got %s', v_months::text);

  -- --------------------------------------------------------------------------
  -- Test 3: 타 매장 격리
  -- --------------------------------------------------------------------------
  SELECT COUNT(*) INTO v_count
  FROM public.get_confirmed_payroll_months(v_mgr_auth) AS m
  WHERE m.year_month = '2026-11';
  ASSERT v_count = 0,
    format('Test 3a failed: another store''s confirmed month must not leak, got %s', v_count);

  SELECT array_agg(m.year_month ORDER BY m.year_month) INTO v_months
  FROM public.get_confirmed_payroll_months(v_other_mgr_auth) AS m;
  ASSERT v_months = ARRAY['2026-11'],
    format('Test 3b failed: other-store MANAGER should only get own-store months, got %s', v_months::text);

  SELECT array_agg(m.year_month ORDER BY m.year_month) INTO v_months
  FROM public.get_confirmed_payroll_months(v_other_owner_auth) AS m;
  ASSERT v_months = ARRAY['2026-11'],
    format('Test 3c failed: other-store OWNER should only get own-store months, got %s', v_months::text);

  -- --------------------------------------------------------------------------
  -- Test 4: CREW · 퇴사자 · NULL 호출자 차단
  -- --------------------------------------------------------------------------
  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_confirmed_payroll_months(v_crew_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'FORBIDDEN_ROLE',
    format('Test 4a failed: CREW should get FORBIDDEN_ROLE, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_confirmed_payroll_months(v_retired_mgr_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INACTIVE_PROFILE',
    format('Test 4b failed: a retired MANAGER should get INACTIVE_PROFILE, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_confirmed_payroll_months(NULL);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INACTIVE_PROFILE',
    format('Test 4c failed: NULL actor should get INACTIVE_PROFILE, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- 프로필에 연결되지 않은 인증 사용자
  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_confirmed_payroll_months('c8c8c8c8-c8c8-c8c8-c8c8-c8c8c8c8c8ff');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INACTIVE_PROFILE',
    format('Test 4d failed: an unknown actor should get INACTIVE_PROFILE, got %s', COALESCE(v_err, 'NO_ERROR'));

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- Test 5: 세션 역할은 함수를 실행할 수 없다
  -- --------------------------------------------------------------------------
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_mgr_auth::text, true);

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_confirmed_payroll_months(v_mgr_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('Test 5a failed: authenticated must not execute get_confirmed_payroll_months, got %s', COALESCE(v_err, 'NONE'));

  -- --------------------------------------------------------------------------
  -- Test 6: payroll_runs 의 RLS 는 OWNER 전용 그대로다 (MANAGER 세션 직접 조회 0행)
  -- --------------------------------------------------------------------------
  SELECT COUNT(*) INTO v_count FROM public.payroll_runs;
  ASSERT v_count = 0,
    format('Test 6a failed: a MANAGER session must still read 0 payroll_runs rows, got %s', v_count);

  RESET ROLE;
  SET LOCAL ROLE anon;

  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_confirmed_payroll_months(v_mgr_auth);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('Test 5b failed: anon must not execute get_confirmed_payroll_months, got %s', COALESCE(v_err, 'NONE'));

  RESET ROLE;

  RAISE NOTICE 'ALL M1 CONFIRMED PAYROLL MONTHS LOOKUP TESTS PASSED!';
END;
$$;

ROLLBACK;
