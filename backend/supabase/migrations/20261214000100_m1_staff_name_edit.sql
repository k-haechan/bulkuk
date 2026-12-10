-- ============================================================================
-- M1 직원 이름 수정 (GitHub Issue #63 결정 9)
-- ============================================================================
-- 사장(OWNER)이 관리자 화면의 직원 수정 창에서 같은 매장 직원의 이름(profiles.name)을 고친다.
-- 지금까지는 SQL Editor 로만 고칠 수 있었다(docs/infra/handover-data.md 3.4).
--
-- update_staff_pay_profile 에 인자를 더하지 않고 이름만 바꾸는 함수를 따로 둔다.
--   - 인자를 더하면 시그니처가 바뀌어 함수를 지우고 본문 전체를 다시 만들어야 한다.
--   - 이름은 급여·연락처(employee_pay_profiles)가 아니라 공용 신원(profiles)이다.
--
-- 규칙
--   - 사장만, 같은 매장 직원만(재직·퇴사 모두). 사장 프로필은 대상이 아니다(다른 직원 RPC 와 같다).
--   - 앞뒤 공백을 뺀 1~20자(등록과 같은 한도, profiles 의 CHECK 와 같다). 어기면 INVALID_STAFF_NAME.
--   - name 열만 바꾼다. 역할·재직 여부는 건드리지 않는다.
--   - 확정 급여 기록(payroll_snapshots)은 이름을 담지 않으므로 바꾸지 않는다.
--   - SECURITY DEFINER + SET search_path = public, service_role 에만 EXECUTE (ADR-0010).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_staff_name(
  p_actor_auth_user_id uuid,
  p_target_profile_id uuid,
  p_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_name text := trim(p_name);
BEGIN
  v_actor := public._lock_store_and_get_actor(p_actor_auth_user_id, ARRAY['OWNER']::public.user_role[]);

  SELECT * INTO v_target
  FROM public.profiles
  WHERE id = p_target_profile_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND OR v_target.role = 'OWNER' THEN
    RAISE EXCEPTION 'STAFF_NOT_FOUND';
  END IF;

  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'INVALID_STAFF_NAME';
  END IF;

  UPDATE public.profiles
  SET name = v_name
  WHERE id = v_target.id;

  RETURN jsonb_build_object(
    'profile_id', v_target.id,
    'name', v_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_staff_name(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_staff_name(uuid, uuid, text) TO service_role;
