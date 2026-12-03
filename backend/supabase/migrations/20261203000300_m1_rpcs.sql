-- ============================================================================
-- Bulkuk (벌컥) M1 Atomic PostgreSQL RPCs
-- Source of Truth: docs/milestones/m1/trd.md Section 1.2, 2.1, 3.1, 3.3, 5.1
--
-- Execution Boundary:
--   * Session-based (authenticated): redeem_invite_code, request_shift_change
--   * Server-only (service_role):    all other state-transition & admin RPCs
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Internal Private Helpers (Not callable by PUBLIC, anon, or authenticated)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._lock_store(p_store_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM 1 FROM public.stores WHERE id = p_store_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORE_NOT_FOUND';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public._assert_month_unlocked(
  p_store_id uuid,
  p_business_date date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ym char(7);
BEGIN
  v_ym := to_char(p_business_date, 'YYYY-MM');
  IF EXISTS (
    SELECT 1
    FROM public.payroll_runs AS pr
    WHERE pr.store_id = p_store_id
      AND pr.year_month = v_ym
  ) THEN
    RAISE EXCEPTION 'PAYROLL_LOCKED:%', v_ym;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public._generate_invite_code()
RETURNS char(6)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chars CONSTANT text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_try integer := 0;
  v_i integer;
BEGIN
  LOOP
    v_try := v_try + 1;
    IF v_try > 50 THEN
      RAISE EXCEPTION 'INVITE_CODE_GENERATION_FAILED';
    END IF;

    v_code := '';
    FOR v_i IN 1..6 LOOP
      v_code := v_code || substr(v_chars, floor(random() * length(v_chars))::integer + 1, 1);
    END LOOP;

    IF NOT EXISTS (SELECT 1 FROM public.invite_codes WHERE code = v_code) THEN
      RETURN v_code::char(6);
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._lock_store(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assert_month_unlocked(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._generate_invite_code() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 1. Session-Based RPCs (GRANT EXECUTE TO authenticated)
-- ----------------------------------------------------------------------------

-- 1.1 redeem_invite_code: binds an authenticated Kakao user to a pre-created profile
CREATE OR REPLACE FUNCTION public.redeem_invite_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_now timestamptz := now();
  v_clean_code text;
  v_invite public.invite_codes%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE auth_user_id = v_uid) THEN
    RAISE EXCEPTION 'AUTH_USER_ALREADY_LINKED';
  END IF;

  v_clean_code := upper(trim(COALESCE(p_code, '')));
  IF char_length(v_clean_code) <> 6 THEN
    RAISE EXCEPTION 'INVALID_INVITE_CODE';
  END IF;

  SELECT *
  INTO v_invite
  FROM public.invite_codes
  WHERE code = v_clean_code
  FOR UPDATE;

  IF NOT FOUND OR v_invite.used_at IS NOT NULL OR v_invite.expires_at <= v_now THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_INVITE_CODE';
  END IF;

  PERFORM public._lock_store(v_invite.store_id);

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_invite.profile_id
    AND store_id = v_invite.store_id
  FOR UPDATE;

  IF NOT FOUND OR v_profile.is_active = false THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_profile.auth_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'PROFILE_ALREADY_LINKED';
  END IF;

  UPDATE public.profiles
  SET auth_user_id = v_uid
  WHERE id = v_profile.id;

  UPDATE public.invite_codes
  SET used_at = v_now
  WHERE id = v_invite.id;

  RETURN jsonb_build_object(
    'profile_id', v_profile.id,
    'store_id', v_profile.store_id,
    'name', v_profile.name,
    'role', v_profile.role
  );
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_invite_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invite_code(text) TO authenticated, service_role;

-- 1.2 request_shift_change: allows CREW/MANAGER to request substitute or time change on own upcoming shift
CREATE OR REPLACE FUNCTION public.request_shift_change(
  p_shift_id uuid,
  p_requested_substitute_id uuid DEFAULT NULL,
  p_requested_start_at timestamptz DEFAULT NULL,
  p_requested_end_at timestamptz DEFAULT NULL,
  p_request_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
  v_sub public.profiles%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT *
  INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = v_uid
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('CREW', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  SELECT *
  INTO v_shift
  FROM public.shifts
  WHERE id = p_shift_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND OR v_shift.profile_id <> v_actor.id THEN
    RAISE EXCEPTION 'SHIFT_NOT_FOUND_OR_FORBIDDEN';
  END IF;

  PERFORM public._assert_month_unlocked(v_actor.store_id, v_shift.business_date);

  IF v_shift.business_date < public.kst_business_date(v_now) THEN
    RAISE EXCEPTION 'SHIFT_IN_PAST';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.daily_operations AS op
    WHERE op.store_id = v_actor.store_id
      AND op.business_date = v_shift.business_date
      AND op.status = 'CLOSED'
  ) THEN
    RAISE EXCEPTION 'OPERATION_CLOSED';
  END IF;

  IF v_shift.is_absent THEN
    RAISE EXCEPTION 'SHIFT_ALREADY_ABSENT';
  END IF;

  IF v_shift.request_status = 'PENDING' THEN
    RAISE EXCEPTION 'SHIFT_REQUEST_ALREADY_PENDING';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance_logs AS a
    WHERE a.store_id = v_actor.store_id
      AND a.business_date = v_shift.business_date
      AND a.profile_id = v_actor.id
      AND COALESCE(a.no_open_resolution, '') <> 'VOID'
  ) THEN
    RAISE EXCEPTION 'SHIFT_ALREADY_ATTENDED';
  END IF;

  IF p_requested_substitute_id IS NULL
     AND (p_requested_start_at IS NULL OR p_requested_end_at IS NULL) THEN
    RAISE EXCEPTION 'EMPTY_SHIFT_CHANGE_REQUEST';
  END IF;

  IF (p_requested_start_at IS NULL) <> (p_requested_end_at IS NULL) THEN
    RAISE EXCEPTION 'INCOMPLETE_TIME_CHANGE';
  END IF;

  IF p_requested_start_at IS NOT NULL AND p_requested_end_at <= p_requested_start_at THEN
    RAISE EXCEPTION 'INVALID_TIME_RANGE';
  END IF;

  IF p_requested_substitute_id IS NOT NULL THEN
    IF p_requested_substitute_id = v_actor.id THEN
      RAISE EXCEPTION 'CANNOT_SUBSTITUTE_SELF';
    END IF;

    SELECT *
    INTO v_sub
    FROM public.profiles
    WHERE id = p_requested_substitute_id
      AND store_id = v_actor.store_id
      AND is_active = true
      AND role <> 'OWNER';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_SUBSTITUTE_PROFILE';
    END IF;
  END IF;

  IF p_request_note IS NOT NULL AND char_length(p_request_note) > 240 THEN
    RAISE EXCEPTION 'REQUEST_NOTE_TOO_LONG';
  END IF;

  UPDATE public.shifts
  SET request_status = 'PENDING',
      requested_substitute_id = p_requested_substitute_id,
      requested_start_at = p_requested_start_at,
      requested_end_at = p_requested_end_at,
      request_note = NULLIF(trim(COALESCE(p_request_note, '')), ''),
      reviewed_by = NULL,
      reviewed_at = NULL
  WHERE id = v_shift.id;

  RETURN jsonb_build_object(
    'shift_id', v_shift.id,
    'business_date', v_shift.business_date,
    'request_status', 'PENDING'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_shift_change(uuid, uuid, timestamptz, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_shift_change(uuid, uuid, timestamptz, timestamptz, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Server-Only RPCs (GRANT EXECUTE TO service_role ONLY)
-- ----------------------------------------------------------------------------

-- 2.1 create_staff_profile (OWNER only; creates MANAGER/CREW + pay profile + initial pay term + invite code)
CREATE OR REPLACE FUNCTION public.create_staff_profile(
  p_actor_auth_user_id uuid,
  p_name text,
  p_role public.user_role,
  p_pay_type public.pay_type,
  p_hourly_wage integer,
  p_monthly_salary integer,
  p_employment_started_on date,
  p_rounding_unit integer DEFAULT 10,
  p_default_break_minutes integer DEFAULT 0,
  p_phone text DEFAULT NULL,
  p_bank_account text DEFAULT NULL,
  p_invite_expires_hours integer DEFAULT 72
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_profile_id uuid;
  v_code char(6);
  v_expires_at timestamptz;
  v_break integer;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role <> 'OWNER' THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  IF p_role = 'OWNER' THEN
    RAISE EXCEPTION 'OWNER_PAY_PROFILE_NOT_ALLOWED';
  END IF;

  IF p_employment_started_on IS NULL THEN
    RAISE EXCEPTION 'EMPLOYMENT_START_REQUIRED';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);
  PERFORM public._assert_month_unlocked(v_actor.store_id, p_employment_started_on);

  v_break := CASE WHEN p_pay_type = 'MONTHLY' THEN 0 ELSE COALESCE(p_default_break_minutes, 0) END;
  IF v_break < 0 THEN
    RAISE EXCEPTION 'INVALID_DEFAULT_BREAK_MINUTES';
  END IF;

  INSERT INTO public.profiles (store_id, name, role, is_active)
  VALUES (v_actor.store_id, trim(p_name), p_role, true)
  RETURNING id INTO v_profile_id;

  INSERT INTO public.employee_pay_profiles (
    profile_id, store_id, employment_started_on, phone, bank_account
  )
  VALUES (
    v_profile_id,
    v_actor.store_id,
    p_employment_started_on,
    NULLIF(trim(COALESCE(p_phone, '')), ''),
    NULLIF(trim(COALESCE(p_bank_account, '')), '')
  );

  INSERT INTO public.employee_pay_terms (
    profile_id, store_id, effective_from, pay_type,
    hourly_wage, monthly_salary, rounding_unit, default_break_minutes
  )
  VALUES (
    v_profile_id,
    v_actor.store_id,
    p_employment_started_on,
    p_pay_type,
    CASE WHEN p_pay_type = 'HOURLY' THEN p_hourly_wage ELSE NULL END,
    CASE WHEN p_pay_type = 'MONTHLY' THEN p_monthly_salary ELSE NULL END,
    COALESCE(p_rounding_unit, 10),
    v_break
  );

  v_code := public._generate_invite_code();
  v_expires_at := v_now + make_interval(hours => GREATEST(1, COALESCE(p_invite_expires_hours, 72)));

  INSERT INTO public.invite_codes (
    store_id, profile_id, code, expires_at, created_by
  )
  VALUES (
    v_actor.store_id, v_profile_id, v_code, v_expires_at, v_actor.id
  );

  RETURN jsonb_build_object(
    'profile_id', v_profile_id,
    'invite_code', v_code,
    'expires_at', v_expires_at
  );
END;
$$;

-- 2.2 update_staff_pay_profile (OWNER only; records effective-dated term & updates PII/dates)
CREATE OR REPLACE FUNCTION public.update_staff_pay_profile(
  p_actor_auth_user_id uuid,
  p_target_profile_id uuid,
  p_effective_from date DEFAULT NULL,
  p_pay_type public.pay_type DEFAULT NULL,
  p_hourly_wage integer DEFAULT NULL,
  p_monthly_salary integer DEFAULT NULL,
  p_rounding_unit integer DEFAULT NULL,
  p_default_break_minutes integer DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_bank_account text DEFAULT NULL,
  p_employment_started_on date DEFAULT NULL,
  p_employment_ended_on date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_pay_profile public.employee_pay_profiles%ROWTYPE;
  v_prev_term public.employee_pay_terms%ROWTYPE;
  v_latest_locked_ym char(7);
  v_month_start date;
  v_break integer;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role <> 'OWNER' THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  SELECT * INTO v_target
  FROM public.profiles
  WHERE id = p_target_profile_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND OR v_target.role = 'OWNER' THEN
    RAISE EXCEPTION 'STAFF_NOT_FOUND';
  END IF;

  SELECT * INTO v_pay_profile
  FROM public.employee_pay_profiles
  WHERE profile_id = v_target.id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAY_PROFILE_NOT_FOUND';
  END IF;

  SELECT MAX(year_month) INTO v_latest_locked_ym
  FROM public.payroll_runs
  WHERE store_id = v_actor.store_id;

  -- Employment date updates must not retroactively alter locked months
  IF p_employment_started_on IS NOT NULL
     AND p_employment_started_on <> v_pay_profile.employment_started_on THEN
    PERFORM public._assert_month_unlocked(v_actor.store_id, v_pay_profile.employment_started_on);
    PERFORM public._assert_month_unlocked(v_actor.store_id, p_employment_started_on);
  END IF;

  IF p_employment_ended_on IS DISTINCT FROM v_pay_profile.employment_ended_on
     AND p_employment_ended_on IS NOT NULL THEN
    PERFORM public._assert_month_unlocked(v_actor.store_id, p_employment_ended_on);
  END IF;

  UPDATE public.employee_pay_profiles
  SET phone = COALESCE(p_phone, phone),
      bank_account = COALESCE(p_bank_account, bank_account),
      employment_started_on = COALESCE(p_employment_started_on, employment_started_on),
      employment_ended_on = COALESCE(p_employment_ended_on, employment_ended_on)
  WHERE profile_id = v_target.id;

  -- Optional new/updated effective-dated pay term
  IF p_effective_from IS NOT NULL AND p_pay_type IS NOT NULL THEN
    PERFORM public._assert_month_unlocked(v_actor.store_id, p_effective_from);

    IF v_latest_locked_ym IS NOT NULL
       AND to_char(p_effective_from, 'YYYY-MM') <= v_latest_locked_ym THEN
      RAISE EXCEPTION 'PAYROLL_LOCKED:%', v_latest_locked_ym;
    END IF;

    v_month_start := date_trunc('month', p_effective_from)::date;

    -- Mid-month term additions are allowed ONLY for hourly_wage changes with matching pay_type & rounding_unit
    IF p_effective_from > v_month_start THEN
      SELECT * INTO v_prev_term
      FROM public.employee_pay_terms
      WHERE profile_id = v_target.id
        AND effective_from < p_effective_from
      ORDER BY effective_from DESC
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM';
      END IF;

      IF p_pay_type <> 'HOURLY'
         OR v_prev_term.pay_type <> 'HOURLY'
         OR COALESCE(p_rounding_unit, v_prev_term.rounding_unit) <> v_prev_term.rounding_unit THEN
        RAISE EXCEPTION 'MID_MONTH_CHANGE_ONLY_HOURLY_WAGE_ALLOWED';
      END IF;
    END IF;

    v_break := CASE
      WHEN p_pay_type = 'MONTHLY' THEN 0
      ELSE COALESCE(p_default_break_minutes, 0)
    END;

    INSERT INTO public.employee_pay_terms (
      profile_id, store_id, effective_from, pay_type,
      hourly_wage, monthly_salary, rounding_unit, default_break_minutes
    )
    VALUES (
      v_target.id,
      v_actor.store_id,
      p_effective_from,
      p_pay_type,
      CASE WHEN p_pay_type = 'HOURLY' THEN p_hourly_wage ELSE NULL END,
      CASE WHEN p_pay_type = 'MONTHLY' THEN p_monthly_salary ELSE NULL END,
      COALESCE(p_rounding_unit, 10),
      v_break
    )
    ON CONFLICT (profile_id, effective_from) DO UPDATE
    SET pay_type = EXCLUDED.pay_type,
        hourly_wage = EXCLUDED.hourly_wage,
        monthly_salary = EXCLUDED.monthly_salary,
        rounding_unit = EXCLUDED.rounding_unit,
        default_break_minutes = EXCLUDED.default_break_minutes;
  END IF;

  RETURN jsonb_build_object(
    'profile_id', v_target.id,
    'effective_from', p_effective_from
  );
END;
$$;

-- 2.3 deactivate_staff (OWNER only; blocks self-deactivation, records end date, expires unused invites)
CREATE OR REPLACE FUNCTION public.deactivate_staff(
  p_actor_auth_user_id uuid,
  p_target_profile_id uuid,
  p_employment_ended_on date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role <> 'OWNER' THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  IF p_target_profile_id = v_actor.id THEN
    RAISE EXCEPTION 'CANNOT_DEACTIVATE_SELF';
  END IF;

  SELECT * INTO v_target
  FROM public.profiles
  WHERE id = p_target_profile_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STAFF_NOT_FOUND';
  END IF;

  IF v_target.role = 'OWNER' THEN
    RAISE EXCEPTION 'CANNOT_DEACTIVATE_OWNER';
  END IF;

  IF p_employment_ended_on IS NULL THEN
    RAISE EXCEPTION 'EMPLOYMENT_END_REQUIRED';
  END IF;

  PERFORM public._assert_month_unlocked(v_actor.store_id, p_employment_ended_on);

  UPDATE public.profiles
  SET is_active = false
  WHERE id = v_target.id;

  UPDATE public.employee_pay_profiles
  SET employment_ended_on = p_employment_ended_on
  WHERE profile_id = v_target.id;

  UPDATE public.invite_codes
  SET expires_at = LEAST(expires_at, v_now)
  WHERE profile_id = v_target.id
    AND used_at IS NULL;

  RETURN jsonb_build_object(
    'profile_id', v_target.id,
    'is_active', false,
    'employment_ended_on', p_employment_ended_on
  );
END;
$$;

-- 2.4 reissue_invite_code (OWNER only; expires existing unused codes and creates a fresh 6-char code)
CREATE OR REPLACE FUNCTION public.reissue_invite_code(
  p_actor_auth_user_id uuid,
  p_target_profile_id uuid,
  p_invite_expires_hours integer DEFAULT 72
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_code char(6);
  v_expires_at timestamptz;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role <> 'OWNER' THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  SELECT * INTO v_target
  FROM public.profiles
  WHERE id = p_target_profile_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND OR v_target.is_active = false THEN
    RAISE EXCEPTION 'STAFF_NOT_FOUND_OR_INACTIVE';
  END IF;

  IF v_target.auth_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'PROFILE_ALREADY_LINKED';
  END IF;

  UPDATE public.invite_codes
  SET expires_at = LEAST(expires_at, v_now)
  WHERE profile_id = v_target.id
    AND used_at IS NULL;

  v_code := public._generate_invite_code();
  v_expires_at := v_now + make_interval(hours => GREATEST(1, COALESCE(p_invite_expires_hours, 72)));

  INSERT INTO public.invite_codes (
    store_id, profile_id, code, expires_at, created_by
  )
  VALUES (
    v_actor.store_id, v_target.id, v_code, v_expires_at, v_actor.id
  );

  RETURN jsonb_build_object(
    'profile_id', v_target.id,
    'invite_code', v_code,
    'expires_at', v_expires_at
  );
END;
$$;

-- 2.5 record_attendance (CLOCK_IN / CLOCK_OUT after server-side Haversine GPS verification)
CREATE OR REPLACE FUNCTION public.record_attendance(
  p_actor_auth_user_id uuid,
  p_action text,
  p_lat double precision,
  p_lng double precision,
  p_distance_m double precision
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_bdate date;
  v_open_op public.daily_operations%ROWTYPE;
  v_date_op public.daily_operations%ROWTYPE;
  v_att public.attendance_logs%ROWTYPE;
  v_op_id uuid;
  v_att_id uuid;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  IF p_action = 'CLOCK_IN' THEN
    v_bdate := public.kst_business_date(v_now);
    PERFORM public._assert_month_unlocked(v_actor.store_id, v_bdate);

    -- Block if a previous business day is still OPENED
    SELECT * INTO v_open_op
    FROM public.daily_operations
    WHERE store_id = v_actor.store_id
      AND status = 'OPENED'
    LIMIT 1;

    IF FOUND AND v_open_op.business_date <> v_bdate THEN
      RAISE EXCEPTION 'PREV_OPERATION_UNCLOSED:%', v_open_op.business_date;
    END IF;

    -- Block if current business day is already CLOSED
    SELECT * INTO v_date_op
    FROM public.daily_operations
    WHERE store_id = v_actor.store_id
      AND business_date = v_bdate;

    IF FOUND AND v_date_op.status = 'CLOSED' THEN
      RAISE EXCEPTION 'OPERATION_CLOSED:%', v_bdate;
    END IF;

    -- Block duplicate clock-in (existing unclosed row OR existing row for same business_date)
    IF EXISTS (
      SELECT 1
      FROM public.attendance_logs
      WHERE store_id = v_actor.store_id
        AND profile_id = v_actor.id
        AND (
          business_date = v_bdate
          OR (
            clock_in_at IS NOT NULL
            AND clock_out_at IS NULL
            AND COALESCE(no_open_resolution, '') <> 'VOID'
          )
        )
    ) THEN
      RAISE EXCEPTION 'ALREADY_CLOCKED_IN';
    END IF;

    v_op_id := CASE
      WHEN v_date_op.id IS NOT NULL AND v_date_op.status = 'OPENED' THEN v_date_op.id
      ELSE NULL
    END;

    INSERT INTO public.attendance_logs (
      store_id, business_date, operation_id, profile_id,
      clock_in_at, clock_in_lat, clock_in_lng, clock_in_distance_m,
      status
    )
    VALUES (
      v_actor.store_id, v_bdate, v_op_id, v_actor.id,
      v_now, p_lat, p_lng, p_distance_m,
      'NORMAL'
    )
    RETURNING id INTO v_att_id;

    RETURN jsonb_build_object(
      'attendance_id', v_att_id,
      'business_date', v_bdate,
      'operation_id', v_op_id,
      'action', 'CLOCK_IN',
      'recorded_at', v_now
    );

  ELSIF p_action = 'CLOCK_OUT' THEN
    SELECT * INTO v_att
    FROM public.attendance_logs
    WHERE store_id = v_actor.store_id
      AND profile_id = v_actor.id
      AND clock_in_at IS NOT NULL
      AND clock_out_at IS NULL
      AND COALESCE(no_open_resolution, '') <> 'VOID'
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_CLOCKED_IN';
    END IF;

    PERFORM public._assert_month_unlocked(v_actor.store_id, v_att.business_date);

    IF v_now <= v_att.clock_in_at THEN
      RAISE EXCEPTION 'INVALID_CLOCK_OUT_TIME';
    END IF;

    UPDATE public.attendance_logs
    SET clock_out_at = v_now,
        clock_out_lat = p_lat,
        clock_out_lng = p_lng,
        clock_out_distance_m = p_distance_m
    WHERE id = v_att.id;

    RETURN jsonb_build_object(
      'attendance_id', v_att.id,
      'business_date', v_att.business_date,
      'operation_id', v_att.operation_id,
      'action', 'CLOCK_OUT',
      'recorded_at', v_now
    );

  ELSE
    RAISE EXCEPTION 'INVALID_ATTENDANCE_ACTION';
  END IF;
END;
$$;

-- 2.6 open_store (Atomic store open + pre-open attendance backfill + required open manuals check)
CREATE OR REPLACE FUNCTION public.open_store(
  p_actor_auth_user_id uuid,
  p_prev_handover_confirmed boolean,
  p_open_checklist_snapshot jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_bdate date;
  v_open_op public.daily_operations%ROWTYPE;
  v_existing_op public.daily_operations%ROWTYPE;
  v_op_id uuid;
  v_linked_count integer := 0;
  v_missing_required integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF NOT COALESCE(p_prev_handover_confirmed, false) THEN
    RAISE EXCEPTION 'PREV_HANDOVER_CONFIRM_REQUIRED';
  END IF;

  IF p_open_checklist_snapshot IS NULL OR jsonb_typeof(p_open_checklist_snapshot) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_CHECKLIST_SNAPSHOT';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  v_bdate := public.kst_business_date(v_now);
  PERFORM public._assert_month_unlocked(v_actor.store_id, v_bdate);

  -- Check if any operation is currently OPENED
  SELECT * INTO v_open_op
  FROM public.daily_operations
  WHERE store_id = v_actor.store_id
    AND status = 'OPENED'
  LIMIT 1;

  IF FOUND THEN
    IF v_open_op.business_date <> v_bdate THEN
      RAISE EXCEPTION 'PREV_OPERATION_UNCLOSED:%', v_open_op.business_date;
    ELSE
      RAISE EXCEPTION 'OPERATION_ALREADY_OPEN:%', v_bdate;
    END IF;
  END IF;

  -- Check if target business_date was already CLOSED
  SELECT * INTO v_existing_op
  FROM public.daily_operations
  WHERE store_id = v_actor.store_id
    AND business_date = v_bdate;

  IF FOUND AND v_existing_op.status = 'CLOSED' THEN
    RAISE EXCEPTION 'OPERATION_CLOSED:%', v_bdate;
  END IF;

  -- Role-specific open permission checks
  IF v_actor.role = 'MANAGER' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.attendance_logs
      WHERE store_id = v_actor.store_id
        AND business_date = v_bdate
        AND profile_id = v_actor.id
        AND clock_in_at IS NOT NULL
        AND COALESCE(no_open_resolution, '') <> 'VOID'
    ) THEN
      RAISE EXCEPTION 'CLOCK_IN_REQUIRED_FOR_OPEN';
    END IF;
  ELSIF v_actor.role = 'CREW' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.shifts
      WHERE store_id = v_actor.store_id
        AND business_date = v_bdate
        AND profile_id = v_actor.id
        AND is_open_shift = true
        AND is_absent = false
    ) THEN
      RAISE EXCEPTION 'OPEN_SHIFT_ASSIGNMENT_REQUIRED';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.attendance_logs
      WHERE store_id = v_actor.store_id
        AND business_date = v_bdate
        AND profile_id = v_actor.id
        AND clock_in_at IS NOT NULL
        AND COALESCE(no_open_resolution, '') <> 'VOID'
    ) THEN
      RAISE EXCEPTION 'CLOCK_IN_REQUIRED_FOR_OPEN';
    END IF;
  END IF;

  -- Verify all required OPEN manuals are checked in snapshot
  SELECT COUNT(*)
  INTO v_missing_required
  FROM public.operation_manuals AS m
  WHERE m.store_id = v_actor.store_id
    AND m.phase = 'OPEN'
    AND m.is_required = true
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_open_checklist_snapshot) AS item
      WHERE item ->> 'manual_id' = m.id::text
        AND COALESCE((item ->> 'checked')::boolean, false) = true
    );

  IF v_missing_required > 0 THEN
    RAISE EXCEPTION 'REQUIRED_OPEN_MANUAL_UNCHECKED';
  END IF;

  INSERT INTO public.daily_operations (
    store_id, business_date, status, opened_by, opened_at,
    prev_handover_confirmed_at, open_checklist_snapshot
  )
  VALUES (
    v_actor.store_id, v_bdate, 'OPENED', v_actor.id, v_now,
    v_now, p_open_checklist_snapshot
  )
  RETURNING id INTO v_op_id;

  -- Atomically backfill pre-open unlinked attendance logs for the same business_date
  UPDATE public.attendance_logs
  SET operation_id = v_op_id
  WHERE store_id = v_actor.store_id
    AND business_date = v_bdate
    AND operation_id IS NULL
    AND no_open_resolution IS NULL;

  GET DIAGNOSTICS v_linked_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'operation_id', v_op_id,
    'business_date', v_bdate,
    'opened_at', v_now,
    'linked_attendance_count', v_linked_count
  );
END;
$$;

-- 2.7 adjust_attendance (OWNER/MANAGER; direct correction, post-close break edit, or no-open WORKED/VOID resolution)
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
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_att public.attendance_logs%ROWTYPE;
  v_op public.daily_operations%ROWTYPE;
  v_att_id uuid;
  v_pay_type public.pay_type;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);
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
      IF COALESCE(p_clock_in_at, v_att.clock_in_at) IS NULL
         OR COALESCE(p_clock_out_at, v_att.clock_out_at) IS NULL
         OR COALESCE(p_clock_out_at, v_att.clock_out_at) <= COALESCE(p_clock_in_at, v_att.clock_in_at) THEN
        RAISE EXCEPTION 'INVALID_CLOCK_ORDER';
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

      UPDATE public.attendance_logs
      SET clock_in_at = COALESCE(p_clock_in_at, clock_in_at),
          clock_out_at = COALESCE(p_clock_out_at, clock_out_at),
          break_minutes = COALESCE(p_break_minutes, break_minutes),
          no_open_resolution = 'WORKED',
          status = 'ADJUSTED',
          adjusted_by = v_actor.id,
          adjusted_at = v_now,
          adjustment_reason = trim(p_reason)
      WHERE id = v_att.id;
    ELSE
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
      'status', 'ADJUSTED'
    );
  END IF;

  -- Case 2: Break-only edit on an existing completed row (preserves NORMAL GPS status)
  IF COALESCE(p_break_only, false) THEN
    IF v_att.id IS NULL OR v_att.clock_in_at IS NULL OR v_att.clock_out_at IS NULL THEN
      RAISE EXCEPTION 'COMPLETED_ATTENDANCE_REQUIRED';
    END IF;

    IF p_break_minutes IS NULL OR p_break_minutes < 0 THEN
      RAISE EXCEPTION 'INVALID_BREAK_MINUTES';
    END IF;

    IF (p_break_minutes * 60) > EXTRACT(EPOCH FROM (v_att.clock_out_at - v_att.clock_in_at)) THEN
      RAISE EXCEPTION 'BREAK_EXCEEDS_WORK_DURATION';
    END IF;

    UPDATE public.attendance_logs
    SET break_minutes = p_break_minutes
    WHERE id = v_att.id;

    RETURN jsonb_build_object(
      'attendance_id', v_att.id,
      'business_date', p_business_date,
      'break_minutes', p_break_minutes,
      'status', v_att.status
    );
  END IF;

  -- Case 3: Full attendance adjustment / direct time entry
  IF trim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED';
  END IF;

  IF p_clock_in_at IS NULL OR p_clock_out_at IS NULL OR p_clock_out_at <= p_clock_in_at THEN
    RAISE EXCEPTION 'INVALID_CLOCK_ORDER';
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

  RETURN jsonb_build_object(
    'attendance_id', v_att_id,
    'business_date', p_business_date,
    'status', 'ADJUSTED'
  );
END;
$$;

-- 2.8 mark_shift_absent (OWNER/MANAGER; marks unattended shift as absent with payroll lock check)
CREATE OR REPLACE FUNCTION public.mark_shift_absent(
  p_actor_auth_user_id uuid,
  p_shift_id uuid,
  p_absent_note text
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
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  IF trim(COALESCE(p_absent_note, '')) = '' THEN
    RAISE EXCEPTION 'ABSENT_NOTE_REQUIRED';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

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
    FROM public.attendance_logs AS a
    WHERE a.store_id = v_actor.store_id
      AND a.business_date = v_shift.business_date
      AND a.profile_id = v_shift.profile_id
      AND COALESCE(a.no_open_resolution, '') <> 'VOID'
  ) THEN
    RAISE EXCEPTION 'SHIFT_ALREADY_ATTENDED';
  END IF;

  UPDATE public.shifts
  SET is_absent = true,
      absent_note = trim(p_absent_note)
  WHERE id = v_shift.id;

  RETURN jsonb_build_object(
    'shift_id', v_shift.id,
    'business_date', v_shift.business_date,
    'is_absent', true
  );
END;
$$;

-- 2.9 close_store (Atomic: optional manager self clock-out + batch break_minutes confirmation + CLOSED)
CREATE OR REPLACE FUNCTION public.close_store(
  p_actor_auth_user_id uuid,
  p_operation_id uuid,
  p_attendance_confirmed boolean,
  p_break_minutes_map jsonb DEFAULT '{}'::jsonb,
  p_close_checklist_snapshot jsonb DEFAULT '[]'::jsonb,
  p_closing_handover_memo text DEFAULT NULL,
  p_no_handover_issue boolean DEFAULT false,
  p_clock_out_self boolean DEFAULT false,
  p_self_lat double precision DEFAULT NULL,
  p_self_lng double precision DEFAULT NULL,
  p_self_distance_m double precision DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_op public.daily_operations%ROWTYPE;
  v_self_att public.attendance_logs%ROWTYPE;
  v_self_clocked_out boolean := false;
  v_rec RECORD;
  v_term public.employee_pay_terms%ROWTYPE;
  v_break integer;
  v_raw_break text;
  v_missing_required integer := 0;
  v_pending_supplies integer := 0;
  v_urgent_supplies integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  IF p_close_checklist_snapshot IS NULL OR jsonb_typeof(p_close_checklist_snapshot) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_CHECKLIST_SNAPSHOT';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  SELECT * INTO v_op
  FROM public.daily_operations
  WHERE id = p_operation_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OPERATION_NOT_FOUND';
  END IF;

  IF v_op.status <> 'OPENED' THEN
    RAISE EXCEPTION 'OPERATION_ALREADY_CLOSED';
  END IF;

  PERFORM public._assert_month_unlocked(v_actor.store_id, v_op.business_date);

  -- Step 1: Optional MANAGER simultaneous self clock-out (atomic; rolled back if any close check fails)
  IF COALESCE(p_clock_out_self, false) THEN
    IF v_actor.role <> 'MANAGER' THEN
      RAISE EXCEPTION 'SELF_CLOCK_OUT_ONLY_FOR_MANAGER';
    END IF;

    SELECT * INTO v_self_att
    FROM public.attendance_logs
    WHERE store_id = v_actor.store_id
      AND business_date = v_op.business_date
      AND profile_id = v_actor.id
      AND clock_in_at IS NOT NULL
      AND clock_out_at IS NULL
      AND COALESCE(no_open_resolution, '') <> 'VOID'
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_CLOCKED_IN';
    END IF;

    IF v_now <= v_self_att.clock_in_at THEN
      RAISE EXCEPTION 'INVALID_CLOCK_OUT_TIME';
    END IF;

    UPDATE public.attendance_logs
    SET clock_out_at = v_now,
        clock_out_lat = p_self_lat,
        clock_out_lng = p_self_lng,
        clock_out_distance_m = p_self_distance_m
    WHERE id = v_self_att.id;

    v_self_clocked_out := true;
  END IF;

  -- Step 2: Check unresolved attendance (non-OWNER unclosed) & unresolved shifts
  IF EXISTS (
    SELECT 1
    FROM public.attendance_logs AS a
    JOIN public.profiles AS p ON p.id = a.profile_id
    WHERE a.store_id = v_actor.store_id
      AND a.business_date = v_op.business_date
      AND p.role <> 'OWNER'
      AND COALESCE(a.no_open_resolution, '') <> 'VOID'
      AND (a.clock_in_at IS NULL OR a.clock_out_at IS NULL)
  ) THEN
    RAISE EXCEPTION 'UNCLOSED_ATTENDANCE_EXISTS';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.shifts AS s
    JOIN public.profiles AS p ON p.id = s.profile_id
    WHERE s.store_id = v_actor.store_id
      AND s.business_date = v_op.business_date
      AND p.role <> 'OWNER'
      AND s.is_absent = false
      AND NOT EXISTS (
        SELECT 1
        FROM public.attendance_logs AS a
        WHERE a.store_id = s.store_id
          AND a.business_date = s.business_date
          AND a.profile_id = s.profile_id
          AND COALESCE(a.no_open_resolution, '') <> 'VOID'
      )
  ) THEN
    RAISE EXCEPTION 'UNRESOLVED_SHIFT_EXISTS';
  END IF;

  -- Step 3: Batch-confirm break_minutes for all completed hourly attendance rows on this business_date
  --         (Zero-friction: unmodified rows default to employee_pay_terms.default_break_minutes, default 0)
  FOR v_rec IN
    SELECT a.id, a.profile_id, a.clock_in_at, a.clock_out_at, a.break_minutes
    FROM public.attendance_logs AS a
    JOIN public.profiles AS p ON p.id = a.profile_id
    WHERE a.store_id = v_actor.store_id
      AND a.business_date = v_op.business_date
      AND p.role <> 'OWNER'
      AND COALESCE(a.no_open_resolution, '') <> 'VOID'
      AND a.clock_in_at IS NOT NULL
      AND a.clock_out_at IS NOT NULL
    FOR UPDATE OF a
  LOOP
    SELECT * INTO v_term
    FROM public.employee_pay_terms AS t
    WHERE t.profile_id = v_rec.profile_id
      AND t.effective_from <= v_op.business_date
    ORDER BY t.effective_from DESC
    LIMIT 1;

    IF FOUND AND v_term.pay_type = 'HOURLY' THEN
      v_raw_break := NULL;
      IF p_break_minutes_map IS NOT NULL AND jsonb_typeof(p_break_minutes_map) = 'object' THEN
        v_raw_break := COALESCE(
          p_break_minutes_map ->> v_rec.id::text,
          p_break_minutes_map ->> v_rec.profile_id::text
        );
      END IF;

      IF v_raw_break IS NOT NULL THEN
        v_break := v_raw_break::integer;
      ELSE
        v_break := COALESCE(v_rec.break_minutes, v_term.default_break_minutes, 0);
      END IF;

      IF v_break < 0
         OR (v_break * 60) > EXTRACT(EPOCH FROM (v_rec.clock_out_at - v_rec.clock_in_at)) THEN
        RAISE EXCEPTION 'INVALID_BREAK_MINUTES:%', v_rec.id;
      END IF;

      UPDATE public.attendance_logs
      SET break_minutes = v_break
      WHERE id = v_rec.id;
    END IF;
  END LOOP;

  -- Step 4: Admin confirmation, required CLOSE manuals, handover memo validation
  IF NOT COALESCE(p_attendance_confirmed, false) THEN
    RAISE EXCEPTION 'ATTENDANCE_CONFIRM_REQUIRED';
  END IF;

  SELECT COUNT(*)
  INTO v_missing_required
  FROM public.operation_manuals AS m
  WHERE m.store_id = v_actor.store_id
    AND m.phase = 'CLOSE'
    AND m.is_required = true
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_close_checklist_snapshot) AS item
      WHERE item ->> 'manual_id' = m.id::text
        AND COALESCE((item ->> 'checked')::boolean, false) = true
    );

  IF v_missing_required > 0 THEN
    RAISE EXCEPTION 'REQUIRED_CLOSE_MANUAL_UNCHECKED';
  END IF;

  IF NOT COALESCE(p_no_handover_issue, false)
     AND trim(COALESCE(p_closing_handover_memo, '')) = '' THEN
    RAISE EXCEPTION 'HANDOVER_MEMO_REQUIRED';
  END IF;

  IF p_closing_handover_memo IS NOT NULL AND char_length(p_closing_handover_memo) > 1000 THEN
    RAISE EXCEPTION 'HANDOVER_MEMO_TOO_LONG';
  END IF;

  -- Step 5: Finalize CLOSED
  UPDATE public.daily_operations
  SET status = 'CLOSED',
      attendance_confirmed_at = v_now,
      close_checklist_snapshot = p_close_checklist_snapshot,
      closing_handover_memo = CASE
        WHEN COALESCE(p_no_handover_issue, false) THEN NULL
        ELSE trim(p_closing_handover_memo)
      END,
      no_handover_issue = COALESCE(p_no_handover_issue, false),
      closed_by = v_actor.id,
      closed_at = v_now
  WHERE id = v_op.id;

  SELECT
    COUNT(*) FILTER (WHERE status = 'NEEDED'),
    COUNT(*) FILTER (WHERE status = 'NEEDED' AND urgency = 'URGENT')
  INTO v_pending_supplies, v_urgent_supplies
  FROM public.supply_requests
  WHERE store_id = v_actor.store_id;

  RETURN jsonb_build_object(
    'operation_id', v_op.id,
    'business_date', v_op.business_date,
    'closed_at', v_now,
    'self_clocked_out', v_self_clocked_out,
    'pending_supplies_count', COALESCE(v_pending_supplies, 0),
    'urgent_supplies_count', COALESCE(v_urgent_supplies, 0)
  );
END;
$$;

-- 2.10 Shift management RPCs (create_shift, update_shift, delete_shift, review_shift)
CREATE OR REPLACE FUNCTION public.create_shift(
  p_actor_auth_user_id uuid,
  p_profile_id uuid,
  p_business_date date,
  p_scheduled_start_at timestamptz,
  p_scheduled_end_at timestamptz,
  p_is_open_shift boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_shift_id uuid;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);
  PERFORM public._assert_month_unlocked(v_actor.store_id, p_business_date);

  IF EXISTS (
    SELECT 1
    FROM public.daily_operations
    WHERE store_id = v_actor.store_id
      AND business_date = p_business_date
      AND status = 'CLOSED'
  ) THEN
    RAISE EXCEPTION 'OPERATION_CLOSED';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_profile_id
      AND store_id = v_actor.store_id
      AND is_active = true
      AND role <> 'OWNER'
  ) THEN
    RAISE EXCEPTION 'INVALID_SHIFT_PROFILE';
  END IF;

  IF p_scheduled_end_at <= p_scheduled_start_at THEN
    RAISE EXCEPTION 'INVALID_SHIFT_TIME_RANGE';
  END IF;

  INSERT INTO public.shifts (
    store_id, profile_id, business_date,
    scheduled_start_at, scheduled_end_at, is_open_shift
  )
  VALUES (
    v_actor.store_id, p_profile_id, p_business_date,
    p_scheduled_start_at, p_scheduled_end_at, COALESCE(p_is_open_shift, false)
  )
  RETURNING id INTO v_shift_id;

  RETURN jsonb_build_object(
    'shift_id', v_shift_id,
    'business_date', p_business_date
  );
END;
$$;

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
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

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

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_profile_id
      AND store_id = v_actor.store_id
      AND is_active = true
      AND role <> 'OWNER'
  ) THEN
    RAISE EXCEPTION 'INVALID_SHIFT_PROFILE';
  END IF;

  IF p_scheduled_end_at <= p_scheduled_start_at THEN
    RAISE EXCEPTION 'INVALID_SHIFT_TIME_RANGE';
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

CREATE OR REPLACE FUNCTION public.delete_shift(
  p_actor_auth_user_id uuid,
  p_shift_id uuid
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
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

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

  DELETE FROM public.shifts WHERE id = v_shift.id;

  RETURN jsonb_build_object(
    'deleted_shift_id', v_shift.id,
    'business_date', v_shift.business_date
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.review_shift(
  p_actor_auth_user_id uuid,
  p_shift_id uuid,
  p_decision public.shift_request_status
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'INVALID_REVIEW_DECISION';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  SELECT * INTO v_shift
  FROM public.shifts
  WHERE id = p_shift_id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIFT_NOT_FOUND';
  END IF;

  IF v_shift.request_status <> 'PENDING' THEN
    RAISE EXCEPTION 'SHIFT_NOT_PENDING';
  END IF;

  PERFORM public._assert_month_unlocked(v_actor.store_id, v_shift.business_date);

  IF p_decision = 'APPROVED' THEN
    IF EXISTS (
      SELECT 1
      FROM public.daily_operations
      WHERE store_id = v_actor.store_id
        AND business_date = v_shift.business_date
        AND status = 'CLOSED'
    ) THEN
      RAISE EXCEPTION 'OPERATION_CLOSED';
    END IF;

    IF v_shift.requested_substitute_id IS NOT NULL THEN
      IF v_shift.requested_substitute_id = v_shift.profile_id
         OR NOT EXISTS (
           SELECT 1
           FROM public.profiles
           WHERE id = v_shift.requested_substitute_id
             AND store_id = v_actor.store_id
             AND is_active = true
             AND role <> 'OWNER'
         ) THEN
        RAISE EXCEPTION 'INVALID_SUBSTITUTE_PROFILE';
      END IF;
    END IF;

    UPDATE public.shifts
    SET original_profile_id = CASE
          WHEN v_shift.requested_substitute_id IS NOT NULL
            THEN COALESCE(original_profile_id, profile_id)
          ELSE original_profile_id
        END,
        profile_id = COALESCE(v_shift.requested_substitute_id, profile_id),
        scheduled_start_at = COALESCE(v_shift.requested_start_at, scheduled_start_at),
        scheduled_end_at = COALESCE(v_shift.requested_end_at, scheduled_end_at),
        request_status = 'APPROVED',
        reviewed_by = v_actor.id,
        reviewed_at = v_now
    WHERE id = v_shift.id;
  ELSE
    UPDATE public.shifts
    SET request_status = 'REJECTED',
        reviewed_by = v_actor.id,
        reviewed_at = v_now
    WHERE id = v_shift.id;
  END IF;

  RETURN jsonb_build_object(
    'shift_id', v_shift.id,
    'business_date', v_shift.business_date,
    'request_status', p_decision,
    'reviewed_at', v_now
  );
END;
$$;

-- 2.11 confirm_payroll (OWNER only; atomic payroll_runs + immutable payroll_snapshots)
CREATE OR REPLACE FUNCTION public.confirm_payroll(
  p_actor_auth_user_id uuid,
  p_year_month char(7),
  p_adjustments jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor public.profiles%ROWTYPE;
  v_month_start date;
  v_month_end date;
  v_next_month_start date;
  v_confirmable_at timestamptz;
  v_existing_run public.payroll_runs%ROWTYPE;
  v_unresolved jsonb := '[]'::jsonb;
  v_issue RECORD;
  v_emp RECORD;
  v_att RECORD;
  v_term public.employee_pay_terms%ROWTYPE;
  v_month_term public.employee_pay_terms%ROWTYPE;
  v_total_seconds numeric;
  v_total_work_minutes integer;
  v_hourly_numerator numeric;
  v_breakdown jsonb;
  v_base_pay integer;
  v_adj_obj jsonb;
  v_adj_amount integer;
  v_adj_note text;
  v_total_pay integer;
  v_adjusted_count integer;
  v_snapshot_count integer := 0;
  v_existing_snapshots jsonb;
BEGIN
  SELECT * INTO v_actor
  FROM public.profiles
  WHERE auth_user_id = p_actor_auth_user_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_actor.role <> 'OWNER' THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE';
  END IF;

  IF p_year_month IS NULL OR p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'INVALID_YEAR_MONTH';
  END IF;

  PERFORM public._lock_store(v_actor.store_id);

  -- Idempotent return if already confirmed
  SELECT * INTO v_existing_run
  FROM public.payroll_runs
  WHERE store_id = v_actor.store_id
    AND year_month = p_year_month;

  IF FOUND THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(ps) ORDER BY ps.profile_id), '[]'::jsonb)
    INTO v_existing_snapshots
    FROM public.payroll_snapshots AS ps
    WHERE ps.store_id = v_actor.store_id
      AND ps.year_month = p_year_month;

    RETURN jsonb_build_object(
      'ok', true,
      'already_confirmed', true,
      'year_month', p_year_month,
      'confirmed_at', v_existing_run.confirmed_at,
      'snapshots', v_existing_snapshots
    );
  END IF;

  v_month_start := to_date(p_year_month || '-01', 'YYYY-MM-DD');
  v_next_month_start := (v_month_start + interval '1 month')::date;
  v_month_end := v_next_month_start - 1;
  v_confirmable_at := (v_next_month_start::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Seoul';

  IF v_now < v_confirmable_at THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'PAYROLL_MONTH_NOT_ENDED',
      'year_month', p_year_month,
      'confirmable_at', v_confirmable_at
    );
  END IF;

  -- Check 1: Unclosed daily_operations in target month
  FOR v_issue IN
    SELECT op.business_date
    FROM public.daily_operations AS op
    WHERE op.store_id = v_actor.store_id
      AND op.business_date BETWEEN v_month_start AND v_month_end
      AND op.status <> 'CLOSED'
    ORDER BY op.business_date
  LOOP
    v_unresolved := v_unresolved || jsonb_build_array(jsonb_build_object(
      'business_date', v_issue.business_date,
      'profile_id', NULL,
      'name', NULL,
      'reason', 'OPEN_OPERATION'
    ));
  END LOOP;

  -- Check 2: Unlinked or unclosed non-OWNER attendance logs in target month
  FOR v_issue IN
    SELECT a.business_date, a.profile_id, p.name, a.operation_id, a.no_open_resolution,
           a.clock_in_at, a.clock_out_at
    FROM public.attendance_logs AS a
    JOIN public.profiles AS p ON p.id = a.profile_id
    LEFT JOIN public.daily_operations AS op ON op.id = a.operation_id
    WHERE a.store_id = v_actor.store_id
      AND a.business_date BETWEEN v_month_start AND v_month_end
      AND p.role <> 'OWNER'
      AND COALESCE(a.no_open_resolution, '') <> 'VOID'
      AND (
        (a.operation_id IS NULL AND a.no_open_resolution IS NULL)
        OR a.clock_in_at IS NULL
        OR a.clock_out_at IS NULL
        OR (a.operation_id IS NOT NULL AND COALESCE(op.status::text, '') <> 'CLOSED')
      )
    ORDER BY a.business_date, p.name
  LOOP
    v_unresolved := v_unresolved || jsonb_build_array(jsonb_build_object(
      'business_date', v_issue.business_date,
      'profile_id', v_issue.profile_id,
      'name', v_issue.name,
      'reason', CASE
        WHEN v_issue.operation_id IS NULL AND v_issue.no_open_resolution IS NULL THEN 'UNLINKED_ATTENDANCE'
        WHEN v_issue.clock_in_at IS NULL OR v_issue.clock_out_at IS NULL THEN 'UNCLOSED_ATTENDANCE'
        ELSE 'OPERATION_NOT_CLOSED'
      END
    ));
  END LOOP;

  -- Check 3: Eligible payout targets — pay terms & hourly break confirmation
  FOR v_emp IN
    SELECT DISTINCT p.id AS profile_id, p.name, ep.employment_started_on, ep.employment_ended_on
    FROM public.profiles AS p
    LEFT JOIN public.employee_pay_profiles AS ep
      ON ep.profile_id = p.id AND ep.store_id = p.store_id
    WHERE p.store_id = v_actor.store_id
      AND p.role <> 'OWNER'
      AND (
        (
          ep.employment_started_on IS NOT NULL
          AND ep.employment_started_on <= v_month_end
          AND (ep.employment_ended_on IS NULL OR ep.employment_ended_on >= v_month_start)
        )
        OR EXISTS (
          SELECT 1
          FROM public.attendance_logs AS a
          LEFT JOIN public.daily_operations AS op ON op.id = a.operation_id
          WHERE a.store_id = p.store_id
            AND a.profile_id = p.id
            AND a.business_date BETWEEN v_month_start AND v_month_end
            AND a.clock_in_at IS NOT NULL
            AND a.clock_out_at IS NOT NULL
            AND (
              (a.operation_id IS NOT NULL AND op.status = 'CLOSED')
              OR (a.operation_id IS NULL AND a.no_open_resolution = 'WORKED')
            )
        )
      )
    ORDER BY p.name
  LOOP
    -- Effective monthly term (latest term on or before month_end, preferring first active date in month)
    SELECT * INTO v_month_term
    FROM public.employee_pay_terms AS t
    WHERE t.profile_id = v_emp.profile_id
      AND t.effective_from <= GREATEST(v_month_start, COALESCE(v_emp.employment_started_on, v_month_start))
    ORDER BY t.effective_from DESC
    LIMIT 1;

    IF NOT FOUND THEN
      SELECT * INTO v_month_term
      FROM public.employee_pay_terms AS t
      WHERE t.profile_id = v_emp.profile_id
        AND t.effective_from <= v_month_end
      ORDER BY t.effective_from DESC
      LIMIT 1;
    END IF;

    IF NOT FOUND THEN
      v_unresolved := v_unresolved || jsonb_build_array(jsonb_build_object(
        'business_date', v_month_start,
        'profile_id', v_emp.profile_id,
        'name', v_emp.name,
        'reason', 'MISSING_PAY_TERM'
      ));
      CONTINUE;
    END IF;

    -- Verify every countable attendance log for this employee has a pay term and (if HOURLY) confirmed break_minutes
    FOR v_att IN
      SELECT a.business_date, a.break_minutes
      FROM public.attendance_logs AS a
      LEFT JOIN public.daily_operations AS op ON op.id = a.operation_id
      WHERE a.store_id = v_actor.store_id
        AND a.profile_id = v_emp.profile_id
        AND a.business_date BETWEEN v_month_start AND v_month_end
        AND a.clock_in_at IS NOT NULL
        AND a.clock_out_at IS NOT NULL
        AND (
          (a.operation_id IS NOT NULL AND op.status = 'CLOSED')
          OR (a.operation_id IS NULL AND a.no_open_resolution = 'WORKED')
        )
      ORDER BY a.business_date
    LOOP
      SELECT * INTO v_term
      FROM public.employee_pay_terms AS t
      WHERE t.profile_id = v_emp.profile_id
        AND t.effective_from <= v_att.business_date
      ORDER BY t.effective_from DESC
      LIMIT 1;

      IF NOT FOUND THEN
        v_unresolved := v_unresolved || jsonb_build_array(jsonb_build_object(
          'business_date', v_att.business_date,
          'profile_id', v_emp.profile_id,
          'name', v_emp.name,
          'reason', 'MISSING_PAY_TERM'
        ));
      ELSIF v_term.pay_type = 'HOURLY' AND v_att.break_minutes IS NULL THEN
        v_unresolved := v_unresolved || jsonb_build_array(jsonb_build_object(
          'business_date', v_att.business_date,
          'profile_id', v_emp.profile_id,
          'name', v_emp.name,
          'reason', 'BREAK_MINUTES_UNCONFIRMED'
        ));
      END IF;
    END LOOP;
  END LOOP;

  IF jsonb_array_length(v_unresolved) > 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'PAYROLL_UNRESOLVED',
      'year_month', p_year_month,
      'unresolved', v_unresolved
    );
  END IF;

  -- All validations passed: atomically insert payroll_runs + immutable payroll_snapshots
  INSERT INTO public.payroll_runs (store_id, year_month, confirmed_by, confirmed_at)
  VALUES (v_actor.store_id, p_year_month, v_actor.id, v_now);

  FOR v_emp IN
    SELECT DISTINCT p.id AS profile_id, p.name, ep.employment_started_on, ep.employment_ended_on
    FROM public.profiles AS p
    LEFT JOIN public.employee_pay_profiles AS ep
      ON ep.profile_id = p.id AND ep.store_id = p.store_id
    WHERE p.store_id = v_actor.store_id
      AND p.role <> 'OWNER'
      AND (
        (
          ep.employment_started_on IS NOT NULL
          AND ep.employment_started_on <= v_month_end
          AND (ep.employment_ended_on IS NULL OR ep.employment_ended_on >= v_month_start)
        )
        OR EXISTS (
          SELECT 1
          FROM public.attendance_logs AS a
          LEFT JOIN public.daily_operations AS op ON op.id = a.operation_id
          WHERE a.store_id = p.store_id
            AND a.profile_id = p.id
            AND a.business_date BETWEEN v_month_start AND v_month_end
            AND a.clock_in_at IS NOT NULL
            AND a.clock_out_at IS NOT NULL
            AND (
              (a.operation_id IS NOT NULL AND op.status = 'CLOSED')
              OR (a.operation_id IS NULL AND a.no_open_resolution = 'WORKED')
            )
        )
      )
    ORDER BY p.id
  LOOP
    SELECT * INTO v_month_term
    FROM public.employee_pay_terms AS t
    WHERE t.profile_id = v_emp.profile_id
      AND t.effective_from <= GREATEST(v_month_start, COALESCE(v_emp.employment_started_on, v_month_start))
    ORDER BY t.effective_from DESC
    LIMIT 1;

    IF NOT FOUND THEN
      SELECT * INTO v_month_term
      FROM public.employee_pay_terms AS t
      WHERE t.profile_id = v_emp.profile_id
        AND t.effective_from <= v_month_end
      ORDER BY t.effective_from DESC
      LIMIT 1;
    END IF;

    v_total_seconds := 0;
    v_hourly_numerator := 0;
    v_breakdown := '[]'::jsonb;
    v_adjusted_count := 0;

    FOR v_att IN
      SELECT a.business_date,
             EXTRACT(EPOCH FROM (a.clock_out_at - a.clock_in_at))::numeric AS worked_seconds,
             COALESCE(a.break_minutes, 0) AS break_minutes,
             a.status
      FROM public.attendance_logs AS a
      LEFT JOIN public.daily_operations AS op ON op.id = a.operation_id
      WHERE a.store_id = v_actor.store_id
        AND a.profile_id = v_emp.profile_id
        AND a.business_date BETWEEN v_month_start AND v_month_end
        AND a.clock_in_at IS NOT NULL
        AND a.clock_out_at IS NOT NULL
        AND (
          (a.operation_id IS NOT NULL AND op.status = 'CLOSED')
          OR (a.operation_id IS NULL AND a.no_open_resolution = 'WORKED')
        )
      ORDER BY a.business_date
    LOOP
      v_total_seconds := v_total_seconds + v_att.worked_seconds;
      IF v_att.status = 'ADJUSTED' THEN
        v_adjusted_count := v_adjusted_count + 1;
      END IF;

      IF v_month_term.pay_type = 'HOURLY' THEN
        SELECT * INTO v_term
        FROM public.employee_pay_terms AS t
        WHERE t.profile_id = v_emp.profile_id
          AND t.effective_from <= v_att.business_date
        ORDER BY t.effective_from DESC
        LIMIT 1;

        v_hourly_numerator := v_hourly_numerator
          + ((v_att.worked_seconds - (v_att.break_minutes::numeric * 60)) * v_term.hourly_wage::numeric);

        v_breakdown := v_breakdown || jsonb_build_array(jsonb_build_object(
          'business_date', v_att.business_date,
          'worked_seconds', trunc(v_att.worked_seconds),
          'break_minutes', v_att.break_minutes,
          'hourly_wage', v_term.hourly_wage
        ));
      END IF;
    END LOOP;

    v_total_work_minutes := floor(v_total_seconds / 60)::integer;

    IF v_month_term.pay_type = 'HOURLY' THEN
      v_base_pay := (
        div(v_hourly_numerator, 3600::numeric * v_month_term.rounding_unit::numeric)
        * v_month_term.rounding_unit::numeric
      )::integer;
    ELSE
      v_base_pay := v_month_term.monthly_salary;
    END IF;

    v_adj_amount := 0;
    v_adj_note := NULL;
    IF p_adjustments IS NOT NULL
       AND jsonb_typeof(p_adjustments) = 'object'
       AND p_adjustments ? v_emp.profile_id::text THEN
      v_adj_obj := p_adjustments -> v_emp.profile_id::text;
      v_adj_amount := COALESCE((v_adj_obj ->> 'adjustment_amount')::integer, 0);
      v_adj_note := NULLIF(trim(COALESCE(v_adj_obj ->> 'adjustment_note', '')), '');
    END IF;

    v_total_pay := GREATEST(0, v_base_pay + v_adj_amount);

    INSERT INTO public.payroll_snapshots (
      store_id, profile_id, year_month, pay_type_snapshot,
      total_work_minutes, rounding_unit_snapshot, monthly_salary_snapshot,
      base_pay, allowances_json, adjustment_amount, adjustment_note,
      total_pay, adjusted_count, confirmed_by, confirmed_at
    )
    VALUES (
      v_actor.store_id,
      v_emp.profile_id,
      p_year_month,
      v_month_term.pay_type,
      v_total_work_minutes,
      CASE WHEN v_month_term.pay_type = 'HOURLY' THEN v_month_term.rounding_unit ELSE NULL END,
      CASE WHEN v_month_term.pay_type = 'MONTHLY' THEN v_month_term.monthly_salary ELSE 0 END,
      v_base_pay,
      CASE
        WHEN v_month_term.pay_type = 'HOURLY'
          THEN jsonb_build_object('hourly_breakdown', v_breakdown)
        ELSE '{}'::jsonb
      END,
      v_adj_amount,
      v_adj_note,
      v_total_pay,
      v_adjusted_count,
      v_actor.id,
      v_now
    );

    v_snapshot_count := v_snapshot_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'already_confirmed', false,
    'year_month', p_year_month,
    'confirmed_at', v_now,
    'snapshot_count', v_snapshot_count
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Strict Execution Grants for Server-Only RPCs (service_role ONLY)
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.create_staff_profile(uuid, text, public.user_role, public.pay_type, integer, integer, date, integer, integer, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_staff_profile(uuid, text, public.user_role, public.pay_type, integer, integer, date, integer, integer, text, text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date) TO service_role;

REVOKE ALL ON FUNCTION public.deactivate_staff(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_staff(uuid, uuid, date) TO service_role;

REVOKE ALL ON FUNCTION public.reissue_invite_code(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reissue_invite_code(uuid, uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.record_attendance(uuid, text, double precision, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_attendance(uuid, text, double precision, double precision, double precision) TO service_role;

REVOKE ALL ON FUNCTION public.open_store(uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_store(uuid, boolean, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.adjust_attendance(uuid, uuid, date, timestamptz, timestamptz, integer, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_attendance(uuid, uuid, date, timestamptz, timestamptz, integer, text, text, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.mark_shift_absent(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_shift_absent(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.close_store(uuid, uuid, boolean, jsonb, jsonb, text, boolean, boolean, double precision, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_store(uuid, uuid, boolean, jsonb, jsonb, text, boolean, boolean, double precision, double precision, double precision) TO service_role;

REVOKE ALL ON FUNCTION public.create_shift(uuid, uuid, date, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_shift(uuid, uuid, date, timestamptz, timestamptz, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.delete_shift(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_shift(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.review_shift(uuid, uuid, public.shift_request_status) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_shift(uuid, uuid, public.shift_request_status) TO service_role;

REVOKE ALL ON FUNCTION public.confirm_payroll(uuid, char(7), jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payroll(uuid, char(7), jsonb) TO service_role;
