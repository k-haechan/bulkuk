-- ============================================================================
-- Bulkuk (벌컥) M1 RPC 입력 정합성 회귀 테스트 (PostgreSQL 17)
-- 대상 마이그레이션: 20261209000100_m1_rpc_input_integrity.sql (GitHub Issue #33)
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. adjust_attendance   미래 영업일·영업일 밖 출근 시각·미래 시각·24시간 초과 거부,
--                          자정 넘긴 퇴근 허용, 매니저 본인 보정 허용, 휴게 단독 수정 감사 기록
--   B. update_staff_pay_profile  NULL=유지 / p_clear_*=비움, 퇴사일 인자 없음, 기본 휴게·절사 단위 상속,
--                          이후 달 월중 조건 정합성
--   C. 초대 코드           계정당 15분 5회 실패 제한(조회·등록 공유), 생성기, 권한
--   D. 근무 일정           같은 직원·같은 영업일 중복 거부, 기존 중복 행 수정·삭제 허용,
--                          대타 승인 시 중복 거부, 알림용 이름 반환
--   E. 급여 확정 기록      UPDATE·DELETE·TRUNCATE 차단
--   F. 실행 권한           새·재정의 함수의 PUBLIC/anon/authenticated 회수
--   G. 시도 제한 테이블    로그인 세션의 직접 접근·카운터 초기화 불가
--   H. 필요 물품           구매 완료 건 내용 수정은 사장만(상태 전환·미완료 건 수정은 유지)
--   I. 오픈 없는 날 VOID   전체 보정으로 시각 재입력 거부, WORKED 재확인 후 급여 반영 (#56)
--
-- 날짜는 전부 kst_business_date(now()) 기준 상대값으로 만든다(CI 는 아무 시각에나 돈다).
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa33';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3301';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3302';
  v_crew1_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3303';
  v_crew2_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3304';
  v_crew3_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3305';
  v_stranger1 uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3311';
  v_stranger2 uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3312';
  v_stranger3 uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3313';
  v_owner_id uuid;
  v_mgr_id uuid;
  v_crew1_id uuid;
  v_crew2_id uuid;
  v_crew3_id uuid;
  v_pending_id uuid;
  v_pending_code text;
  v_pending2_id uuid;
  v_pending2_code text;
  v_res jsonb;
  v_err text;
  v_today date := public.kst_business_date(now());
  v_d date;
  v_in timestamptz;
  v_out timestamptz;
  v_att public.attendance_logs%ROWTYPE;
  v_pp public.employee_pay_profiles%ROWTYPE;
  v_term public.employee_pay_terms%ROWTYPE;
  v_month_a date;
  v_month_b date;
  v_mid date;
  v_shift_id uuid;
  v_shift2_id uuid;
  v_dup1 uuid;
  v_code text;
  v_count integer;
  v_i integer;
  v_fn text;
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i33-owner@test.local'),
    (v_mgr_auth, 'i33-mgr@test.local'),
    (v_crew1_auth, 'i33-crew1@test.local'),
    (v_crew2_auth, 'i33-crew2@test.local'),
    (v_crew3_auth, 'i33-crew3@test.local'),
    (v_stranger1, 'i33-stranger1@test.local'),
    (v_stranger2, 'i33-stranger2@test.local'),
    (v_stranger3, 'i33-stranger3@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 입력정합성테스트점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '검증사장', 'OWNER', true)
  RETURNING id INTO v_owner_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '검증매니저', 'MANAGER', 'MONTHLY',
    NULL, 2800000, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_mgr_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_mgr_auth WHERE id = v_mgr_id;

  -- 크루1: 절사 1원, 기본 휴게 30분, 연락처·계좌 있음
  v_res := public.create_staff_profile(
    v_owner_auth, '검증크루1', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-10-01', 1, 30, '010-1111-2222', '국민 123-45', 72
  );
  v_crew1_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew1_auth WHERE id = v_crew1_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '검증크루2', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_crew2_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew2_auth WHERE id = v_crew2_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '검증크루3', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_crew3_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew3_auth WHERE id = v_crew3_id;

  -- 초대 대기(미연결) 직원 2명
  v_res := public.create_staff_profile(
    v_owner_auth, '초대대기1', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_pending_id := (v_res ->> 'profile_id')::uuid;
  v_pending_code := v_res ->> 'invite_code';

  v_res := public.create_staff_profile(
    v_owner_auth, '초대대기2', 'MANAGER', 'MONTHLY',
    NULL, 2600000, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_pending2_id := (v_res ->> 'profile_id')::uuid;
  v_pending2_code := v_res ->> 'invite_code';

  -- ==========================================================================
  -- A. adjust_attendance (M-2)
  -- ==========================================================================
  -- A1. 미래 영업일은 거부하고 행을 만들지 않는다.
  v_d := v_today + 1;
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew2_id, v_d,
      (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
      0, '미래 보정 시도', NULL, false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'ADJUSTMENT_BUSINESS_DATE_IN_FUTURE',
    format('A1 failed: expected ADJUSTMENT_BUSINESS_DATE_IN_FUTURE, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.attendance_logs WHERE store_id = v_store_id AND business_date = v_d
  ), 'A1 failed: no attendance row may exist for a future business date';

  -- A2. 출근 시각이 영업일 창(당일 06:00 ~ 익일 06:00 KST) 밖이면 거부한다.
  v_d := v_today - 3;
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew2_id, v_d,
      ((v_d - 2)::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      ((v_d - 2)::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
      0, '다른 날 시각', NULL, false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'CLOCK_IN_OUTSIDE_BUSINESS_DATE',
    format('A2a failed: expected CLOCK_IN_OUTSIDE_BUSINESS_DATE, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- 경계: 당일 05:59:59 KST 는 전날 영업일이다.
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew2_id, v_d,
      (v_d::timestamp + interval '5 hours 59 minutes 59 seconds') AT TIME ZONE 'Asia/Seoul',
      (v_d::timestamp + interval '9 hours') AT TIME ZONE 'Asia/Seoul',
      0, '경계 직전', NULL, false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'CLOCK_IN_OUTSIDE_BUSINESS_DATE',
    format('A2b failed: 05:59:59 KST must belong to the previous business date, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- 경계: 익일 06:00:00 KST 는 다음 영업일이다.
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew2_id, v_d,
      ((v_d + 1)::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Seoul',
      ((v_d + 1)::timestamp + interval '9 hours') AT TIME ZONE 'Asia/Seoul',
      0, '경계 직후', NULL, false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'CLOCK_IN_OUTSIDE_BUSINESS_DATE',
    format('A2c failed: next-day 06:00 KST must belong to the next business date, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- A3. 자정을 넘긴 새벽 퇴근은 정상이며, 감사 필드와 서버 확정 이름을 남긴다.
  v_in := (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul';
  v_out := ((v_d + 1)::timestamp + interval '1 hour') AT TIME ZONE 'Asia/Seoul';
  v_res := public.adjust_attendance(
    v_owner_auth, v_crew2_id, v_d, v_in, v_out, 0, '퇴근 체크 누락', NULL, false
  );
  ASSERT (v_res ->> 'status') = 'ADJUSTED' AND (v_res ->> 'target_name') = '검증크루2',
    format('A3a failed: expected ADJUSTED with server-side target_name, got %s', v_res::text);
  ASSERT (v_res ->> 'clock_in_at')::timestamptz = v_in AND (v_res ->> 'clock_out_at')::timestamptz = v_out,
    format('A3b failed: expected confirmed clock times in the result, got %s', v_res::text);
  SELECT * INTO v_att FROM public.attendance_logs
  WHERE store_id = v_store_id AND business_date = v_d AND profile_id = v_crew2_id;
  ASSERT v_att.status = 'ADJUSTED' AND v_att.adjusted_by = v_owner_id
     AND v_att.adjusted_at IS NOT NULL AND v_att.adjustment_reason = '퇴근 체크 누락',
    'A3c failed: ADJUSTED audit fields must be recorded';

  -- 경계 안쪽: 당일 06:00:00 출근, 익일 05:59 출근(새벽) 모두 같은 영업일로 허용한다.
  v_res := public.adjust_attendance(
    v_owner_auth, v_crew3_id, v_d,
    (v_d::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '9 hours') AT TIME ZONE 'Asia/Seoul',
    0, '경계 시작', NULL, false
  );
  ASSERT (v_res ->> 'status') = 'ADJUSTED', 'A3d failed: 06:00:00 KST clock-in must be accepted';
  v_res := public.adjust_attendance(
    v_owner_auth, v_crew3_id, v_d,
    ((v_d + 1)::timestamp + interval '5 hours 30 minutes') AT TIME ZONE 'Asia/Seoul',
    ((v_d + 1)::timestamp + interval '5 hours 59 minutes') AT TIME ZONE 'Asia/Seoul',
    0, '새벽 출근', NULL, false
  );
  ASSERT (v_res ->> 'status') = 'ADJUSTED', 'A3e failed: next-day 05:30 KST clock-in must be accepted';

  -- 퇴근은 창으로 묶지 않는다: 익일 06:30 퇴근도 24시간 이내면 허용한다.
  v_res := public.adjust_attendance(
    v_owner_auth, v_crew3_id, v_d,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    ((v_d + 1)::timestamp + interval '6 hours 30 minutes') AT TIME ZONE 'Asia/Seoul',
    0, '늦은 마감', NULL, false
  );
  ASSERT (v_res ->> 'status') = 'ADJUSTED', 'A3f failed: clock-out after the window end within 24h must be accepted';

  -- A4. 출근 후 24시간을 넘는 퇴근은 거부한다.
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew2_id, v_d,
      (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      ((v_d + 1)::timestamp + interval '17 hours 1 minute') AT TIME ZONE 'Asia/Seoul',
      0, '24시간 초과', NULL, false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'ATTENDANCE_SPAN_TOO_LONG',
    format('A4 failed: expected ATTENDANCE_SPAN_TOO_LONG, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- A5. 현재 시각 이후의 퇴근 시각은 거부한다.
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew2_id, public.kst_business_date(now() - interval '1 second'),
      now() - interval '1 second', now() + interval '1 hour',
      0, '미래 퇴근', NULL, false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'CLOCK_TIME_IN_FUTURE',
    format('A5 failed: expected CLOCK_TIME_IN_FUTURE, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- A6. 매니저의 본인 근태 보정은 허용하고, 보정자로 본인이 남는다(ADR-0012).
  v_d := v_today - 4;
  v_res := public.adjust_attendance(
    v_mgr_auth, v_mgr_id, v_d,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    ((v_d + 1)::timestamp + interval '1 hour') AT TIME ZONE 'Asia/Seoul',
    NULL, '본인 퇴근 체크 누락', NULL, false
  );
  SELECT * INTO v_att FROM public.attendance_logs
  WHERE store_id = v_store_id AND business_date = v_d AND profile_id = v_mgr_id;
  ASSERT v_att.status = 'ADJUSTED' AND v_att.adjusted_by = v_mgr_id,
    'A6 failed: manager self-adjustment must be allowed and audited with adjusted_by = self';

  -- A7. 휴게만 수정: 사유 필수, status(NORMAL) 유지, 보정자·시각·사유 기록.
  INSERT INTO public.attendance_logs (
    store_id, business_date, profile_id, clock_in_at, clock_out_at, break_minutes, status
  )
  VALUES (
    v_store_id, v_d, v_crew1_id,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    ((v_d + 1)::timestamp + interval '1 hour') AT TIME ZONE 'Asia/Seoul',
    30, 'NORMAL'
  );

  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_mgr_auth, v_crew1_id, v_d, NULL, NULL, 0, NULL, NULL, true
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'ADJUSTMENT_REASON_REQUIRED',
    format('A7a failed: break-only edit must require a reason, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_res := public.adjust_attendance(
    v_mgr_auth, v_crew1_id, v_d, NULL, NULL, 0, '  휴게 없이 근무 확인  ', NULL, true
  );
  ASSERT (v_res ->> 'status') = 'NORMAL' AND (v_res ->> 'break_minutes')::integer = 0
     AND (v_res ->> 'target_name') = '검증크루1',
    format('A7b failed: expected NORMAL status, break 0, target_name, got %s', v_res::text);
  SELECT * INTO v_att FROM public.attendance_logs
  WHERE store_id = v_store_id AND business_date = v_d AND profile_id = v_crew1_id;
  ASSERT v_att.status = 'NORMAL' AND v_att.break_minutes = 0
     AND v_att.adjusted_by = v_mgr_id AND v_att.adjusted_at IS NOT NULL
     AND v_att.adjustment_reason = '휴게 없이 근무 확인',
    'A7c failed: break-only edit must keep status and record adjusted_by/adjusted_at/adjustment_reason';

  -- A8. 오픈 없이 지난 근태(WORKED)에도 같은 시각 검사를 적용한다.
  v_d := v_today - 5;
  INSERT INTO public.attendance_logs (
    store_id, business_date, profile_id, clock_in_at, status
  )
  VALUES (
    v_store_id, v_d, v_crew1_id,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul', 'NORMAL'
  );

  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew1_id, v_d, NULL,
      ((v_d + 2)::timestamp + interval '1 hour') AT TIME ZONE 'Asia/Seoul',
      0, '오픈 없이 근무', 'WORKED', false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'ATTENDANCE_SPAN_TOO_LONG',
    format('A8a failed: expected ATTENDANCE_SPAN_TOO_LONG on WORKED resolution, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_crew1_id, v_d,
      ((v_d - 1)::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      ((v_d - 1)::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
      0, '오픈 없이 근무', 'WORKED', false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'CLOCK_IN_OUTSIDE_BUSINESS_DATE',
    format('A8b failed: expected CLOCK_IN_OUTSIDE_BUSINESS_DATE on WORKED resolution, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_res := public.adjust_attendance(
    v_owner_auth, v_crew1_id, v_d, NULL,
    ((v_d + 1)::timestamp + interval '1 hour') AT TIME ZONE 'Asia/Seoul',
    0, '오픈 없이 근무', 'WORKED', false
  );
  ASSERT (v_res ->> 'no_open_resolution') = 'WORKED' AND (v_res ->> 'target_name') = '검증크루1',
    format('A8c failed: expected WORKED resolution with target_name, got %s', v_res::text);

  -- ==========================================================================
  -- B. update_staff_pay_profile (M-7)
  -- ==========================================================================
  -- B1. NULL 과 빈 문자열은 "건드리지 않는다".
  PERFORM public.update_staff_pay_profile(v_owner_auth, v_crew1_id);
  SELECT * INTO v_pp FROM public.employee_pay_profiles WHERE profile_id = v_crew1_id;
  ASSERT v_pp.phone = '010-1111-2222' AND v_pp.bank_account = '국민 123-45',
    'B1a failed: NULL arguments must leave phone and bank_account untouched';

  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew1_id, p_phone => '   ', p_bank_account => ''
  );
  SELECT * INTO v_pp FROM public.employee_pay_profiles WHERE profile_id = v_crew1_id;
  ASSERT v_pp.phone = '010-1111-2222' AND v_pp.bank_account = '국민 123-45',
    'B1b failed: blank strings must leave phone and bank_account untouched (never stored as empty text)';

  -- B2. p_clear_* 는 해당 값만 비운다.
  PERFORM public.update_staff_pay_profile(v_owner_auth, v_crew1_id, p_clear_phone => true);
  SELECT * INTO v_pp FROM public.employee_pay_profiles WHERE profile_id = v_crew1_id;
  ASSERT v_pp.phone IS NULL AND v_pp.bank_account = '국민 123-45',
    'B2a failed: p_clear_phone must clear only the phone';

  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew1_id, p_phone => '010-9999-0000', p_clear_bank_account => true
  );
  SELECT * INTO v_pp FROM public.employee_pay_profiles WHERE profile_id = v_crew1_id;
  ASSERT v_pp.phone = '010-9999-0000' AND v_pp.bank_account IS NULL,
    'B2b failed: a new phone and a cleared bank account must apply together';

  -- B3. 같은 값에 "비움"과 "새 값"을 함께 보내면 거부한다.
  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      v_owner_auth, v_crew1_id, p_phone => '010-0000-0000', p_clear_phone => true
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'CONFLICTING_CLEAR_AND_VALUE',
    format('B3 failed: expected CONFLICTING_CLEAR_AND_VALUE, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- B4. 퇴사일은 이 함수로 넣거나 지울 수 없다(Issue #47, ADR-0026). 두 인자가 없어졌으므로
  --     이름 인자로 부르면 함수를 찾지 못한다(42883). 퇴사일을 기록하는 곳은 deactivate_staff 뿐이다.
  v_err := NULL;
  BEGIN
    EXECUTE 'SELECT public.update_staff_pay_profile($1, $2, p_employment_ended_on => $3)'
      USING v_owner_auth, v_crew1_id, v_today + 30;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42883',
    format('B4a failed: expected 42883 for the removed p_employment_ended_on, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    EXECUTE 'SELECT public.update_staff_pay_profile($1, $2, p_clear_employment_ended_on => true)'
      USING v_owner_auth, v_crew1_id;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42883',
    format('B4b failed: expected 42883 for the removed p_clear_employment_ended_on, got %s', COALESCE(v_err, 'NO_ERROR'));

  PERFORM public.update_staff_pay_profile(v_owner_auth, v_crew1_id, p_phone => '010-1111-2222');
  SELECT * INTO v_pp FROM public.employee_pay_profiles WHERE profile_id = v_crew1_id;
  ASSERT v_pp.employment_ended_on IS NULL,
    'B4c failed: an active profile must keep an empty end date after a pay profile update';

  -- 퇴사 처리가 기록한 퇴사일은 이후 급여 프로필 수정으로 바뀌지 않는다.
  PERFORM public.deactivate_staff(v_owner_auth, v_pending2_id, v_today);
  PERFORM public.update_staff_pay_profile(v_owner_auth, v_pending2_id, p_phone => '010-3333-4444');
  SELECT * INTO v_pp FROM public.employee_pay_profiles WHERE profile_id = v_pending2_id;
  ASSERT v_pp.employment_ended_on = v_today AND v_pp.phone = '010-3333-4444',
    'B4d failed: the end date of a deactivated profile must be preserved';

  -- B5. 시급만 바꾸면 기본 휴게(30분)와 절사 단위(1원)를 이어받는다.
  v_month_a := (date_trunc('month', v_today) + interval '2 months')::date;
  v_month_b := (date_trunc('month', v_today) + interval '3 months')::date;
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew1_id, v_month_a, 'HOURLY', 13000, NULL, NULL, NULL
  );
  SELECT * INTO v_term FROM public.employee_pay_terms
  WHERE profile_id = v_crew1_id AND effective_from = v_month_a;
  ASSERT v_term.hourly_wage = 13000 AND v_term.default_break_minutes = 30 AND v_term.rounding_unit = 1,
    format('B5a failed: wage-only change must inherit break 30 / rounding 1, got break %s rounding %s',
      v_term.default_break_minutes, v_term.rounding_unit);

  -- 명시한 0분은 그대로 0분이다.
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew1_id, v_month_a, 'HOURLY', 13000, NULL, NULL, 0
  );
  SELECT * INTO v_term FROM public.employee_pay_terms
  WHERE profile_id = v_crew1_id AND effective_from = v_month_a;
  ASSERT v_term.default_break_minutes = 0 AND v_term.rounding_unit = 1,
    'B5b failed: an explicit 0 must be stored as 0 while rounding stays inherited';

  -- 월급제로 바꾸면 0분, 다시 시급제로 바꾸면 이어받을 값이 없으므로 0분·10원.
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew1_id, v_month_b, 'MONTHLY', NULL, 2500000, NULL, NULL
  );
  SELECT * INTO v_term FROM public.employee_pay_terms
  WHERE profile_id = v_crew1_id AND effective_from = v_month_b;
  ASSERT v_term.pay_type = 'MONTHLY' AND v_term.default_break_minutes = 0,
    'B5c failed: MONTHLY term must keep default_break_minutes = 0';

  -- B6. 이후 달의 월중 조건과 어긋나는 덮어쓰기·끼워 넣기는 거부한다.
  v_mid := (date_trunc('month', v_today) + interval '4 months')::date + 14;
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew2_id, v_mid, 'HOURLY', 14000, NULL, 10, 0
  );

  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      v_owner_auth, v_crew2_id, DATE '2026-10-01', 'MONTHLY', NULL, 2500000, 10, 0
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAY_TERM_CONFLICT_WITH_LATER_TERM:' || v_mid::text,
    format('B6a failed: overwriting the base term as MONTHLY must conflict with %s, got %s', v_mid, COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      v_owner_auth, v_crew2_id, DATE '2026-10-01', 'HOURLY', 12000, NULL, 1, 0
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAY_TERM_CONFLICT_WITH_LATER_TERM:' || v_mid::text,
    format('B6b failed: changing rounding_unit under a later mid-month term must conflict, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      v_owner_auth, v_crew2_id, v_month_a, 'MONTHLY', NULL, 2500000, 10, 0
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAY_TERM_CONFLICT_WITH_LATER_TERM:' || v_mid::text,
    format('B6c failed: inserting a MONTHLY term before a later mid-month term must conflict, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- 같은 형태·같은 절사 단위의 시급 변경은 허용한다.
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew2_id, DATE '2026-10-01', 'HOURLY', 12500, NULL, 10, 0
  );
  ASSERT (SELECT hourly_wage FROM public.employee_pay_terms
          WHERE profile_id = v_crew2_id AND effective_from = DATE '2026-10-01') = 12500,
    'B6d failed: a compatible HOURLY overwrite must succeed';

  -- 월중 조건이 있는 달보다 뒤의 월초에는 급여 형태를 바꿀 수 있다.
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew2_id,
    (date_trunc('month', v_mid) + interval '1 month')::date, 'MONTHLY', NULL, 2500000, 10, 0
  );

  -- ==========================================================================
  -- C. 초대 코드 (M-4, 생성기, 권한)
  -- ==========================================================================
  -- C1. 형식이 틀린 코드는 예외이며 실패 횟수로 세지 않는다.
  PERFORM set_config('request.jwt.claim.sub', v_stranger1::text, true);
  v_err := NULL;
  BEGIN
    PERFORM public.redeem_invite_code('ABC');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'INVALID_INVITE_CODE',
    format('C1 failed: expected INVALID_INVITE_CODE, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT NOT EXISTS (SELECT 1 FROM public.invite_code_attempts WHERE auth_user_id = v_stranger1),
    'C1 failed: malformed codes must not be counted';

  -- C2. 틀린 코드 5회: 예외가 아니라 {ok:false} 로 반환되고 남은 횟수가 줄어든다.
  FOR v_i IN 1..5 LOOP
    v_res := public.redeem_invite_code('ZZZ00' || v_i::text);
    ASSERT (v_res ->> 'ok')::boolean = false
       AND (v_res ->> 'code') = 'INVALID_OR_EXPIRED_INVITE_CODE'
       AND (v_res ->> 'remaining_attempts')::integer = 5 - v_i,
      format('C2 failed at attempt %s: got %s', v_i, v_res::text);
  END LOOP;
  SELECT failed_count INTO v_count FROM public.invite_code_attempts WHERE auth_user_id = v_stranger1;
  ASSERT v_count = 5, format('C2 failed: expected failed_count 5, got %s', v_count);

  -- C3. 한도 초과 후에는 맞는 코드도 거부되고 프로필이 연결되지 않는다.
  v_err := NULL;
  BEGIN
    PERFORM public.redeem_invite_code(v_pending_code);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err LIKE 'INVITE_ATTEMPTS_EXCEEDED:%',
    format('C3a failed: expected INVITE_ATTEMPTS_EXCEEDED, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT split_part(v_err, ':', 2)::integer BETWEEN 1 AND 900,
    format('C3b failed: retry-after seconds must be within the 15 minute window, got %s', v_err);
  ASSERT (SELECT auth_user_id FROM public.profiles WHERE id = v_pending_id) IS NULL,
    'C3c failed: a locked-out account must not be linked';

  -- 미리보기 조회도 같은 카운터를 쓴다.
  v_err := NULL;
  BEGIN
    PERFORM public.lookup_invite_code(v_stranger1, v_pending_code);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err LIKE 'INVITE_ATTEMPTS_EXCEEDED:%',
    format('C3d failed: lookup must share the lockout, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- C4. 15분 창이 지나면 다시 시도할 수 있고, 성공하면 카운터 행을 지운다.
  UPDATE public.invite_code_attempts
  SET window_started_at = now() - interval '15 minutes 1 second'
  WHERE auth_user_id = v_stranger1;

  v_res := public.redeem_invite_code(lower(v_pending_code));
  ASSERT (v_res ->> 'ok')::boolean = true
     AND (v_res ->> 'profile_id')::uuid = v_pending_id
     AND (v_res ->> 'name') = '초대대기1' AND (v_res ->> 'role') = 'CREW',
    format('C4a failed: expected successful redeem after the window, got %s', v_res::text);
  ASSERT (SELECT auth_user_id FROM public.profiles WHERE id = v_pending_id) = v_stranger1,
    'C4b failed: profile must be linked to the caller';
  ASSERT (SELECT used_at FROM public.invite_codes WHERE code = v_pending_code) IS NOT NULL,
    'C4c failed: invite code must be marked used';
  ASSERT NOT EXISTS (SELECT 1 FROM public.invite_code_attempts WHERE auth_user_id = v_stranger1),
    'C4d failed: the attempt counter must be cleared on success';

  -- 이미 연결된 계정은 기존과 같이 예외로 거부한다.
  v_err := NULL;
  BEGIN
    PERFORM public.redeem_invite_code('ZZZ999');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'AUTH_USER_ALREADY_LINKED',
    format('C4e failed: expected AUTH_USER_ALREADY_LINKED, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- C5. lookup_invite_code: 없는·사용된 코드는 found=false 로 세고, 유효한 코드는 세지 않는다.
  v_res := public.lookup_invite_code(v_stranger2, 'ZZZ111');
  ASSERT (v_res ->> 'found')::boolean = false AND (v_res ->> 'remaining_attempts')::integer = 4,
    format('C5a failed: got %s', v_res::text);
  v_res := public.lookup_invite_code(v_stranger2, v_pending_code);
  ASSERT (v_res ->> 'found')::boolean = false AND (v_res ->> 'remaining_attempts')::integer = 3,
    format('C5b failed: a used code must count as a failure, got %s', v_res::text);

  -- 미사용 코드를 하나 더 발급해 유효 조회를 확인한다.
  v_res := public.create_staff_profile(
    v_owner_auth, '초대대기3', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_code := v_res ->> 'invite_code';
  v_res := public.lookup_invite_code(v_stranger2, v_code);
  ASSERT (v_res ->> 'found')::boolean = true
     AND (v_res -> 'profile' ->> 'name') = '초대대기3'
     AND (v_res -> 'profile' ->> 'role') = 'CREW'
     AND (v_res -> 'profile' ->> 'is_active')::boolean = true
     AND (v_res -> 'profile' ->> 'is_linked')::boolean = false
     AND (v_res ->> 'store_name') = '벌컥 입력정합성테스트점',
    format('C5c failed: expected a valid preview record, got %s', v_res::text);
  ASSERT NOT (v_res ? 'auth_user_id') AND NOT ((v_res -> 'profile') ? 'auth_user_id'),
    'C5d failed: lookup must not return auth_user_id';
  SELECT failed_count INTO v_count FROM public.invite_code_attempts WHERE auth_user_id = v_stranger2;
  ASSERT v_count = 2, format('C5e failed: a valid lookup must not be counted, got %s', v_count);

  -- 만료된 코드도 실패로 센다. 조회 2회 + 등록 3회 = 5회로 잠긴다(카운터 공유).
  UPDATE public.invite_codes SET expires_at = now() - interval '1 second' WHERE code = v_code;
  PERFORM set_config('request.jwt.claim.sub', v_stranger2::text, true);
  FOR v_i IN 1..3 LOOP
    v_res := public.redeem_invite_code(v_code);
    ASSERT (v_res ->> 'ok')::boolean = false
       AND (v_res ->> 'remaining_attempts')::integer = 3 - v_i,
      format('C5f failed at attempt %s: got %s', v_i, v_res::text);
  END LOOP;
  v_err := NULL;
  BEGIN
    PERFORM public.lookup_invite_code(v_stranger2, 'ZZZ222');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err LIKE 'INVITE_ATTEMPTS_EXCEEDED:%',
    format('C5g failed: lookup + redeem failures must share one counter, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- C6. 생성기: 6자리, 혼동 문자(0·O·1·I) 없는 32글자 알파벳, random() 미사용.
  FOR v_i IN 1..300 LOOP
    v_code := public._generate_invite_code();
    ASSERT v_code ~ '^[A-HJ-NP-Z2-9]{6}$',
      format('C6a failed: unexpected invite code shape %s', v_code);
  END LOOP;
  ASSERT position('random()' IN (
    SELECT prosrc FROM pg_proc WHERE oid = 'public._generate_invite_code()'::regprocedure
  )) = 0, 'C6b failed: _generate_invite_code must not use random()';

  -- C7. 시도 제한 테이블: RLS 켜짐, 정책 있음, 클라이언트 역할 권한 없음.
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.invite_code_attempts'::regclass),
    'C7a failed: RLS must be enabled on invite_code_attempts';
  ASSERT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'invite_code_attempts'
  ), 'C7b failed: invite_code_attempts must have an explicit policy';
  ASSERT NOT has_table_privilege('authenticated', 'public.invite_code_attempts', 'SELECT')
     AND NOT has_table_privilege('authenticated', 'public.invite_code_attempts', 'INSERT')
     AND NOT has_table_privilege('authenticated', 'public.invite_code_attempts', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.invite_code_attempts', 'DELETE')
     AND NOT has_table_privilege('anon', 'public.invite_code_attempts', 'SELECT'),
    'C7c failed: client roles must have no privilege on invite_code_attempts';

  -- ==========================================================================
  -- D. 근무 일정 (같은 직원·같은 영업일 1건)
  -- ==========================================================================
  v_d := v_today + 7;

  -- D1. 같은 직원·같은 영업일 두 번째 등록은 거부한다.
  v_res := public.create_shift(
    v_owner_auth, v_crew1_id, v_d,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', false
  );
  v_shift_id := (v_res ->> 'shift_id')::uuid;

  v_err := NULL;
  BEGIN
    PERFORM public.create_shift(
      v_owner_auth, v_crew1_id, v_d,
      (v_d::timestamp + interval '11 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d::timestamp + interval '15 hours') AT TIME ZONE 'Asia/Seoul', false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SHIFT_ALREADY_EXISTS',
    format('D1 failed: expected SHIFT_ALREADY_EXISTS, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- D2. 담당자를 이미 일정이 있는 직원으로 바꾸는 수정은 거부한다.
  v_res := public.create_shift(
    v_owner_auth, v_crew2_id, v_d,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', false
  );
  v_shift2_id := (v_res ->> 'shift_id')::uuid;

  v_err := NULL;
  BEGIN
    PERFORM public.update_shift(
      v_owner_auth, v_shift2_id, v_crew1_id,
      (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SHIFT_ALREADY_EXISTS',
    format('D2a failed: expected SHIFT_ALREADY_EXISTS on reassignment, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- 담당자가 그대로면(자기 자신 제외) 시간 수정은 된다.
  PERFORM public.update_shift(
    v_owner_auth, v_shift2_id, v_crew2_id,
    (v_d::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', true
  );
  ASSERT (SELECT is_open_shift FROM public.shifts WHERE id = v_shift2_id) = true,
    'D2b failed: editing a shift without changing its assignee must succeed';

  -- D3. RPC 밖에서 같은 직원·같은 날 일정을 직접 넣는 것은 유니크 인덱스가 거부한다(Issue #47, ADR-0024).
  --     첫 행은 들어가고 수정·삭제도 된다. 중복이 있는 DB 에서의 동작은 m1_shift_unique_per_business_date.sql.
  INSERT INTO public.shifts (store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at)
  VALUES (
    v_store_id, v_crew3_id, v_d,
    (v_d::timestamp + interval '11 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '15 hours') AT TIME ZONE 'Asia/Seoul'
  )
  RETURNING id INTO v_dup1;

  v_err := NULL;
  BEGIN
    INSERT INTO public.shifts (store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at)
    VALUES (
      v_store_id, v_crew3_id, v_d,
      (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul'
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '23505',
    format('D3a failed: expected 23505 on a direct duplicate shift insert, got %s', COALESCE(v_err, 'NO_ERROR'));

  PERFORM public.update_shift(
    v_owner_auth, v_dup1, v_crew3_id,
    (v_d::timestamp + interval '10 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '15 hours') AT TIME ZONE 'Asia/Seoul', false
  );
  ASSERT (SELECT scheduled_start_at FROM public.shifts WHERE id = v_dup1)
         = (v_d::timestamp + interval '10 hours') AT TIME ZONE 'Asia/Seoul',
    'D3b failed: a directly inserted shift must stay editable';

  PERFORM public.delete_shift(v_owner_auth, v_dup1);
  ASSERT NOT EXISTS (SELECT 1 FROM public.shifts WHERE id = v_dup1),
    'D3c failed: a directly inserted shift must stay deletable';

  -- D4. 대타 직원에게 같은 날 일정이 있으면 승인을 거부하고 요청은 PENDING 으로 남는다.
  PERFORM set_config('request.jwt.claim.sub', v_crew1_auth::text, true);
  PERFORM public.request_shift_change(v_shift_id, v_crew2_id, NULL, NULL, '개인 사정');

  v_err := NULL;
  BEGIN
    PERFORM public.review_shift(v_owner_auth, v_shift_id, 'APPROVED');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SHIFT_ALREADY_EXISTS:SUBSTITUTE',
    format('D4a failed: expected SHIFT_ALREADY_EXISTS:SUBSTITUTE, got %s', COALESCE(v_err, 'NO_ERROR'));
  ASSERT (SELECT profile_id FROM public.shifts WHERE id = v_shift_id) = v_crew1_id
     AND (SELECT request_status FROM public.shifts WHERE id = v_shift_id) = 'PENDING',
    'D4b failed: a rejected approval must leave the shift untouched and PENDING';

  -- 반려는 되고, 알림용 이름은 서버에서 읽어 반환한다.
  v_res := public.review_shift(v_owner_auth, v_shift_id, 'REJECTED');
  ASSERT (v_res ->> 'request_status') = 'REJECTED'
     AND (v_res ->> 'target_name') = '검증크루1'
     AND (v_res ->> 'substitute_name') = '검증크루2'
     AND (v_res ->> 'business_date')::date = v_d,
    format('D4c failed: expected REJECTED with server-side names, got %s', v_res::text);

  -- D5. 대타 직원이 그날 이미 출근 체크했어도(본인 일정 없음) 승인은 된다.
  --     먼저 나와 일하고 승인이 늦게 나는 정상 흐름이다.
  --     시각은 오늘 영업일 시작(06:00 KST)에 고정한다. 언제 실행해도 현재 시각 이전이다.
  v_in := (v_today::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Seoul';
  v_res := public.create_shift(
    v_owner_auth, v_crew1_id, v_today, v_in, v_in + interval '20 hours', false
  );
  v_shift_id := (v_res ->> 'shift_id')::uuid;
  PERFORM set_config('request.jwt.claim.sub', v_crew1_auth::text, true);
  PERFORM public.request_shift_change(v_shift_id, v_crew3_id, NULL, NULL, '급한 일정');
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at, status)
  VALUES (v_store_id, v_today, v_crew3_id, v_in, 'NORMAL');

  v_res := public.review_shift(v_mgr_auth, v_shift_id, 'APPROVED');
  ASSERT (v_res ->> 'request_status') = 'APPROVED'
     AND (v_res ->> 'target_name') = '검증크루1'
     AND (v_res ->> 'substitute_name') = '검증크루3',
    format('D5a failed: expected APPROVED with names, got %s', v_res::text);
  ASSERT (SELECT profile_id FROM public.shifts WHERE id = v_shift_id) = v_crew3_id
     AND (SELECT original_profile_id FROM public.shifts WHERE id = v_shift_id) = v_crew1_id,
    'D5b failed: approved substitute must own the shift and the original assignee must be kept';

  -- 시간 변경만 승인하면 대타 이름은 NULL 이다.
  v_d := v_today + 8;
  v_res := public.create_shift(
    v_owner_auth, v_crew2_id, v_d,
    (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', false
  );
  v_shift_id := (v_res ->> 'shift_id')::uuid;
  PERFORM set_config('request.jwt.claim.sub', v_crew2_auth::text, true);
  PERFORM public.request_shift_change(
    v_shift_id, NULL,
    (v_d::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
    (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', NULL
  );
  v_res := public.review_shift(v_owner_auth, v_shift_id, 'APPROVED');
  ASSERT (v_res ->> 'target_name') = '검증크루2' AND (v_res -> 'substitute_name') = 'null'::jsonb,
    format('D5c failed: time-only approval must return a null substitute_name, got %s', v_res::text);

  -- ==========================================================================
  -- E. 급여 확정 기록 불변성
  -- ==========================================================================
  INSERT INTO public.payroll_runs (store_id, year_month, confirmed_by)
  VALUES (v_store_id, '2026-10', v_owner_id);
  INSERT INTO public.payroll_snapshots (
    store_id, profile_id, year_month, pay_type_snapshot,
    total_work_minutes, base_pay, total_pay, confirmed_by
  )
  VALUES (v_store_id, v_crew1_id, '2026-10', 'HOURLY', 60, 12000, 12000, v_owner_id);

  v_err := NULL;
  BEGIN
    UPDATE public.payroll_snapshots SET total_pay = 999999
    WHERE store_id = v_store_id AND year_month = '2026-10';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_RECORD_IMMUTABLE:payroll_snapshots',
    format('E1 failed: snapshot UPDATE must be rejected, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    DELETE FROM public.payroll_snapshots WHERE store_id = v_store_id AND year_month = '2026-10';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_RECORD_IMMUTABLE:payroll_snapshots',
    format('E2 failed: snapshot DELETE must be rejected, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    UPDATE public.payroll_runs SET confirmed_at = now()
    WHERE store_id = v_store_id AND year_month = '2026-10';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_RECORD_IMMUTABLE:payroll_runs',
    format('E3 failed: payroll_runs UPDATE must be rejected, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    DELETE FROM public.payroll_runs WHERE store_id = v_store_id AND year_month = '2026-10';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_RECORD_IMMUTABLE:payroll_runs',
    format('E4 failed: payroll_runs DELETE must be rejected, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    TRUNCATE public.payroll_snapshots;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_RECORD_IMMUTABLE:payroll_snapshots',
    format('E5 failed: snapshot TRUNCATE must be rejected, got %s', COALESCE(v_err, 'NO_ERROR'));

  ASSERT (SELECT total_pay FROM public.payroll_snapshots
          WHERE store_id = v_store_id AND year_month = '2026-10' AND profile_id = v_crew1_id) = 12000,
    'E6 failed: the snapshot must be unchanged';

  -- ==========================================================================
  -- F. 실행 권한
  -- ==========================================================================
  -- 서버 전용·내부 함수: anon / authenticated / PUBLIC 실행 불가, service_role 실행 가능(내부 헬퍼 제외).
  FOREACH v_fn IN ARRAY ARRAY[
    'public.lookup_invite_code(uuid, text)',
    'public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, boolean, boolean)',
    'public.adjust_attendance(uuid, uuid, date, timestamptz, timestamptz, integer, text, text, boolean)',
    'public.create_shift(uuid, uuid, date, timestamptz, timestamptz, boolean)',
    'public.update_shift(uuid, uuid, uuid, timestamptz, timestamptz, boolean)',
    'public.review_shift(uuid, uuid, public.shift_request_status)'
  ] LOOP
    ASSERT NOT has_function_privilege('anon', v_fn, 'EXECUTE')
       AND NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
       AND has_function_privilege('service_role', v_fn, 'EXECUTE'),
      format('F1 failed: %s must be executable by service_role only', v_fn);
    ASSERT NOT EXISTS (
      SELECT 1
      FROM pg_proc AS p
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
      WHERE p.oid = v_fn::regprocedure
        AND a.grantee = 0
        AND a.privilege_type = 'EXECUTE'
    ), format('F1 failed: PUBLIC must not have EXECUTE on %s', v_fn);
  END LOOP;

  FOREACH v_fn IN ARRAY ARRAY[
    'public._generate_invite_code()',
    'public._invite_attempt_guard(uuid, boolean)',
    'public._reject_payroll_mutation()',
    'public._guard_purchased_supply_request()'
  ] LOOP
    ASSERT NOT has_function_privilege('anon', v_fn, 'EXECUTE')
       AND NOT has_function_privilege('authenticated', v_fn, 'EXECUTE'),
      format('F2 failed: internal helper %s must not be executable by client roles', v_fn);
    ASSERT NOT EXISTS (
      SELECT 1
      FROM pg_proc AS p
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
      WHERE p.oid = v_fn::regprocedure
        AND a.grantee = 0
        AND a.privilege_type = 'EXECUTE'
    ), format('F2 failed: PUBLIC must not have EXECUTE on %s', v_fn);
  END LOOP;

  -- 세션 기반 RPC 는 authenticated 만(anon 불가).
  ASSERT has_function_privilege('authenticated', 'public.redeem_invite_code(text)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.redeem_invite_code(text)', 'EXECUTE'),
    'F3 failed: redeem_invite_code must be executable by authenticated but not anon';

  -- 이전 12-인자 시그니처는 남아 있지 않아야 한다(이름 인자 호출이 모호해진다).
  ASSERT to_regprocedure(
    'public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date)'
  ) IS NULL, 'F4 failed: the legacy update_staff_pay_profile signature must be dropped';
  -- 퇴사일 인자가 있던 15-인자 시그니처도 남아 있지 않아야 한다(Issue #47).
  ASSERT to_regprocedure(
    'public.update_staff_pay_profile(uuid, uuid, date, public.pay_type, integer, integer, integer, integer, text, text, date, date, boolean, boolean, boolean)'
  ) IS NULL, 'F4 failed: the update_staff_pay_profile signature with end-date arguments must be dropped';
  ASSERT (SELECT count(*) FROM pg_proc WHERE proname = 'update_staff_pay_profile'
            AND pronamespace = 'public'::regnamespace) = 1,
    'F4 failed: exactly one update_staff_pay_profile overload must exist';

  RAISE NOTICE 'ALL M1 RPC INPUT INTEGRITY TESTS PASSED!';
END;
$$;

-- 클라이언트 세션(authenticated)은 시도 제한 테이블을 직접 건드릴 수 없고,
-- 한도에 걸린 계정이 스스로 카운터를 지울 수도 없다.
DO $$
DECLARE
  v_uid uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3321';
  v_err text;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (v_uid, 'i33-session@test.local');
  INSERT INTO public.invite_code_attempts (auth_user_id, failed_count, window_started_at)
  VALUES (v_uid, 5, now());

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);

  v_err := NULL;
  BEGIN
    DELETE FROM public.invite_code_attempts WHERE auth_user_id = v_uid;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('G1 failed: expected 42501 on direct counter delete, got %s', COALESCE(v_err, 'NONE'));

  v_err := NULL;
  BEGIN
    PERFORM public._invite_attempt_guard(v_uid, false);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('G2 failed: expected 42501 on internal helper execution, got %s', COALESCE(v_err, 'NONE'));

  v_err := NULL;
  BEGIN
    PERFORM public.lookup_invite_code(v_uid, 'ZZZ333');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501',
    format('G3 failed: expected 42501 on server-only lookup, got %s', COALESCE(v_err, 'NONE'));

  -- 세션으로 직접 호출한 redeem_invite_code 도 같은 한도에 걸린다.
  v_err := NULL;
  BEGIN
    PERFORM public.redeem_invite_code('ZZZ444');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err LIKE 'INVITE_ATTEMPTS_EXCEEDED:%',
    format('G4 failed: direct session call must hit the lockout, got %s', COALESCE(v_err, 'NO_ERROR'));

  RESET ROLE;
END;
$$;

-- H. 필요 물품: 로그인 세션(RLS + 트리거)으로 구매 완료 건의 내용 수정 권한을 확인한다.
--    테이블 권한은 CI 부트스트랩의 Supabase 기본 권한 그대로다.
--    행을 걸러 내는 것은 RLS, 열 변경을 막는 것은 트리거다.

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa34';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3401';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3402';
  v_crew_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb3403';
  v_owner_id uuid;
  v_mgr_id uuid;
  v_crew_id uuid;
  v_needed_id uuid;
  v_done_id uuid;
  v_row public.supply_requests%ROWTYPE;
  v_err text;
  v_count integer;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i33-supply-owner@test.local'),
    (v_mgr_auth, 'i33-supply-mgr@test.local'),
    (v_crew_auth, 'i33-supply-crew@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 필요물품테스트점', 37.5085, 127.1095, 40);
  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '물품사장', 'OWNER', true) RETURNING id INTO v_owner_id;
  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_mgr_auth, '물품매니저', 'MANAGER', true) RETURNING id INTO v_mgr_id;
  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_crew_auth, '물품크루', 'CREW', true) RETURNING id INTO v_crew_id;

  -- 크루가 등록한 미완료 건 1개, 크루가 등록하고 사장이 구매 완료 처리한 건 1개
  INSERT INTO public.supply_requests (store_id, item_name, quantity_note, urgency, status, requested_by)
  VALUES (v_store_id, '키친타월', '2박스', 'NORMAL', 'NEEDED', v_crew_id)
  RETURNING id INTO v_needed_id;
  INSERT INTO public.supply_requests (
    store_id, item_name, quantity_note, urgency, status, requested_by, purchased_by, purchased_at
  )
  VALUES (v_store_id, '레몬', '1망', 'URGENT', 'PURCHASED', v_crew_id, v_owner_id, now())
  RETURNING id INTO v_done_id;

  SET LOCAL ROLE authenticated;

  -- H1. 매니저: 구매 완료 건의 물품명·메모·긴급 여부는 바꿀 수 없다.
  PERFORM set_config('request.jwt.claim.sub', v_mgr_auth::text, true);
  v_err := NULL;
  BEGIN
    UPDATE public.supply_requests SET item_name = '라임' WHERE id = v_done_id;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PURCHASED_SUPPLY_REQUEST_READ_ONLY',
    format('H1a failed: manager must not rename a purchased request, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    UPDATE public.supply_requests SET quantity_note = NULL WHERE id = v_done_id;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PURCHASED_SUPPLY_REQUEST_READ_ONLY',
    format('H1b failed: manager must not change the note of a purchased request, got %s', COALESCE(v_err, 'NO_ERROR'));

  v_err := NULL;
  BEGIN
    UPDATE public.supply_requests SET urgency = 'NORMAL' WHERE id = v_done_id;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PURCHASED_SUPPLY_REQUEST_READ_ONLY',
    format('H1c failed: manager must not change the urgency of a purchased request, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- 되돌리면서 내용까지 바꾸는 한 번의 UPDATE 도 막는다(먼저 되돌린 뒤 수정해야 한다).
  v_err := NULL;
  BEGIN
    UPDATE public.supply_requests
    SET status = 'NEEDED', purchased_by = NULL, purchased_at = NULL, item_name = '라임'
    WHERE id = v_done_id;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PURCHASED_SUPPLY_REQUEST_READ_ONLY',
    format('H1d failed: reopen + content change in one statement must be rejected, got %s', COALESCE(v_err, 'NO_ERROR'));

  SELECT * INTO v_row FROM public.supply_requests WHERE id = v_done_id;
  ASSERT v_row.item_name = '레몬' AND v_row.quantity_note = '1망'
     AND v_row.urgency = 'URGENT' AND v_row.status = 'PURCHASED',
    'H1e failed: the purchased request must be unchanged';

  -- H2. 매니저: 타인(크루)이 등록한 미완료 건은 수정할 수 있다.
  UPDATE public.supply_requests
  SET item_name = '키친타월(대)', quantity_note = '3박스', urgency = 'URGENT'
  WHERE id = v_needed_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 1, 'H2 failed: manager must be able to edit another member''s NEEDED request';

  -- H3. 매니저: 상태 전환(구매 완료 처리 · 필요함으로 되돌리기)은 그대로 된다.
  UPDATE public.supply_requests
  SET status = 'PURCHASED', purchased_by = v_mgr_id, purchased_at = now()
  WHERE id = v_needed_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 1, 'H3a failed: manager must be able to mark a request purchased';

  UPDATE public.supply_requests
  SET status = 'NEEDED', purchased_by = NULL, purchased_at = NULL
  WHERE id = v_done_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 1, 'H3b failed: manager must be able to reopen a purchased request';
  SELECT * INTO v_row FROM public.supply_requests WHERE id = v_done_id;
  ASSERT v_row.status = 'NEEDED' AND v_row.purchased_by IS NULL AND v_row.item_name = '레몬',
    'H3c failed: reopen must only change the status fields';

  -- 되돌린 뒤에는 미완료 건이므로 매니저가 내용을 고칠 수 있다.
  UPDATE public.supply_requests SET item_name = '레몬(국산)' WHERE id = v_done_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 1, 'H3d failed: a reopened request must be editable by the manager';

  -- H4. 사장: 구매 완료 건의 내용도 수정할 수 있다.
  PERFORM set_config('request.jwt.claim.sub', v_owner_auth::text, true);
  UPDATE public.supply_requests
  SET item_name = '키친타월(특대)', quantity_note = NULL, urgency = 'NORMAL'
  WHERE id = v_needed_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 1, 'H4a failed: owner must be able to edit a purchased request';
  SELECT * INTO v_row FROM public.supply_requests WHERE id = v_needed_id;
  ASSERT v_row.status = 'PURCHASED' AND v_row.item_name = '키친타월(특대)'
     AND v_row.quantity_note IS NULL AND v_row.urgency = 'NORMAL',
    'H4b failed: owner edit of a purchased request must be stored';

  -- H5. 크루: 구매 완료 건은 기존 RLS 대로 아예 대상 행이 되지 않는다(0행, 오류 없음).
  PERFORM set_config('request.jwt.claim.sub', v_crew_auth::text, true);
  UPDATE public.supply_requests SET item_name = '크루수정' WHERE id = v_needed_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 0, 'H5a failed: crew must not reach a purchased request';
  -- 본인이 등록한 미완료 건은 계속 수정할 수 있다.
  UPDATE public.supply_requests SET quantity_note = '2망' WHERE id = v_done_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 1, 'H5b failed: crew must still be able to edit their own NEEDED request';

  RESET ROLE;

  -- H6. 로그인 세션이 아닌 경로(service_role · 서버 전용 RPC · 마이그레이션)는 검사하지 않는다.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  UPDATE public.supply_requests SET item_name = '서버수정' WHERE id = v_needed_id;
  ASSERT (SELECT item_name FROM public.supply_requests WHERE id = v_needed_id) = '서버수정',
    'H6 failed: a non-session path must not be blocked by the guard';

  RAISE NOTICE 'ALL SUPPLY REQUEST GUARD TESTS PASSED!';
END;
$$;

-- I. 오픈 없는 날 VOID 로 확인한 근태 (GitHub Issue #56)
--    전체 보정(Case 3)은 no_open_resolution 을 바꾸지 않는다. VOID 행에 시각을 다시 넣으면
--    ADJUSTED 로 보이지만 급여에서 빠지므로 거부한다. 바로잡는 길은 WORKED 확인(Case 1)이다.
--    급여 반영까지 보려고 지난달 날짜와 전용 매장을 쓴다(확정하면 그 달이 잠긴다).
DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa56';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb5601';
  v_owner_id uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee5601';
  v_void_crew uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee5602';
  v_open_crew uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee5603';
  v_started date := public.kst_business_date(now()) - 400;
  v_month date := (date_trunc('month', public.kst_business_date(now())) - interval '1 month')::date;
  v_ym char(7);
  v_no_open_day date;
  v_open_day date;
  v_op_id uuid;
  v_before public.attendance_logs%ROWTYPE;
  v_att public.attendance_logs%ROWTYPE;
  v_res jsonb;
  v_err text;
  v_minutes integer;
  v_base_pay integer;
BEGIN
  v_ym := to_char(v_month, 'YYYY-MM');
  v_no_open_day := v_month + 4;
  v_open_day := v_month + 9;

  INSERT INTO auth.users (id, email) VALUES (v_owner_auth, 'i56-void-owner@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 미근무재입력테스트점', 37.5085, 127.1095, 40);
  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner_id, v_store_id, v_owner_auth, '무효사장', 'OWNER', true),
    (v_void_crew, v_store_id, NULL, '무효크루', 'CREW', true),
    (v_open_crew, v_store_id, NULL, '오픈일크루', 'CREW', true);
  INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on) VALUES
    (v_void_crew, v_store_id, v_started),
    (v_open_crew, v_store_id, v_started);
  INSERT INTO public.employee_pay_terms
    (profile_id, store_id, effective_from, pay_type, hourly_wage, rounding_unit, default_break_minutes)
  VALUES
    (v_void_crew, v_store_id, v_started, 'HOURLY', 10000, 10, 0),
    (v_open_crew, v_store_id, v_started, 'HOURLY', 10000, 10, 0);

  -- 오픈 행이 없는 날의 미연결 출근 기록(17:00 ~ 23:00)을 미근무(VOID)로 확인한다.
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at, clock_out_at)
  VALUES (
    v_store_id, v_no_open_day, v_void_crew,
    (v_no_open_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_no_open_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul'
  );
  v_res := public.adjust_attendance(
    v_owner_auth, v_void_crew, v_no_open_day, NULL, NULL, NULL, '매장 휴무 · 미근무 오작동', 'VOID', false
  );
  ASSERT (v_res ->> 'no_open_resolution') = 'VOID',
    format('I0 failed: fixture must resolve the no-open row as VOID, got %s', v_res::text);
  SELECT * INTO v_before FROM public.attendance_logs
  WHERE store_id = v_store_id AND business_date = v_no_open_day AND profile_id = v_void_crew;

  -- I1. VOID 행에 전체 보정으로 시각을 다시 넣으면 거부하고, 행은 그대로 둔다.
  v_err := NULL;
  BEGIN
    PERFORM public.adjust_attendance(
      v_owner_auth, v_void_crew, v_no_open_day,
      (v_no_open_day::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
      (v_no_open_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
      0, '전체 보정으로 다시 입력', NULL, false
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'VOID_ATTENDANCE_NOT_ADJUSTABLE',
    format('I1a failed: full adjustment of a VOID row must be rejected, got %s', COALESCE(v_err, 'NO_ERROR'));
  SELECT * INTO v_att FROM public.attendance_logs WHERE id = v_before.id;
  ASSERT v_att.no_open_resolution = 'VOID'
     AND v_att.clock_in_at = v_before.clock_in_at
     AND v_att.clock_out_at = v_before.clock_out_at
     AND v_att.break_minutes IS NOT DISTINCT FROM v_before.break_minutes
     AND v_att.adjustment_reason = v_before.adjustment_reason
     AND v_att.adjusted_at = v_before.adjusted_at,
    'I1b failed: a rejected full adjustment must leave the VOID row unchanged';

  -- I2. 같은 행을 WORKED 로 다시 확인하면 새 시각(18:00 ~ 23:00, 300분)으로 급여에 들어간다.
  v_res := public.adjust_attendance(
    v_owner_auth, v_void_crew, v_no_open_day,
    (v_no_open_day::timestamp + interval '18 hours') AT TIME ZONE 'Asia/Seoul',
    (v_no_open_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul',
    0, '실제 근무 확인', 'WORKED', false
  );
  ASSERT (v_res ->> 'no_open_resolution') = 'WORKED' AND (v_res ->> 'status') = 'ADJUSTED',
    format('I2a failed: a VOID row must still be re-resolvable as WORKED, got %s', v_res::text);

  -- I3. 오픈 행이 있는 날의 일반 근태 전체 보정은 그대로 된다(17:00 ~ 23:00 -> 17:00 ~ 22:00).
  INSERT INTO public.daily_operations
    (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
     attendance_confirmed_at, no_handover_issue, closed_by, closed_at)
  VALUES (
    v_store_id, v_open_day, 'CLOSED', v_owner_id,
    (v_open_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_open_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_open_day::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul', true, v_owner_id,
    (v_open_day::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul'
  )
  RETURNING id INTO v_op_id;
  INSERT INTO public.attendance_logs
    (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
  VALUES (
    v_store_id, v_open_day, v_op_id, v_open_crew,
    (v_open_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_open_day::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', 0
  );
  v_res := public.adjust_attendance(
    v_owner_auth, v_open_crew, v_open_day,
    (v_open_day::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
    (v_open_day::timestamp + interval '22 hours') AT TIME ZONE 'Asia/Seoul',
    0, '퇴근 체크 누락', NULL, false
  );
  ASSERT (v_res ->> 'status') = 'ADJUSTED',
    format('I3a failed: full adjustment on an open-day row must still succeed, got %s', v_res::text);
  SELECT * INTO v_att FROM public.attendance_logs
  WHERE store_id = v_store_id AND business_date = v_open_day AND profile_id = v_open_crew;
  ASSERT v_att.status = 'ADJUSTED' AND v_att.operation_id = v_op_id AND v_att.no_open_resolution IS NULL
     AND v_att.clock_out_at = (v_open_day::timestamp + interval '22 hours') AT TIME ZONE 'Asia/Seoul',
    'I3b failed: full adjustment must keep the operation link and store the new clock-out';

  -- I4. 확정하면 두 직원 모두 300분 · 50,000원 · 보정 1건으로 잡힌다.
  v_res := public.confirm_payroll(v_owner_auth, v_ym, '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = true,
    format('I4a failed: the month must confirm once the VOID row is re-resolved, got %s', v_res::text);
  SELECT total_work_minutes, base_pay INTO v_minutes, v_base_pay
  FROM public.payroll_snapshots
  WHERE store_id = v_store_id AND profile_id = v_void_crew AND year_month = v_ym;
  ASSERT v_minutes = 300 AND v_base_pay = 50000,
    format('I4b failed: the re-resolved WORKED row must count in payroll (300 min, 50000), got %s min, %s',
      v_minutes, v_base_pay);
  SELECT total_work_minutes, base_pay INTO v_minutes, v_base_pay
  FROM public.payroll_snapshots
  WHERE store_id = v_store_id AND profile_id = v_open_crew AND year_month = v_ym;
  ASSERT v_minutes = 300 AND v_base_pay = 50000,
    format('I4c failed: the adjusted open-day row must count in payroll (300 min, 50000), got %s min, %s',
      v_minutes, v_base_pay);

  RAISE NOTICE 'ALL VOID ATTENDANCE RE-ENTRY TESTS PASSED!';
END;
$$;

ROLLBACK;
