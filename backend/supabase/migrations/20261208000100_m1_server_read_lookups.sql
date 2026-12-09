-- ============================================================================
-- M1 서버 전용 읽기 조회 (GitHub Issue #33 · H-1 / H-2)
-- ============================================================================
-- 배경
--   페이지(Server Component)가 RLS 세션으로 직접 읽던 두 조회는 해당 역할에 행이
--   보이지 않아 조용히 기본값으로 대체되고 있었다.
--     H-1  MANAGER 는 employee_pay_terms 에서 본인 행만 볼 수 있어, 일일 마감 화면이
--          다른 직원의 기본 휴게시간을 0분으로 프리필했다.
--     H-2  CREW 는 daily_operations(CLOSED) 를 볼 수 없어, 내 급여 화면이 마감이 끝난
--          근태를 전부 급여 미인정으로 걸러 예상 급여가 0원으로 나왔다.
--
-- 해결
--   RLS 정책은 행 단위라, 정책을 넓히면 매니저에게 타인의 시급·월급이, 크루에게
--   마감 메모·체크리스트가 함께 열린다. 대신 반환 컬럼을 DB 에서 고정한 서버 전용
--   (service_role) 조회 함수 2개를 둔다.
--
-- 규칙
--   - SECURITY DEFINER STABLE SET search_path = public
--   - EXECUTE 는 service_role 에만 부여 (PUBLIC / anon / authenticated 회수)
--   - 호출자는 p_actor_auth_user_id 로 식별하고, 함수 안에서 is_active = true 인
--     프로필과 역할을 다시 확인한다 (쓰기 RPC 와 동일한 계약).
--   - 금액(hourly_wage, monthly_salary) · 연락처 · 계좌 · 마감 메모 · 체크리스트 ·
--     담당자 식별자는 반환하지 않는다.
--   - 읽기 전용이므로 매장 잠금(_lock_store)은 걸지 않는다.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. get_staff_break_defaults
--    OWNER / MANAGER 가 근태 확정·보정 화면에서 쓰는 급여 형태와 기본 휴게시간.
--    시급·월급 금액은 싣지 않는다. OWNER 프로필의 조건은 화면에서 쓰지 않으므로 제외한다.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_staff_break_defaults(
  p_actor_auth_user_id uuid
)
RETURNS TABLE (
  profile_id uuid,
  effective_from date,
  pay_type public.pay_type,
  default_break_minutes integer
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
  SELECT t.profile_id, t.effective_from, t.pay_type, t.default_break_minutes
  FROM public.employee_pay_terms AS t
  JOIN public.profiles AS staff
    ON staff.id = t.profile_id
   AND staff.store_id = t.store_id
  WHERE t.store_id = v_store_id
    AND staff.role <> 'OWNER'
  ORDER BY t.profile_id, t.effective_from DESC;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. get_store_operation_states
--    같은 매장의 활성 직원(역할 무관)이 볼 수 있는 영업일 상태.
--    기간 안의 영업일과, 기간과 무관하게 현재 OPENED 인 영업일(매장당 최대 1건)을
--    함께 돌려준다. 상태와 오픈·마감 시각만 싣는다.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_store_operation_states(
  p_actor_auth_user_id uuid,
  p_from date,
  p_to date
)
RETURNS TABLE (
  id uuid,
  business_date date,
  status public.operation_status,
  opened_at timestamptz,
  closed_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_store_id uuid;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE';
  END IF;

  SELECT p.store_id
  INTO v_store_id
  FROM public.profiles AS p
  WHERE p.auth_user_id = p_actor_auth_user_id
    AND p.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  RETURN QUERY
  SELECT op.id, op.business_date, op.status, op.opened_at, op.closed_at
  FROM public.daily_operations AS op
  WHERE op.store_id = v_store_id
    AND (
      op.business_date BETWEEN p_from AND p_to
      OR op.status = 'OPENED'
    )
  ORDER BY op.business_date;
END;
$$;

REVOKE ALL ON FUNCTION public.get_staff_break_defaults(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_break_defaults(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_store_operation_states(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_store_operation_states(uuid, date, date) TO service_role;
