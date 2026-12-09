-- ============================================================================
-- M1 RPC 입력 정합성 보강 (GitHub Issue #33 · M-2 / M-4 / M-7 / M-12 / Low / 필요 물품)
-- ============================================================================
-- 포함 범위
--   1. _generate_invite_code      초대 코드를 CSPRNG(gen_random_uuid) 바이트로 생성
--   2. invite_code_attempts       계정당 초대 코드 실패 횟수 제한(15분에 5회) 테이블 + 내부 헬퍼
--      redeem_invite_code         시도 제한, 잠금 순서(매장 → 프로필 → 코드) 통일
--      lookup_invite_code         본인 확인 미리보기용 서버 전용 조회(같은 시도 제한 공유)
--   3. update_staff_pay_profile   "비운다"(p_clear_*)와 "건드리지 않는다"(NULL) 구분,
--                                 기본 휴게·절사 단위 상속, 이후 달 월중 조건 정합성 재확인
--   4. adjust_attendance          미래 영업일·영업일과 맞지 않는 시각 거부, 휴게 단독 수정에도
--                                 보정자·시각·사유 기록, 알림용 서버 확정 값 반환
--   5. create_shift / update_shift / review_shift
--                                 같은 직원·같은 영업일 일정 중복 거부, 알림용 이름 반환
--   6. payroll_runs / payroll_snapshots  UPDATE·DELETE·TRUNCATE 차단 트리거(불변성 이중 방어)
--   7. supply_requests            구매 완료 건의 내용 수정을 사장만 가능하도록 트리거로 강제
--
-- 규칙 (기존 정의와 동일)
--   - SECURITY DEFINER + SET search_path = public, 참조 객체는 스키마 명시
--   - 서버 전용 RPC·내부 헬퍼는 PUBLIC / anon / authenticated 의 EXECUTE 회수
--   - 기존 데이터가 위반할 수 있는 제약·유니크 인덱스는 추가하지 않는다(검사는 RPC 안에서만).
-- 결정 근거: docs/adr/0012(근태 보정), 0013(초대 코드 시도 제한), 0014(근무 일정 1건)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 초대 코드 생성기
--    random() 은 예측 가능한 PRNG 이다. pgcrypto 의 gen_random_bytes 는 Supabase 에서는
--    extensions 스키마, CI 부트스트랩에서는 public 스키마에 있어 search_path = public 고정
--    함수에서 한쪽이 해석되지 않는다. PostgreSQL 13+ 코어의 pg_catalog.gen_random_uuid()
--    (pg_strong_random 기반)는 어디서나 해석되므로 그 바이트를 쓴다.
--    UUID v4 의 0~5번 바이트는 전부 난수다(6번=버전, 8번=변형 비트 제외).
--    32글자 알파벳이라 하위 5비트(& 31)만 쓰면 편향이 없다.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._generate_invite_code()
RETURNS char(6)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chars CONSTANT text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_try integer := 0;
  v_i integer;
BEGIN
  LOOP
    v_try := v_try + 1;
    IF v_try > 50 THEN
      RAISE EXCEPTION 'INVITE_CODE_GENERATION_FAILED';
    END IF;

    v_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    v_code := '';
    FOR v_i IN 0..5 LOOP
      v_code := v_code || substr(v_chars, (get_byte(v_bytes, v_i) & 31) + 1, 1);
    END LOOP;

    IF NOT EXISTS (SELECT 1 FROM public.invite_codes WHERE code = v_code) THEN
      RETURN v_code::char(6);
    END IF;
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. 초대 코드 시도 제한
--    아직 프로필이 없는 로그인 계정(auth.users) 단위로 실패 횟수를 센다.
--    매장에 속하지 않은 계정의 기록이라 store_id 가 없고, 클라이언트 접근 경로를 두지 않는다
--    (본인 행 UPDATE/DELETE 를 허용하면 스스로 카운터를 지울 수 있다).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invite_code_attempts (
  auth_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  last_failed_at timestamptz NULL
);

ALTER TABLE public.invite_code_attempts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.invite_code_attempts FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS invite_code_attempts_no_client_access ON public.invite_code_attempts;
CREATE POLICY invite_code_attempts_no_client_access
  ON public.invite_code_attempts AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- p_record_failure = false : 호출 계정의 행을 잠그고(없으면 만들고) 한도 초과면 거부한다.
--                            같은 계정의 동시 요청은 이 행 잠금에서 직렬화되므로, 병렬로 보내도
--                            한도를 넘겨 시도할 수 없다.
-- p_record_failure = true  : 실패 1회를 원자적으로 더한다.
-- 반환값: 현재 창에서 남은 시도 횟수.
CREATE OR REPLACE FUNCTION public._invite_attempt_guard(
  p_auth_user_id uuid,
  p_record_failure boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_max_failures CONSTANT integer := 5;
  c_window CONSTANT interval := interval '15 minutes';
  v_now timestamptz := now();
  v_row public.invite_code_attempts%ROWTYPE;
BEGIN
  IF p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF COALESCE(p_record_failure, false) THEN
    INSERT INTO public.invite_code_attempts AS t (
      auth_user_id, failed_count, window_started_at, last_failed_at
    )
    VALUES (p_auth_user_id, 1, v_now, v_now)
    ON CONFLICT (auth_user_id) DO UPDATE
    SET failed_count = CASE
          WHEN t.window_started_at + c_window <= v_now THEN 1
          ELSE t.failed_count + 1
        END,
        window_started_at = CASE
          WHEN t.window_started_at + c_window <= v_now THEN v_now
          ELSE t.window_started_at
        END,
        last_failed_at = v_now
    RETURNING * INTO v_row;

    RETURN GREATEST(0, c_max_failures - v_row.failed_count);
  END IF;

  INSERT INTO public.invite_code_attempts AS t (
    auth_user_id, failed_count, window_started_at
  )
  VALUES (p_auth_user_id, 0, v_now)
  ON CONFLICT (auth_user_id) DO UPDATE
  SET failed_count = CASE
        WHEN t.window_started_at + c_window <= v_now THEN 0
        ELSE t.failed_count
      END,
      window_started_at = CASE
        WHEN t.window_started_at + c_window <= v_now THEN v_now
        ELSE t.window_started_at
      END
  RETURNING * INTO v_row;

  IF v_row.failed_count >= c_max_failures THEN
    RAISE EXCEPTION 'INVITE_ATTEMPTS_EXCEEDED:%',
      GREATEST(
        1,
        ceil(EXTRACT(EPOCH FROM (v_row.window_started_at + c_window - v_now)))::integer
      );
  END IF;

  RETURN c_max_failures - v_row.failed_count;
END;
$$;

-- 2.1 redeem_invite_code (세션 기반, authenticated 실행)
--   * 틀린·만료·사용된 코드는 예외가 아니라 {ok:false} 로 반환한다.
--     예외를 던지면 같은 트랜잭션의 실패 횟수 증가도 롤백되기 때문이다.
--   * 잠금 순서를 reissue_invite_code / deactivate_staff 와 같은 매장 → 프로필 → 코드로 맞춘다.
--     (이전에는 코드 → 매장 순이라 재발급·퇴사와 교착이 날 수 있었다.)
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
  v_store_id uuid;
  v_invite public.invite_codes%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_remaining integer;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  v_clean_code := upper(trim(COALESCE(p_code, '')));
  IF char_length(v_clean_code) <> 6 THEN
    RAISE EXCEPTION 'INVALID_INVITE_CODE';
  END IF;

  -- 한도 검사(계정 행 잠금)는 매장 잠금보다 먼저 한다.
  PERFORM public._invite_attempt_guard(v_uid, false);

  IF EXISTS (SELECT 1 FROM public.profiles WHERE auth_user_id = v_uid) THEN
    RAISE EXCEPTION 'AUTH_USER_ALREADY_LINKED';
  END IF;

  -- 잠금 없이 읽어 매장만 알아낸다. 코드 행 잠금은 매장·프로필 잠금 뒤에 잡는다.
  SELECT ic.store_id
  INTO v_store_id
  FROM public.invite_codes AS ic
  WHERE ic.code = v_clean_code;

  IF NOT FOUND THEN
    v_remaining := public._invite_attempt_guard(v_uid, true);
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_OR_EXPIRED_INVITE_CODE',
      'remaining_attempts', v_remaining
    );
  END IF;

  PERFORM public._lock_store(v_store_id);

  -- 초대 코드를 바꾸는 쓰기는 모두 매장 잠금 안에서 일어나므로, 이 시점의 값이 확정 값이다.
  SELECT *
  INTO v_invite
  FROM public.invite_codes
  WHERE code = v_clean_code
    AND store_id = v_store_id;

  IF NOT FOUND OR v_invite.used_at IS NOT NULL OR v_invite.expires_at <= v_now THEN
    v_remaining := public._invite_attempt_guard(v_uid, true);
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_OR_EXPIRED_INVITE_CODE',
      'remaining_attempts', v_remaining
    );
  END IF;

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

  PERFORM 1 FROM public.invite_codes WHERE id = v_invite.id FOR UPDATE;

  UPDATE public.profiles
  SET auth_user_id = v_uid
  WHERE id = v_profile.id;

  UPDATE public.invite_codes
  SET used_at = v_now
  WHERE id = v_invite.id;

  DELETE FROM public.invite_code_attempts WHERE auth_user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'profile_id', v_profile.id,
    'store_id', v_profile.store_id,
    'name', v_profile.name,
    'role', v_profile.role
  );
END;
$$;

-- 2.2 lookup_invite_code (서버 전용)
--   본인 확인 미리보기가 직원 이름·직급·매장명을 돌려주므로 실제 탐색 통로는 이쪽이다.
--   redeem_invite_code 와 같은 계정 카운터를 쓴다.
CREATE OR REPLACE FUNCTION public.lookup_invite_code(
  p_actor_auth_user_id uuid,
  p_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_clean_code text;
  v_invite public.invite_codes%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_store_name text;
  v_remaining integer;
BEGIN
  IF p_actor_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  v_clean_code := upper(trim(COALESCE(p_code, '')));
  IF char_length(v_clean_code) <> 6 THEN
    RAISE EXCEPTION 'INVALID_INVITE_CODE';
  END IF;

  PERFORM public._invite_attempt_guard(p_actor_auth_user_id, false);

  SELECT *
  INTO v_invite
  FROM public.invite_codes
  WHERE code = v_clean_code;

  IF NOT FOUND OR v_invite.used_at IS NOT NULL OR v_invite.expires_at <= v_now THEN
    v_remaining := public._invite_attempt_guard(p_actor_auth_user_id, true);
    RETURN jsonb_build_object(
      'found', false,
      'remaining_attempts', v_remaining
    );
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_invite.profile_id
    AND store_id = v_invite.store_id;

  SELECT s.name
  INTO v_store_name
  FROM public.stores AS s
  WHERE s.id = v_invite.store_id;

  RETURN jsonb_build_object(
    'found', true,
    'code', v_invite.code,
    'expires_at', v_invite.expires_at,
    'store_name', v_store_name,
    'profile', CASE
      WHEN v_profile.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'name', v_profile.name,
        'role', v_profile.role,
        'is_active', v_profile.is_active,
        'is_linked', v_profile.auth_user_id IS NOT NULL
      )
    END
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. update_staff_pay_profile
--    NULL 은 "건드리지 않는다", p_clear_* = true 는 "비운다".
--    인자가 늘어 시그니처가 바뀌므로 이전 12-인자 정의를 지우고 다시 만든다
--    (둘이 공존하면 이름 인자 호출이 모호해진다). 권한은 파일 끝에서 다시 부여한다.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.update_staff_pay_profile(
  uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date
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
        RAISE EXCEPTION 'MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM';
      END IF;

      v_resolved_rounding := COALESCE(p_rounding_unit, v_prev_term.rounding_unit, 10);

      IF p_pay_type <> 'HOURLY'
         OR v_prev_term.pay_type <> 'HOURLY'
         OR v_resolved_rounding <> v_prev_term.rounding_unit THEN
        RAISE EXCEPTION 'MID_MONTH_CHANGE_ONLY_HOURLY_WAGE_ALLOWED';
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
-- 4. adjust_attendance
--    * 미래 영업일은 보정할 수 없다(그날 해당 직원이 ALREADY_CLOCKED_IN 으로 출근하지 못한다).
--    * 출근 시각은 해당 영업일 창(당일 06:00 ~ 익일 06:00 KST) 안이어야 한다.
--      퇴근 시각은 창으로 묶지 않는다. record_attendance 가 익일 06:00 이후 퇴근도 같은
--      영업일에 기록하고, 보정 화면은 그 값을 그대로 다시 보내기 때문이다. 대신 현재 시각
--      이후일 수 없고 출근 후 24시간을 넘을 수 없다. 자정을 넘긴 새벽 퇴근은 정상이다.
--    * 휴게만 수정하는 경로도 보정자·시각·사유를 남긴다. 출퇴근 시각을 바꾸지 않으므로
--      GPS 기록의 status(NORMAL)는 유지한다.
--    * 매니저의 본인 근태 보정은 허용한다(ADR-0012).
--    * 알림에 쓸 대상 이름과 확정 시각을 반환한다(클라이언트가 보낸 이름을 쓰지 않는다).
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 5. 근무 일정 RPC
--    같은 직원·같은 영업일의 근무 일정은 한 건만 둔다(분할 근무는 한 건의 시간 범위로 등록).
--    기존 데이터에 중복 행이 있을 수 있으므로 유니크 인덱스는 만들지 않고 RPC 에서만 검사한다.
--    update_shift 는 담당자를 "바꿀 때만" 검사해, 이미 중복인 행의 시간 수정·삭제는 막지 않는다.
-- ----------------------------------------------------------------------------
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
  v_actor := public._lock_store_and_get_actor(p_actor_auth_user_id, ARRAY['OWNER', 'MANAGER']::public.user_role[]);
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

  IF EXISTS (
    SELECT 1
    FROM public.shifts
    WHERE store_id = v_actor.store_id
      AND business_date = p_business_date
      AND profile_id = p_profile_id
  ) THEN
    RAISE EXCEPTION 'SHIFT_ALREADY_EXISTS';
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

-- review_shift: 대타 승인 시 대타 직원에게 같은 영업일 일정이 이미 있으면 거부한다.
-- 대타 직원이 그날 이미 출근 체크한 경우는 막지 않는다(먼저 나와 일한 뒤 승인이 늦게 나는
-- 정상 흐름이며, 근태는 1영업일 1인 1건이라 이중 지급이 생기지 않는다).
-- 알림에 쓸 대상·대타 이름을 반환한다.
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
  v_target_name text;
  v_substitute_name text;
BEGIN
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'INVALID_REVIEW_DECISION';
  END IF;

  v_actor := public._lock_store_and_get_actor(p_actor_auth_user_id, ARRAY['OWNER', 'MANAGER']::public.user_role[]);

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

  -- 요청자(원래 담당자)와 요청된 대타의 이름은 갱신 전에 읽어 둔다.
  SELECT p.name INTO v_target_name
  FROM public.profiles AS p
  WHERE p.id = v_shift.profile_id
    AND p.store_id = v_actor.store_id;

  IF v_shift.requested_substitute_id IS NOT NULL THEN
    SELECT p.name INTO v_substitute_name
    FROM public.profiles AS p
    WHERE p.id = v_shift.requested_substitute_id
      AND p.store_id = v_actor.store_id;
  END IF;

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

    IF v_shift.is_absent THEN
      RAISE EXCEPTION 'SHIFT_ALREADY_ABSENT';
    END IF;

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

      IF EXISTS (
        SELECT 1
        FROM public.shifts AS s
        WHERE s.store_id = v_actor.store_id
          AND s.business_date = v_shift.business_date
          AND s.profile_id = v_shift.requested_substitute_id
          AND s.id <> v_shift.id
      ) THEN
        RAISE EXCEPTION 'SHIFT_ALREADY_EXISTS:SUBSTITUTE';
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE id = v_shift.profile_id
        AND store_id = v_actor.store_id
        AND is_active = true
        AND role <> 'OWNER'
    ) THEN
      RAISE EXCEPTION 'STAFF_NOT_FOUND_OR_INACTIVE';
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
    'reviewed_at', v_now,
    'target_name', v_target_name,
    'substitute_name', v_substitute_name
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. 급여 확정 기록 불변성 이중 방어
--    confirm_payroll 은 두 테이블에 INSERT 만 한다. 로그인 세션의 DML 은 이미 회수되어 있지만,
--    테이블 소유자·service_role 경로(운영 중 수동 SQL 포함)의 UPDATE·DELETE·TRUNCATE 도 막는다.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._reject_payroll_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'PAYROLL_RECORD_IMMUTABLE:%', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_runs_immutable ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_immutable
  BEFORE UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public._reject_payroll_mutation();

DROP TRIGGER IF EXISTS trg_payroll_runs_no_truncate ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_no_truncate
  BEFORE TRUNCATE ON public.payroll_runs
  FOR EACH STATEMENT EXECUTE FUNCTION public._reject_payroll_mutation();

DROP TRIGGER IF EXISTS trg_payroll_snapshots_immutable ON public.payroll_snapshots;
CREATE TRIGGER trg_payroll_snapshots_immutable
  BEFORE UPDATE OR DELETE ON public.payroll_snapshots
  FOR EACH ROW EXECUTE FUNCTION public._reject_payroll_mutation();

DROP TRIGGER IF EXISTS trg_payroll_snapshots_no_truncate ON public.payroll_snapshots;
CREATE TRIGGER trg_payroll_snapshots_no_truncate
  BEFORE TRUNCATE ON public.payroll_snapshots
  FOR EACH STATEMENT EXECUTE FUNCTION public._reject_payroll_mutation();

-- ----------------------------------------------------------------------------
-- 7. 필요 물품: 구매 완료(PURCHASED) 건의 내용 수정은 사장만
--    RLS(supply_requests_update_admin)는 매장·역할만 보고 상태 조건이 없어, 매니저가
--    PostgREST 로 직접 호출하면 완료 건의 물품명·메모·긴급 여부를 바꿀 수 있었다.
--    RLS 는 "내용 수정"과 "상태 전환(구매 완료·되돌리기)"을 열 단위로 가르지 못하므로
--    OLD / NEW 를 비교하는 BEFORE UPDATE 트리거로 막는다.
--      - 사장(OWNER): 완료 건도 수정 가능
--      - 매니저·크루: 완료 건의 물품명·수량 메모·긴급 여부 변경 불가
--        (되돌리기처럼 내용이 그대로인 상태 전환은 통과, 미완료 건 수정은 기존 RLS 대로)
--      - auth.uid() 가 없는 경로(service_role, 서버 전용 RPC, 마이그레이션)는 검사하지 않는다.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._guard_purchased_supply_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status <> 'PURCHASED' THEN
    RETURN NEW;
  END IF;

  IF NEW.item_name IS NOT DISTINCT FROM OLD.item_name
     AND NEW.quantity_note IS NOT DISTINCT FROM OLD.quantity_note
     AND NEW.urgency IS NOT DISTINCT FROM OLD.urgency THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF public.current_user_role() IS NOT DISTINCT FROM 'OWNER'::public.user_role THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'PURCHASED_SUPPLY_REQUEST_READ_ONLY';
END;
$$;

DROP TRIGGER IF EXISTS trg_supply_requests_guard_purchased ON public.supply_requests;
CREATE TRIGGER trg_supply_requests_guard_purchased
  BEFORE UPDATE ON public.supply_requests
  FOR EACH ROW EXECUTE FUNCTION public._guard_purchased_supply_request();

-- ----------------------------------------------------------------------------
-- 8. 실행 권한 (새 시그니처·새 함수는 기본으로 PUBLIC 에 EXECUTE 가 부여되므로 다시 회수한다)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._generate_invite_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._invite_attempt_guard(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._reject_payroll_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._guard_purchased_supply_request() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.redeem_invite_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invite_code(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.lookup_invite_code(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_invite_code(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date, boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date, boolean, boolean, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.adjust_attendance(uuid, uuid, date, timestamptz, timestamptz, integer, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_attendance(uuid, uuid, date, timestamptz, timestamptz, integer, text, text, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.create_shift(uuid, uuid, date, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_shift(uuid, uuid, date, timestamptz, timestamptz, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.review_shift(uuid, uuid, public.shift_request_status) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_shift(uuid, uuid, public.shift_request_status) TO service_role;
