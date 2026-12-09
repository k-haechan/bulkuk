-- ============================================================================
-- M1 전체 리뷰 후속 정합성 보강 (GitHub Issue #55)
-- ============================================================================
-- 포함 범위
--   1. confirm_payroll           사장의 미퇴근 근태(출근 O·퇴근 X·VOID 아님)도 미해결 항목
--                                (UNCLOSED_ATTENDANCE)으로 돌려주고 확정을 보류한다.
--   2. update_staff_pay_profile  앞선 조건이 없는 첫 조건(중도 입사자의 입사일 조건)을 같은
--                                적용일로 정정할 때는 월중 변경 제한을 두지 않는다.
--   3. update_shift              담당자를 바꿀 때 대기 중 요청(SHIFT_REQUEST_PENDING)이나
--                                출근 기록(SHIFT_HAS_ATTENDANCE)이 있으면 거부한다.
--
-- 규칙 (기존 정의와 동일)
--   - 각 함수는 직전 정의(20261206000100 / 20261209000100)를 그대로 옮기고 위 지점만 바꾼다.
--   - SECURITY DEFINER + SET search_path = public, 서버 전용 RPC 는 service_role 에만 EXECUTE.
-- 결정 근거: docs/adr/0015
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. confirm_payroll
-- ----------------------------------------------------------------------------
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
  IF p_year_month IS NULL OR p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'INVALID_YEAR_MONTH';
  END IF;

  v_actor := public._lock_store_and_get_actor(p_actor_auth_user_id, ARRAY['OWNER']::public.user_role[]);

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

  -- Check 2: Unlinked or unclosed non-OWNER attendance logs in target month,
  --          plus OWNER rows that are clocked in but never clocked out.
  --   사장은 급여 대상이 아니지만, 확정 뒤에 남은 사장 미퇴근 행은 퇴근·보정·VOID 가
  --   PAYROLL_LOCKED 로 막히고 새 출근도 ALREADY_CLOCKED_IN 으로 막혀 앱으로 풀 수 없다.
  --   그래서 record_attendance 의 퇴근 조회와 같은 조건(출근 O·퇴근 X·VOID 아님)으로 확정을 보류한다.
  FOR v_issue IN
    SELECT a.business_date, a.profile_id, p.name, p.role, a.operation_id, a.no_open_resolution,
           a.clock_in_at, a.clock_out_at
    FROM public.attendance_logs AS a
    JOIN public.profiles AS p ON p.id = a.profile_id
    LEFT JOIN public.daily_operations AS op ON op.id = a.operation_id
    WHERE a.store_id = v_actor.store_id
      AND a.business_date BETWEEN v_month_start AND v_month_end
      AND COALESCE(a.no_open_resolution, '') <> 'VOID'
      AND (
        (
          p.role <> 'OWNER'
          AND (
            (a.operation_id IS NULL AND a.no_open_resolution IS NULL)
            OR a.clock_in_at IS NULL
            OR a.clock_out_at IS NULL
            OR (a.operation_id IS NOT NULL AND COALESCE(op.status::text, '') <> 'CLOSED')
          )
        )
        OR (
          p.role = 'OWNER'
          AND a.clock_in_at IS NOT NULL
          AND a.clock_out_at IS NULL
        )
      )
    ORDER BY a.business_date, p.name
  LOOP
    v_unresolved := v_unresolved || jsonb_build_array(jsonb_build_object(
      'business_date', v_issue.business_date,
      'profile_id', v_issue.profile_id,
      'name', v_issue.name,
      'reason', CASE
        WHEN v_issue.role = 'OWNER' THEN 'UNCLOSED_ATTENDANCE'
        WHEN v_issue.operation_id IS NULL AND v_issue.no_open_resolution IS NULL THEN 'UNLINKED_ATTENDANCE'
        WHEN v_issue.clock_in_at IS NULL OR v_issue.clock_out_at IS NULL THEN 'UNCLOSED_ATTENDANCE'
        ELSE 'OPERATION_NOT_CLOSED'
      END
    ));
  END LOOP;

  -- Check 3: Eligible payout targets (unified helper) — pay terms & hourly break confirmation
  FOR v_emp IN
    SELECT ep.profile_id, ep.name, ep.employment_started_on, ep.employment_ended_on
    FROM public._eligible_payroll_profiles(v_actor.store_id, v_month_start, v_month_end) AS ep
    ORDER BY ep.name, ep.profile_id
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

    IF NOT FOUND THEN
      v_unresolved := v_unresolved || jsonb_build_array(jsonb_build_object(
        'business_date', v_month_start,
        'profile_id', v_emp.profile_id,
        'name', v_emp.name,
        'reason', 'MISSING_PAY_TERM'
      ));
      CONTINUE;
    END IF;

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
    SELECT ep.profile_id, ep.name, ep.employment_started_on, ep.employment_ended_on
    FROM public._eligible_payroll_profiles(v_actor.store_id, v_month_start, v_month_end) AS ep
    ORDER BY ep.profile_id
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
-- 2. update_staff_pay_profile
-- ----------------------------------------------------------------------------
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
  p_employment_ended_on date DEFAULT NULL,
  p_clear_phone boolean DEFAULT false,
  p_clear_bank_account boolean DEFAULT false,
  p_clear_employment_ended_on boolean DEFAULT false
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
  v_base_term public.employee_pay_terms%ROWTYPE;
  v_prev_term public.employee_pay_terms%ROWTYPE;
  v_next_term public.employee_pay_terms%ROWTYPE;
  v_latest_locked_ym char(7);
  v_month_start date;
  v_month_end date;
  v_new_start date;
  v_new_end date;
  v_phone text;
  v_bank_account text;
  v_clear_phone boolean := COALESCE(p_clear_phone, false);
  v_clear_bank_account boolean := COALESCE(p_clear_bank_account, false);
  v_clear_end boolean := COALESCE(p_clear_employment_ended_on, false);
  v_resolved_rounding integer;
  v_break integer;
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

  SELECT * INTO v_pay_profile
  FROM public.employee_pay_profiles
  WHERE profile_id = v_target.id
    AND store_id = v_actor.store_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAY_PROFILE_NOT_FOUND';
  END IF;

  -- 빈 문자열은 "입력 없음"으로 본다(이전에는 '' 가 그대로 저장되었다).
  v_phone := NULLIF(trim(COALESCE(p_phone, '')), '');
  v_bank_account := NULLIF(trim(COALESCE(p_bank_account, '')), '');

  IF (v_clear_phone AND v_phone IS NOT NULL)
     OR (v_clear_bank_account AND v_bank_account IS NOT NULL)
     OR (v_clear_end AND p_employment_ended_on IS NOT NULL) THEN
    RAISE EXCEPTION 'CONFLICTING_CLEAR_AND_VALUE';
  END IF;

  -- 퇴사 처리된 프로필의 퇴사일을 비우면 _eligible_payroll_profiles 가 이후 모든 달의 지급
  -- 대상으로 잡는다(재직 여부가 아니라 퇴사일로 판정). 재활성화 흐름이 없으므로 막는다.
  IF v_clear_end AND v_target.is_active = false THEN
    RAISE EXCEPTION 'CANNOT_CLEAR_END_DATE_OF_INACTIVE_STAFF';
  END IF;

  SELECT MAX(year_month) INTO v_latest_locked_ym
  FROM public.payroll_runs
  WHERE store_id = v_actor.store_id;

  v_new_start := COALESCE(p_employment_started_on, v_pay_profile.employment_started_on);
  v_new_end := CASE
    WHEN v_clear_end THEN NULL
    ELSE COALESCE(p_employment_ended_on, v_pay_profile.employment_ended_on)
  END;

  IF v_new_start IS DISTINCT FROM v_pay_profile.employment_started_on
     OR v_new_end IS DISTINCT FROM v_pay_profile.employment_ended_on THEN
    PERFORM public._assert_employment_change_unlocks(
      v_actor.store_id,
      v_pay_profile.employment_started_on,
      v_pay_profile.employment_ended_on,
      v_new_start,
      v_new_end
    );
  END IF;

  UPDATE public.employee_pay_profiles
  SET phone = CASE
        WHEN v_clear_phone THEN NULL
        ELSE COALESCE(v_phone, phone)
      END,
      bank_account = CASE
        WHEN v_clear_bank_account THEN NULL
        ELSE COALESCE(v_bank_account, bank_account)
      END,
      employment_started_on = v_new_start,
      employment_ended_on = v_new_end
  WHERE profile_id = v_target.id;

  -- Optional new/updated effective-dated pay term
  IF p_effective_from IS NOT NULL AND p_pay_type IS NOT NULL THEN
    PERFORM public._assert_month_unlocked(v_actor.store_id, p_effective_from);

    IF v_latest_locked_ym IS NOT NULL
       AND to_char(p_effective_from, 'YYYY-MM') <= v_latest_locked_ym THEN
      RAISE EXCEPTION 'PAYROLL_LOCKED:%', v_latest_locked_ym;
    END IF;

    v_month_start := date_trunc('month', p_effective_from)::date;
    v_month_end := (v_month_start + interval '1 month - 1 day')::date;

    -- 적용일 시점에 유효하던 조건(같은 적용일을 덮어쓰는 경우 그 행 포함).
    -- 절사 단위·기본 휴게를 지정하지 않으면 이 조건의 값을 이어받는다.
    SELECT * INTO v_base_term
    FROM public.employee_pay_terms
    WHERE profile_id = v_target.id
      AND effective_from <= p_effective_from
    ORDER BY effective_from DESC
    LIMIT 1;

    v_resolved_rounding := CASE
      WHEN p_pay_type = 'HOURLY' AND v_base_term.pay_type = 'HOURLY'
        THEN COALESCE(p_rounding_unit, v_base_term.rounding_unit, 10)
      ELSE COALESCE(p_rounding_unit, 10)
    END;

    -- Mid-month term additions are allowed ONLY for hourly_wage changes with matching pay_type & rounding_unit
    IF p_effective_from > v_month_start THEN
      SELECT * INTO v_prev_term
      FROM public.employee_pay_terms
      WHERE profile_id = v_target.id
        AND effective_from < p_effective_from
      ORDER BY effective_from DESC
      LIMIT 1;

      IF NOT FOUND THEN
        -- 앞선 조건이 없는데 같은 적용일 조건이 있으면, 그것은 중도 입사자의 입사일 조건(첫 조건)이다.
        -- 첫 조건을 같은 적용일로 정정하는 것은 "월중 변경"이 아니므로 급여 형태·절사 단위 제한을
        -- 두지 않는다(확정된 달은 위에서 이미 거부). 다른 날짜에 새로 끼워 넣는 것은 계속 막는다.
        IF v_base_term.effective_from IS DISTINCT FROM p_effective_from THEN
          RAISE EXCEPTION 'MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM';
        END IF;
      ELSE
        v_resolved_rounding := COALESCE(p_rounding_unit, v_prev_term.rounding_unit, 10);

        IF p_pay_type <> 'HOURLY'
           OR v_prev_term.pay_type <> 'HOURLY'
           OR v_resolved_rounding <> v_prev_term.rounding_unit THEN
          RAISE EXCEPTION 'MID_MONTH_CHANGE_ONLY_HOURLY_WAGE_ALLOWED';
        END IF;
      END IF;
    END IF;

    -- Also verify no later term in the same calendar month conflicts in pay_type or rounding_unit
    SELECT * INTO v_next_term
    FROM public.employee_pay_terms
    WHERE profile_id = v_target.id
      AND effective_from > p_effective_from
      AND effective_from <= v_month_end
      AND (
        p_pay_type <> 'HOURLY'
        OR pay_type <> 'HOURLY'
        OR rounding_unit <> v_resolved_rounding
      )
    ORDER BY effective_from ASC
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'PAY_TERM_CONFLICT_IN_MONTH:%', v_next_term.effective_from;
    END IF;

    -- 바로 다음 조건이 이후 달의 "월중" 조건이면, 그 조건의 직전 조건은 지금 쓰는 이 조건이 된다.
    -- 월중 조건은 시급제·같은 절사 단위의 시급 변경만 허용하므로 여기서도 같은 규칙을 다시 확인한다
    -- (같은 적용일 덮어쓰기나 사이에 끼워 넣기로 규칙이 깨지는 것을 막는다).
    SELECT * INTO v_next_term
    FROM public.employee_pay_terms
    WHERE profile_id = v_target.id
      AND effective_from > p_effective_from
    ORDER BY effective_from ASC
    LIMIT 1;

    IF FOUND
       AND v_next_term.effective_from > date_trunc('month', v_next_term.effective_from)::date
       AND (
         p_pay_type <> 'HOURLY'
         OR v_next_term.pay_type <> 'HOURLY'
         OR v_next_term.rounding_unit <> v_resolved_rounding
       ) THEN
      RAISE EXCEPTION 'PAY_TERM_CONFLICT_WITH_LATER_TERM:%', v_next_term.effective_from;
    END IF;

    v_break := CASE
      WHEN p_pay_type = 'MONTHLY' THEN 0
      WHEN v_base_term.pay_type = 'HOURLY'
        THEN COALESCE(p_default_break_minutes, v_base_term.default_break_minutes, 0)
      ELSE COALESCE(p_default_break_minutes, 0)
    END;

    IF v_break < 0 THEN
      RAISE EXCEPTION 'INVALID_DEFAULT_BREAK_MINUTES';
    END IF;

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
      v_resolved_rounding,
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

-- ----------------------------------------------------------------------------
-- 3. update_shift
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 실행 권한 (시그니처는 그대로지만 재정의한 함수는 기존 마이그레이션처럼 다시 명시한다)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.confirm_payroll(uuid, char(7), jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payroll(uuid, char(7), jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date, boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date, boolean, boolean, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) TO service_role;
