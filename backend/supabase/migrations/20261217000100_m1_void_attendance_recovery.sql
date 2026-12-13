-- ============================================================================
-- 미근무(VOID)로 확인한 근태를 실제 근무(WORKED)로 복구 (GitHub Issue #64, ADR-0021)
-- ============================================================================
-- 배경
--   오픈 없는 날 확인(adjust_attendance Case 1)은 VOID 로 확인한 행도 WORKED 로 다시
--   종결할 수 있다(20261211000100). 화면이 없어 쓰이지 않던 경로에 복구 화면이 붙는다.
--   권한(사장·매니저, 재직), 급여 확정 월 잠금, ADJUSTED 감사 필드는 이미 이 경로에 있다.
--
-- 바뀌는 것
--   1. WORKED 확인의 휴게 범위 검사. 전체 보정(Case 3)과 같은 INVALID_BREAK_MINUTES 를 낸다.
--      이전에는 음수이거나 근무 시간을 넘는 휴게가 테이블 CHECK 오류로 실패했다
--      (저장은 되지 않았지만 화면에는 일반 오류 문구가 나왔다).
--   2. 반환값에 previous_resolution 추가. 서버가 "미근무 확인을 실제 근무로 복구했다"는
--      사실을 관리자 알림에 적을 수 있다. 이전 확인의 보정자·사유는 행에 남지 않고
--      (감사 필드는 마지막 보정 1건) 그때 보낸 알림에 남는다.
--
-- 바뀌지 않는 것
--   함수 본문의 나머지는 20261211000100 정의 그대로다. 인자와 실행 권한도 같다
--   (service_role 만 EXECUTE).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.adjust_attendance(
  p_actor_auth_user_id uuid,
  p_target_profile_id uuid,
  p_business_date date,
  p_clock_in_at timestamptz DEFAULT NULL,
  p_clock_out_at timestamptz DEFAULT NULL,
  p_break_minutes integer DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_no_open_resolution text DEFAULT NULL,
  p_break_only boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_max_span CONSTANT interval := interval '24 hours';
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_att public.attendance_logs%ROWTYPE;
  v_op public.daily_operations%ROWTYPE;
  v_att_id uuid;
  v_pay_type public.pay_type;
  v_in timestamptz;
  v_out timestamptz;
  v_break integer;
BEGIN
  v_actor := public._lock_store_and_get_actor(p_actor_auth_user_id, ARRAY['OWNER', 'MANAGER']::public.user_role[]);

  IF p_business_date IS NULL OR p_business_date > public.kst_business_date(v_now) THEN
    RAISE EXCEPTION 'ADJUSTMENT_BUSINESS_DATE_IN_FUTURE';
  END IF;

  PERFORM public._assert_month_unlocked(v_actor.store_id, p_business_date);

  SELECT * INTO v_target
  FROM public.profiles
  WHERE id = p_target_profile_id
    AND store_id = v_actor.store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TARGET_PROFILE_NOT_FOUND';
  END IF;

  SELECT * INTO v_op
  FROM public.daily_operations
  WHERE store_id = v_actor.store_id
    AND business_date = p_business_date;

  SELECT * INTO v_att
  FROM public.attendance_logs
  WHERE store_id = v_actor.store_id
    AND business_date = p_business_date
    AND profile_id = v_target.id
  FOR UPDATE;

  -- Case 1: Resolve past unlinked attendance on a day with no daily_operations row
  IF p_no_open_resolution IS NOT NULL THEN
    IF p_no_open_resolution NOT IN ('WORKED', 'VOID') THEN
      RAISE EXCEPTION 'INVALID_NO_OPEN_RESOLUTION';
    END IF;

    IF v_op.id IS NOT NULL THEN
      RAISE EXCEPTION 'OPERATION_EXISTS_FOR_DATE';
    END IF;

    IF p_business_date >= public.kst_business_date(v_now) THEN
      RAISE EXCEPTION 'NO_OPEN_RESOLUTION_ONLY_FOR_PAST_DATE';
    END IF;

    IF v_att.id IS NULL THEN
      RAISE EXCEPTION 'ATTENDANCE_NOT_FOUND';
    END IF;

    IF trim(COALESCE(p_reason, '')) = '' THEN
      RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED';
    END IF;

    IF p_no_open_resolution = 'WORKED' THEN
      v_in := COALESCE(p_clock_in_at, v_att.clock_in_at);
      v_out := COALESCE(p_clock_out_at, v_att.clock_out_at);

      IF v_in IS NULL OR v_out IS NULL OR v_out <= v_in THEN
        RAISE EXCEPTION 'INVALID_CLOCK_ORDER';
      END IF;

      IF public.kst_business_date(v_in) <> p_business_date THEN
        RAISE EXCEPTION 'CLOCK_IN_OUTSIDE_BUSINESS_DATE';
      END IF;

      IF v_out > v_now THEN
        RAISE EXCEPTION 'CLOCK_TIME_IN_FUTURE';
      END IF;

      IF v_out - v_in > c_max_span THEN
        RAISE EXCEPTION 'ATTENDANCE_SPAN_TOO_LONG';
      END IF;

      SELECT t.pay_type INTO v_pay_type
      FROM public.employee_pay_terms AS t
      WHERE t.profile_id = v_target.id
        AND t.effective_from <= p_business_date
      ORDER BY t.effective_from DESC
      LIMIT 1;

      IF v_pay_type = 'HOURLY' AND COALESCE(p_break_minutes, v_att.break_minutes) IS NULL THEN
        RAISE EXCEPTION 'BREAK_MINUTES_REQUIRED';
      END IF;

      -- 저장될 휴게(새 값이 없으면 기록된 값)를 새 시각 기준으로 검사한다. 이 검사가 없으면
      -- 테이블 CHECK 오류가 그대로 올라가 화면에 일반 오류 문구가 나온다(#64).
      v_break := COALESCE(p_break_minutes, v_att.break_minutes);
      IF v_break IS NOT NULL
         AND (v_break < 0 OR (v_break * 60) > EXTRACT(EPOCH FROM (v_out - v_in))) THEN
        RAISE EXCEPTION 'INVALID_BREAK_MINUTES';
      END IF;

      UPDATE public.attendance_logs
      SET clock_in_at = v_in,
          clock_out_at = v_out,
          break_minutes = COALESCE(p_break_minutes, break_minutes),
          no_open_resolution = 'WORKED',
          status = 'ADJUSTED',
          adjusted_by = v_actor.id,
          adjusted_at = v_now,
          adjustment_reason = trim(p_reason)
      WHERE id = v_att.id;

      UPDATE public.shifts
      SET is_absent = false,
          absent_note = NULL
      WHERE store_id = v_actor.store_id
        AND business_date = p_business_date
        AND profile_id = v_target.id
        AND is_absent = true;
    ELSE
      v_in := v_att.clock_in_at;
      v_out := v_att.clock_out_at;

      UPDATE public.attendance_logs
      SET no_open_resolution = 'VOID',
          status = 'ADJUSTED',
          adjusted_by = v_actor.id,
          adjusted_at = v_now,
          adjustment_reason = trim(p_reason)
      WHERE id = v_att.id;
    END IF;

    RETURN jsonb_build_object(
      'attendance_id', v_att.id,
      'business_date', p_business_date,
      'no_open_resolution', p_no_open_resolution,
      -- 이 호출 전의 확인 결과. NULL 이면 처음 확인, VOID 이면 미근무에서 복구한 것이다.
      'previous_resolution', v_att.no_open_resolution,
      'status', 'ADJUSTED',
      'target_name', v_target.name,
      'clock_in_at', v_in,
      'clock_out_at', v_out
    );
  END IF;

  -- Case 2: Break-only edit on an existing completed row.
  -- 출퇴근 시각을 바꾸지 않으므로 GPS 기록의 status 는 유지하되, 급여에 반영되는 값이
  -- 바뀌므로 보정자·시각·사유는 반드시 남긴다.
  IF COALESCE(p_break_only, false) THEN
    IF v_att.id IS NULL OR v_att.clock_in_at IS NULL OR v_att.clock_out_at IS NULL THEN
      RAISE EXCEPTION 'COMPLETED_ATTENDANCE_REQUIRED';
    END IF;

    IF trim(COALESCE(p_reason, '')) = '' THEN
      RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED';
    END IF;

    IF p_break_minutes IS NULL OR p_break_minutes < 0 THEN
      RAISE EXCEPTION 'INVALID_BREAK_MINUTES';
    END IF;

    IF (p_break_minutes * 60) > EXTRACT(EPOCH FROM (v_att.clock_out_at - v_att.clock_in_at)) THEN
      RAISE EXCEPTION 'BREAK_EXCEEDS_WORK_DURATION';
    END IF;

    UPDATE public.attendance_logs
    SET break_minutes = p_break_minutes,
        adjusted_by = v_actor.id,
        adjusted_at = v_now,
        adjustment_reason = trim(p_reason)
    WHERE id = v_att.id;

    RETURN jsonb_build_object(
      'attendance_id', v_att.id,
      'business_date', p_business_date,
      'break_minutes', p_break_minutes,
      'status', v_att.status,
      'target_name', v_target.name,
      'clock_in_at', v_att.clock_in_at,
      'clock_out_at', v_att.clock_out_at
    );
  END IF;

  -- Case 3: Full attendance adjustment / direct time entry
  -- 이 경로는 no_open_resolution 을 바꾸지 않는다. VOID 행에 시각을 다시 넣으면 ADJUSTED 로
  -- 보이면서 급여에서 빠지므로 거부하고, 실제 근무는 Case 1 의 WORKED 확인으로 바로잡는다(#56).
  IF v_att.no_open_resolution = 'VOID' THEN
    RAISE EXCEPTION 'VOID_ATTENDANCE_NOT_ADJUSTABLE';
  END IF;

  IF trim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED';
  END IF;

  IF p_clock_in_at IS NULL OR p_clock_out_at IS NULL OR p_clock_out_at <= p_clock_in_at THEN
    RAISE EXCEPTION 'INVALID_CLOCK_ORDER';
  END IF;

  IF public.kst_business_date(p_clock_in_at) <> p_business_date THEN
    RAISE EXCEPTION 'CLOCK_IN_OUTSIDE_BUSINESS_DATE';
  END IF;

  IF p_clock_out_at > v_now THEN
    RAISE EXCEPTION 'CLOCK_TIME_IN_FUTURE';
  END IF;

  IF p_clock_out_at - p_clock_in_at > c_max_span THEN
    RAISE EXCEPTION 'ATTENDANCE_SPAN_TOO_LONG';
  END IF;

  IF p_break_minutes IS NOT NULL THEN
    IF p_break_minutes < 0
       OR (p_break_minutes * 60) > EXTRACT(EPOCH FROM (p_clock_out_at - p_clock_in_at)) THEN
      RAISE EXCEPTION 'INVALID_BREAK_MINUTES';
    END IF;
  END IF;

  IF v_att.id IS NULL THEN
    INSERT INTO public.attendance_logs (
      store_id, business_date, operation_id, profile_id,
      clock_in_at, clock_out_at, break_minutes,
      status, adjusted_by, adjusted_at, adjustment_reason
    )
    VALUES (
      v_actor.store_id, p_business_date, v_op.id, v_target.id,
      p_clock_in_at, p_clock_out_at, p_break_minutes,
      'ADJUSTED', v_actor.id, v_now, trim(p_reason)
    )
    RETURNING id INTO v_att_id;
  ELSE
    UPDATE public.attendance_logs
    SET operation_id = COALESCE(operation_id, v_op.id),
        clock_in_at = p_clock_in_at,
        clock_out_at = p_clock_out_at,
        break_minutes = COALESCE(p_break_minutes, break_minutes),
        status = 'ADJUSTED',
        adjusted_by = v_actor.id,
        adjusted_at = v_now,
        adjustment_reason = trim(p_reason)
    WHERE id = v_att.id
    RETURNING id INTO v_att_id;
  END IF;

  -- Confirmed worked attendance clears any prior absent flag on the same business_date
  UPDATE public.shifts
  SET is_absent = false,
      absent_note = NULL
  WHERE store_id = v_actor.store_id
    AND business_date = p_business_date
    AND profile_id = v_target.id
    AND is_absent = true;

  RETURN jsonb_build_object(
    'attendance_id', v_att_id,
    'business_date', p_business_date,
    'status', 'ADJUSTED',
    'target_name', v_target.name,
    'clock_in_at', p_clock_in_at,
    'clock_out_at', p_clock_out_at
  );
END;
$$;

-- 실행 권한 (20261211000100 과 같게 다시 적는다)
REVOKE ALL ON FUNCTION public.adjust_attendance(uuid, uuid, date, timestamptz, timestamptz, integer, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_attendance(uuid, uuid, date, timestamptz, timestamptz, integer, text, text, boolean) TO service_role;
