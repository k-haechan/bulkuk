-- ============================================================================
-- 퇴사자에게 배정된 근무 일정의 시간 정정 허용 (GitHub Issue #64)
-- ============================================================================
-- 배경
--   update_shift 는 담당자를 바꾸지 않는 수정에도 담당자가 재직 중인지 검사했다
--   (INVALID_SHIFT_PROFILE). 그래서 퇴사 전 날짜에 배정된 일정은 시간만 고쳐도 거부됐다.
--   출근 기록이 있는 일정은 담당 변경(SHIFT_HAS_ATTENDANCE)과 삭제도 막혀 있어, 퇴사자의
--   출근한 일정은 고칠 방법이 없었다.
--
-- 해결
--   담당자가 그대로이면 재직 여부를 보지 않는다. 퇴사자에게 새로 배정하는 것은 계속 거부한다.
--   함수 본문은 20261210000100 정의를 그대로 옮기고 이 검사 한 곳만 바꿨다. 나머지 검사
--   (SHIFT_REQUEST_PENDING · SHIFT_HAS_ATTENDANCE · OPERATION_CLOSED · 월 잠금 · 시간 범위 ·
--   SHIFT_ALREADY_EXISTS)와 SECURITY DEFINER · search_path · 실행 권한은 같다.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_shift(
  p_actor_auth_user_id uuid,
  p_shift_id uuid,
  p_profile_id uuid,
  p_scheduled_start_at timestamptz,
  p_scheduled_end_at timestamptz,
  p_is_open_shift boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
BEGIN
  v_actor := public._lock_store_and_get_actor(p_actor_auth_user_id, ARRAY['OWNER', 'MANAGER']::public.user_role[]);

  SELECT * INTO v_shift
  FROM public.shifts
  WHERE id = p_shift_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIFT_NOT_FOUND';
  END IF;

  PERFORM public._assert_month_unlocked(v_actor.store_id, v_shift.business_date);

  IF EXISTS (
    SELECT 1
    FROM public.daily_operations
    WHERE store_id = v_actor.store_id
      AND business_date = v_shift.business_date
      AND status = 'CLOSED'
  ) THEN
    RAISE EXCEPTION 'OPERATION_CLOSED';
  END IF;

  -- 담당자를 바꿀 때만 검사한다. 대기 중 대타·변경 요청은 이전 담당자가 낸 것이므로, 그대로 두면
  -- 승인 시 새 담당자의 일정이 요청한 적 없는 대타에게 넘어간다. 출근 기록이 있는 일정은
  -- delete_shift 와 같은 이유로 보호한다(넘기면 그날 마감이 UNRESOLVED_SHIFT_EXISTS 로 막힌다).
  IF p_profile_id IS DISTINCT FROM v_shift.profile_id THEN
    IF v_shift.request_status = 'PENDING' THEN
      RAISE EXCEPTION 'SHIFT_REQUEST_PENDING';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.attendance_logs
      WHERE store_id = v_actor.store_id
        AND business_date = v_shift.business_date
        AND profile_id = v_shift.profile_id
        AND COALESCE(no_open_resolution, '') <> 'VOID'
    ) THEN
      RAISE EXCEPTION 'SHIFT_HAS_ATTENDANCE';
    END IF;
  END IF;

  -- 재직 여부는 담당자를 바꿀 때만 본다. 퇴사 전 날짜에 배정된 일정은 담당자를 그대로 두고
  -- 시간을 고칠 수 있어야 한다. 퇴사자에게 새로 배정하는 것은 계속 거부한다.
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_profile_id
      AND store_id = v_actor.store_id
      AND (is_active = true OR id = v_shift.profile_id)
      AND role <> 'OWNER'
  ) THEN
    RAISE EXCEPTION 'INVALID_SHIFT_PROFILE';
  END IF;

  IF p_scheduled_end_at <= p_scheduled_start_at THEN
    RAISE EXCEPTION 'INVALID_SHIFT_TIME_RANGE';
  END IF;

  -- 담당자를 바꿀 때만 검사한다(자기 자신은 제외). 담당자가 그대로면 기존 중복 행도 수정할 수 있다.
  IF p_profile_id <> v_shift.profile_id
     AND EXISTS (
       SELECT 1
       FROM public.shifts
       WHERE store_id = v_actor.store_id
         AND business_date = v_shift.business_date
         AND profile_id = p_profile_id
         AND id <> v_shift.id
     ) THEN
    RAISE EXCEPTION 'SHIFT_ALREADY_EXISTS';
  END IF;

  UPDATE public.shifts
  SET profile_id = p_profile_id,
      scheduled_start_at = p_scheduled_start_at,
      scheduled_end_at = p_scheduled_end_at,
      is_open_shift = COALESCE(p_is_open_shift, false)
  WHERE id = v_shift.id;

  RETURN jsonb_build_object(
    'shift_id', v_shift.id,
    'business_date', v_shift.business_date
  );
END;
$$;

-- 실행 권한 (20261210000100 과 같게 다시 적는다)
REVOKE ALL ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) TO service_role;
