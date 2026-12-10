-- ============================================================================
-- Bulkuk (벌컥) M1 직원 이름 수정 회귀 테스트 (PostgreSQL 17)
-- 대상 마이그레이션: 20261214000100_m1_staff_name_edit.sql (GitHub Issue #63 결정 9)
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. 사장은 같은 매장 직원(재직·퇴사)의 이름을 앞뒤 공백을 뺀 1~20자로 고친다
--   B. 매니저·크루·퇴사한 사장·다른 매장 사장은 고칠 수 없고, 사장 프로필은 대상이 아니다
--   C. 확정 급여 기록은 이름을 담지 않으므로 그대로 남는다
--   D. service_role 전용 실행 권한, SECURITY DEFINER, search_path 고정
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa6301';
  v_other_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa6302';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6301';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6302';
  v_crew_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6303';
  v_former_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6304';
  v_other_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6305';
  v_owner_id uuid;
  v_mgr_id uuid;
  v_crew_id uuid;
  v_retired_id uuid;
  v_today date := public.kst_business_date(now());
  v_started date := public.kst_business_date(now()) - 400;
  v_ym char(7);
  v_res jsonb;
  v_err text;
  v_before jsonb;
  v_case record;
  v_fn text := 'public.update_staff_name(uuid, uuid, text)';
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i63-owner@test.local'),
    (v_mgr_auth, 'i63-mgr@test.local'),
    (v_crew_auth, 'i63-crew@test.local'),
    (v_former_owner_auth, 'i63-former-owner@test.local'),
    (v_other_owner_auth, 'i63-other-owner@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m) VALUES
    (v_store_id, '이름수정테스트점', 37.5085, 127.1095, 40),
    (v_other_store_id, '이름수정다른점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '이름사장', 'OWNER', true)
  RETURNING id INTO v_owner_id;

  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active) VALUES
    (v_store_id, v_former_owner_auth, '이전사장', 'OWNER', false),
    (v_other_store_id, v_other_owner_auth, '다른점사장', 'OWNER', true);

  v_res := public.create_staff_profile(
    v_owner_auth, '이름매니저', 'MANAGER', 'MONTHLY', NULL, 2000000, v_started
  );
  v_mgr_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_mgr_auth WHERE id = v_mgr_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '김크루', 'CREW', 'HOURLY', 10000, NULL, v_started
  );
  v_crew_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew_auth WHERE id = v_crew_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '퇴사크루', 'CREW', 'HOURLY', 10000, NULL, v_started
  );
  v_retired_id := (v_res ->> 'profile_id')::uuid;
  PERFORM public.deactivate_staff(v_owner_auth, v_retired_id, v_today);

  -- ==========================================================================
  -- A. 사장이 고친다
  -- ==========================================================================
  -- A1. 앞뒤 공백을 빼고 저장하며, 역할·재직 여부는 그대로다.
  v_res := public.update_staff_name(v_owner_auth, v_crew_id, '  김크루정  ');
  ASSERT v_res ->> 'name' = '김크루정',
    format('A1 failed: the trimmed name must be returned, got %s', v_res);
  ASSERT (SELECT name || '|' || role || '|' || is_active FROM public.profiles WHERE id = v_crew_id)
         = '김크루정|CREW|true',
    'A1 failed: only the name may change';

  -- A2. 퇴사 처리된 직원도 고칠 수 있고, 퇴사 상태는 그대로다.
  PERFORM public.update_staff_name(v_owner_auth, v_retired_id, '박퇴사');
  ASSERT (SELECT name || '|' || is_active FROM public.profiles WHERE id = v_retired_id) = '박퇴사|false',
    'A2 failed: a deactivated staff member keeps is_active = false after the rename';

  -- A3. 20자는 받는다(등록과 같은 한도).
  PERFORM public.update_staff_name(v_owner_auth, v_crew_id, repeat('가', 20));
  ASSERT (SELECT name FROM public.profiles WHERE id = v_crew_id) = repeat('가', 20),
    'A3 failed: a 20-character name must be accepted';
  PERFORM public.update_staff_name(v_owner_auth, v_crew_id, '김크루정');

  -- A4. 빈 이름·공백뿐인 이름·21자 이름은 INVALID_STAFF_NAME 으로 거부하고 이름을 그대로 둔다.
  FOR v_case IN
    SELECT * FROM (VALUES ('empty', ''), ('spaces', '   '), ('null', NULL), ('21 chars', repeat('가', 21))) AS t(label, input)
  LOOP
    v_err := NULL;
    BEGIN
      PERFORM public.update_staff_name(v_owner_auth, v_crew_id, v_case.input);
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
    END;
    ASSERT v_err = 'INVALID_STAFF_NAME',
      format('A4 failed (%s): expected INVALID_STAFF_NAME, got %s', v_case.label, COALESCE(v_err, 'NO_ERROR'));
  END LOOP;
  ASSERT (SELECT name FROM public.profiles WHERE id = v_crew_id) = '김크루정',
    'A4 failed: a rejected name must not change the stored name';

  -- ==========================================================================
  -- B. 고칠 수 없는 경우
  -- ==========================================================================
  FOR v_case IN
    SELECT * FROM (VALUES
      ('manager', v_mgr_auth, v_crew_id, 'FORBIDDEN_ROLE'),
      ('crew', v_crew_auth, v_crew_id, 'FORBIDDEN_ROLE'),
      ('deactivated owner', v_former_owner_auth, v_crew_id, 'INACTIVE_PROFILE'),
      ('other store owner', v_other_owner_auth, v_crew_id, 'STAFF_NOT_FOUND'),
      ('owner profile as target', v_owner_auth, v_owner_id, 'STAFF_NOT_FOUND')
    ) AS t(label, actor, target, expected)
  LOOP
    v_err := NULL;
    BEGIN
      PERFORM public.update_staff_name(v_case.actor, v_case.target, '바뀐이름');
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
    END;
    ASSERT v_err = v_case.expected,
      format('B failed (%s): expected %s, got %s', v_case.label, v_case.expected, COALESCE(v_err, 'NO_ERROR'));
  END LOOP;
  ASSERT (SELECT name FROM public.profiles WHERE id = v_crew_id) = '김크루정'
     AND (SELECT name FROM public.profiles WHERE id = v_owner_id) = '이름사장',
    'B failed: a rejected caller must not change any name';

  -- ==========================================================================
  -- C. 확정 급여 기록
  -- ==========================================================================
  -- 두 달 전을 확정한 뒤 매니저 이름을 고친다. 스냅샷 행은 이름 대신 profile_id 를 담으므로
  -- 한 글자도 바뀌지 않고, 확정 급여 화면은 profile_id 로 읽은 새 이름을 보여 준다.
  v_ym := to_char(date_trunc('month', v_today) - interval '2 months', 'YYYY-MM');
  v_res := public.confirm_payroll(v_owner_auth, v_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean, format('C failed: confirm_payroll fixture must succeed, got %s', v_res);

  SELECT to_jsonb(s) INTO v_before
  FROM public.payroll_snapshots AS s
  WHERE s.profile_id = v_mgr_id AND s.year_month = v_ym;
  ASSERT v_before IS NOT NULL, 'C failed: the manager must have a confirmed snapshot';

  PERFORM public.update_staff_name(v_owner_auth, v_mgr_id, '이름매니저정');

  ASSERT (SELECT to_jsonb(s) FROM public.payroll_snapshots AS s
          WHERE s.profile_id = v_mgr_id AND s.year_month = v_ym) = v_before,
    'C failed: renaming must not touch the confirmed snapshot';
  ASSERT (SELECT p.name FROM public.payroll_snapshots AS s
          JOIN public.profiles AS p ON p.id = s.profile_id
          WHERE s.profile_id = v_mgr_id AND s.year_month = v_ym) = '이름매니저정',
    'C failed: the confirmed month must show the current name through profile_id';

  -- ==========================================================================
  -- D. 실행 권한과 함수 속성
  -- ==========================================================================
  ASSERT NOT has_function_privilege('anon', v_fn, 'EXECUTE')
     AND NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
     AND has_function_privilege('service_role', v_fn, 'EXECUTE'),
    'D1 failed: update_staff_name must be executable by service_role only';
  ASSERT NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
    WHERE p.oid = v_fn::regprocedure
      AND a.grantee = 0
      AND a.privilege_type = 'EXECUTE'
  ), 'D1 failed: PUBLIC must not have EXECUTE on update_staff_name';
  ASSERT (SELECT prosecdef AND 'search_path=public' = ANY(proconfig)
          FROM pg_proc WHERE oid = v_fn::regprocedure),
    'D2 failed: update_staff_name must be SECURITY DEFINER with search_path = public';

  RAISE NOTICE 'ALL STAFF NAME EDIT TESTS PASSED!';
END;
$$;

ROLLBACK;
