-- ============================================================================
-- Bulkuk (벌컥) M1 직원 급여 프로필 수정에서 퇴사일 인자 제거 (PostgreSQL 17)
-- GitHub Issue #47 · ADR-0026
--
-- update_staff_pay_profile 은 p_employment_ended_on · p_clear_employment_ended_on 을 받았다.
-- 화면은 이 두 인자를 쓰지 않는다. 그런데 함수는 재직 중인 직원에게도 퇴사일을 받아서,
-- 요청을 직접 만들면 "재직 중인데 퇴사일이 있는" 상태가 생겼다. 급여 대상 판정
-- (_eligible_payroll_profiles)은 재직 여부가 아니라 퇴사일을 보므로, 그 직원은 퇴사일 다음 달부터
-- 급여 확정 대상에서 빠진다. 그 상태를 되돌리는 화면도 없다.
--
-- 퇴사일을 기록하는 곳을 퇴사 처리(deactivate_staff) 하나로 둔다.
--   - 15-인자 함수를 지우고 두 인자를 뺀 13-인자 함수를 만든다. 남겨 두면 이름 인자 호출이
--     두 함수 사이에서 모호해지고, 퇴사일을 넣는 길도 그대로 남는다.
--   - 본문은 20261210000100 의 정의에서 퇴사일 처리만 뺐다. 급여 조건·연락처·계좌·입사일 처리,
--     매장 잠금, 확정 월 보호, 오류 코드는 그대로다. CANNOT_CLEAR_END_DATE_OF_INACTIVE_STAFF 는
--     낼 일이 없어져 사라진다.
--   - 이미 저장된 employment_ended_on 값은 건드리지 않는다.
-- ============================================================================

DROP FUNCTION IF EXISTS public.update_staff_pay_profile(
  uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date, boolean, boolean, boolean
);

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
  p_clear_phone boolean DEFAULT false,
  p_clear_bank_account boolean DEFAULT false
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
  v_phone text;
  v_bank_account text;
  v_clear_phone boolean := COALESCE(p_clear_phone, false);
  v_clear_bank_account boolean := COALESCE(p_clear_bank_account, false);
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
     OR (v_clear_bank_account AND v_bank_account IS NOT NULL) THEN
    RAISE EXCEPTION 'CONFLICTING_CLEAR_AND_VALUE';
  END IF;

  SELECT MAX(year_month) INTO v_latest_locked_ym
  FROM public.payroll_runs
  WHERE store_id = v_actor.store_id;

  -- 퇴사일(employment_ended_on)은 이 함수가 읽기만 한다. 기록하는 곳은 deactivate_staff 하나다.
  v_new_start := COALESCE(p_employment_started_on, v_pay_profile.employment_started_on);

  IF v_new_start IS DISTINCT FROM v_pay_profile.employment_started_on THEN
    PERFORM public._assert_employment_change_unlocks(
      v_actor.store_id,
      v_pay_profile.employment_started_on,
      v_pay_profile.employment_ended_on,
      v_new_start,
      v_pay_profile.employment_ended_on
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
      employment_started_on = v_new_start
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

REVOKE ALL ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, boolean, boolean) TO service_role;
