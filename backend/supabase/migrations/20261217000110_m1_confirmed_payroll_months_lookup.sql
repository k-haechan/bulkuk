-- ============================================================================
-- M1 급여 확정 월 서버 전용 읽기 조회 (GitHub Issue #64 · ADR-0027)
-- ============================================================================
-- 배경
--   payroll_runs 의 SELECT 정책은 OWNER 전용이다. MANAGER 세션이 페이지에서 직접
--   읽으면 오류 없이 0행이 돌아와, 근태 확인·복구·마감·근무표 화면이 급여를 확정한
--   달의 기록에도 보정 버튼을 보여 줬다. 저장은 서버 RPC 가 PAYROLL_LOCKED 로
--   거부하지만 화면의 `급여 확정 잠금` 표시는 사장에게만 정확했다.
--
-- 해결
--   RLS 정책은 그대로 두고(OWNER 전용), ADR-0011 과 같은 계약의 서버 전용
--   (service_role) 조회 함수를 하나 더 둔다. 반환 컬럼은 year_month 하나로 고정한다.
--
-- 규칙
--   - SECURITY DEFINER STABLE SET search_path = public
--   - EXECUTE 는 service_role 에만 부여 (PUBLIC / anon / authenticated 회수)
--   - 호출자는 p_actor_auth_user_id 로 식별하고, 함수 안에서 is_active = true 인
--     프로필의 매장과 역할(OWNER / MANAGER)을 다시 확인한다. 매장은 인자로 받지 않고
--     호출자의 프로필에서만 정하므로 다른 매장의 확정 월은 읽을 수 없다.
--   - 확정한 사람, 확정 시각, 급여 스냅샷의 금액·근무 시간은 반환하지 않는다.
--   - 읽기 전용이므로 매장 잠금은 걸지 않는다.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_confirmed_payroll_months(
  p_actor_auth_user_id uuid
)
RETURNS TABLE (
  year_month text
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_store_id uuid;
  v_role public.user_role;
BEGIN
  SELECT p.store_id, p.role
  INTO v_store_id, v_role
  FROM public.profiles AS p
  WHERE p.auth_user_id = p_actor_auth_user_id
    AND p.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  RETURN QUERY
  SELECT r.year_month::text
  FROM public.payroll_runs AS r
  WHERE r.store_id = v_store_id
  ORDER BY r.year_month;
END;
$$;

REVOKE ALL ON FUNCTION public.get_confirmed_payroll_months(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_confirmed_payroll_months(uuid) TO service_role;
