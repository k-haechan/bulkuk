-- ============================================================================
-- Bulkuk (벌컥) M1 기본 권한 점검 (PostgreSQL 17)
-- GitHub Issue #47: CI 부트스트랩에 Supabase 기본 권한 넣기
-- 빈 DB 에 ci_bootstrap.sql 과 전체 마이그레이션을 적용한 뒤 실행한다. 읽기만 한다.
--
-- Supabase 는 public 스키마에 기본 권한을 걸어 둔다. 새 테이블·함수에는 anon · authenticated ·
-- service_role 권한(ALL)이 자동으로 붙고, 막으려면 마이그레이션이 직접 회수해야 한다.
-- ci_bootstrap.sql 이 같은 기본 권한을 걸어 두므로, 여기서 남아 있는 권한을 그대로 읽으면
-- 회수를 빠뜨린 곳이 드러난다. 새 테이블·함수를 추가하고 회수를 빠뜨리면 이 파일이 실패한다.
--
--   A. 전제      부트스트랩의 기본 권한이 실제로 걸려 있다(없으면 아래 단언이 모두 헛통과한다)
--   B. anon      public 의 어떤 테이블에도 권한이 없다
--   C. 로그인    어떤 테이블에도 TRUNCATE · REFERENCES · TRIGGER 가 없다(TRUNCATE 는 RLS 를 거치지 않는다).
--                서버 전용 쓰기 테이블 9개는 SELECT 만, invite_code_attempts 는 아무 권한도 없다
--   D. 함수      anon 은 SECURITY DEFINER 함수를 하나도 실행할 수 없다.
--                authenticated 가 실행할 수 있는 SECURITY DEFINER 함수는 정해진 6개뿐이다
-- ============================================================================

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_n integer;
  v_list text;
  v_privs text[] := ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
  v_server_write_tables text[] := ARRAY[
    'profiles', 'employee_pay_profiles', 'employee_pay_terms', 'invite_codes', 'shifts',
    'daily_operations', 'attendance_logs', 'payroll_runs', 'payroll_snapshots'
  ];
  -- 로그인 세션이 직접 부르는 SECURITY DEFINER 함수. RLS 헬퍼 4개와 세션 기반 RPC 2개다.
  v_session_functions text[] := ARRAY[
    'can_crew_read_operation', 'current_profile_id', 'current_store_id', 'current_user_role',
    'redeem_invite_code', 'request_shift_change'
  ];
BEGIN
  -- --------------------------------------------------------------------------
  -- A. 전제: 기본 권한이 걸려 있다
  -- --------------------------------------------------------------------------
  SELECT count(*) INTO v_n
  FROM pg_default_acl AS d
  JOIN pg_namespace AS n ON n.oid = d.defaclnamespace
  WHERE n.nspname = 'public'
    AND d.defaclobjtype IN ('r', 'f', 'S');
  ASSERT v_n = 3,
    format('A1 failed: expected default privileges for tables, functions and sequences in public, got %s', v_n);

  -- 회수하지 않은 테이블에는 기본 권한이 그대로 남아 있어야 한다(로그인 세션이 직접 쓰는 테이블).
  ASSERT has_table_privilege('authenticated', 'public.supply_requests', 'INSERT')
     AND has_table_privilege('authenticated', 'public.support_inquiries', 'UPDATE')
     AND has_table_privilege('service_role', 'public.shifts', 'INSERT'),
    'A2 failed: default table privileges are not in effect, so every check below would pass vacuously';

  -- --------------------------------------------------------------------------
  -- B. anon 은 어떤 테이블에도 권한이 없다
  -- --------------------------------------------------------------------------
  SELECT string_agg(format('%s:%s', c.relname, p.priv), ', ' ORDER BY c.relname, p.priv) INTO v_list
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  CROSS JOIN unnest(v_privs) AS p(priv)
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p', 'v', 'm')
    AND has_table_privilege('anon', c.oid, p.priv);
  ASSERT v_list IS NULL, format('B1 failed: anon holds table privileges: %s', v_list);

  -- --------------------------------------------------------------------------
  -- C. 로그인 세션(authenticated)
  -- --------------------------------------------------------------------------
  SELECT string_agg(format('%s:%s', c.relname, p.priv), ', ' ORDER BY c.relname, p.priv) INTO v_list
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  CROSS JOIN unnest(ARRAY['TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p(priv)
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND has_table_privilege('authenticated', c.oid, p.priv);
  ASSERT v_list IS NULL,
    format('C1 failed: authenticated holds TRUNCATE / REFERENCES / TRIGGER: %s', v_list);

  SELECT string_agg(format('%s:%s', t.name, p.priv), ', ' ORDER BY t.name, p.priv) INTO v_list
  FROM unnest(v_server_write_tables) AS t(name)
  CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p(priv)
  WHERE has_table_privilege('authenticated', format('public.%I', t.name), p.priv);
  ASSERT v_list IS NULL,
    format('C2 failed: authenticated can write server-only tables directly: %s', v_list);

  SELECT count(*) INTO v_n
  FROM unnest(v_server_write_tables) AS t(name)
  WHERE has_table_privilege('authenticated', format('public.%I', t.name), 'SELECT');
  ASSERT v_n = 9, format('C3 failed: authenticated must keep SELECT on the 9 server-only tables, got %s', v_n);

  SELECT string_agg(p.priv, ', ' ORDER BY p.priv) INTO v_list
  FROM unnest(v_privs) AS p(priv)
  WHERE has_table_privilege('authenticated', 'public.invite_code_attempts', p.priv);
  ASSERT v_list IS NULL, format('C4 failed: authenticated holds privileges on invite_code_attempts: %s', v_list);

  -- 새 테이블을 추가하면 이 목록(서버 전용 9 + 시도 제한 1 + 세션 직접 쓰기 5)에 넣을 곳을 정해야 한다.
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO v_list
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname <> ALL (v_server_write_tables)
    AND c.relname NOT IN (
      'invite_code_attempts', 'stores', 'support_inquiries', 'recipes', 'operation_manuals', 'supply_requests'
    );
  ASSERT v_list IS NULL,
    format('C5 failed: public table(s) not classified in this privilege audit: %s', v_list);

  -- --------------------------------------------------------------------------
  -- D. SECURITY DEFINER 함수 실행 권한
  -- --------------------------------------------------------------------------
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_list
  FROM pg_proc AS p
  JOIN pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prosecdef
    AND has_function_privilege('anon', p.oid, 'EXECUTE');
  ASSERT v_list IS NULL, format('D1 failed: anon can execute SECURITY DEFINER function(s): %s', v_list);

  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_list
  FROM pg_proc AS p
  JOIN pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prosecdef
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND p.proname <> ALL (v_session_functions);
  ASSERT v_list IS NULL,
    format('D2 failed: authenticated can execute server-only SECURITY DEFINER function(s): %s', v_list);

  SELECT count(DISTINCT p.proname) INTO v_n
  FROM pg_proc AS p
  JOIN pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prosecdef
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND p.proname = ANY (v_session_functions);
  ASSERT v_n = 6, format('D3 failed: authenticated must keep EXECUTE on the 6 session functions, got %s', v_n);

  -- 서버 전용 함수는 service_role 로는 실행할 수 있어야 한다(회수만 하고 부여를 빠뜨린 경우).
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_list
  FROM pg_proc AS p
  JOIN pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prosecdef
    AND p.proname NOT LIKE '\_%'
    AND p.proname <> ALL (v_session_functions)
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE');
  ASSERT v_list IS NULL,
    format('D4 failed: service_role cannot execute server-only RPC(s): %s', v_list);

  RAISE NOTICE 'ALL M1 DEFAULT PRIVILEGE AUDIT TESTS PASSED!';
END;
$$;
