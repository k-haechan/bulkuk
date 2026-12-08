-- ============================================================================
-- Bulkuk (벌컥) M1 예상 ↔ 확정 급여 패리티 골든 테스트 (GitHub Issue #33 · M-5)
-- 마이그레이션이 적용된 DB에서 실행하며 ROLLBACK 으로 흔적을 남기지 않는다.
--
-- 아래 v_cases 의 달러 인용(parity 태그) JSON 이 예상 급여(frontend/src/lib/payroll/calc.ts)와
-- 확정 급여(confirm_payroll)가 함께 쓰는 단일 골든 세트다.
--   * 이 파일: 각 사례를 2026-09 정산월에 넣고 confirm_payroll 스냅샷을 expected 와 대조한다.
--   * frontend/src/lib/payroll/parity.test.ts: 같은 JSON 을 이 파일에서 읽어 calc.ts 결과를
--     같은 expected 와 대조한다. (프런트 CI 에는 DB 가 없으므로 값으로 맞춘다)
-- 사례를 고치거나 추가할 때는 expected 를 양쪽 테스트가 모두 통과하는 값으로 둔다.
--
-- 사례 구성 (P1·P2·P4·P6 은 초 미만 자리가 월 합계 절사 경계에 걸리는 입력):
--   P1  10원 절사 · 8시간에서 1마이크로초 모자람 → 95,990원 / 479분 (밀리초로 읽으면 96,000원 / 480분)
--   P2  1원 절사 · 경계를 1마이크로초 미만으로 넘김 → 80,241원 (밀리초로 읽으면 80,240원)
--   P3  월중 시급 변경 + 휴게 차감 + 음수 조정
--   P4  근태 2건의 초 미만 합이 10원 경계를 넘김 → 134,430원 (밀리초로 읽으면 134,420원)
--   P5  월급제 · 근태 0건 · 퇴사월 일할 조정 예
--   P6  월급제 · 근무 시간 분 경계 · 조정으로 0원 하한
--   P7  끝자리 0이 생략된 소수 초(.5) + 휴게 60분, 절사 경계와 정확히 일치
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_cases jsonb := $parity$
[
  {
    "id": "P1",
    "terms": [
      {"effective_from": "2026-08-01", "pay_type": "HOURLY", "hourly_wage": 12000, "monthly_salary": null, "rounding_unit": 10}
    ],
    "attendances": [
      {"business_date": "2026-09-10", "clock_in_at": "2026-09-10T17:00:00.000001+09:00", "clock_out_at": "2026-09-11T01:00:00+09:00", "break_minutes": 0}
    ],
    "adjustment_amount": 0,
    "expected": {"base_pay": 95990, "total_work_minutes": 479, "total_pay": 95990, "worked_seconds": [28799]}
  },
  {
    "id": "P2",
    "terms": [
      {"effective_from": "2026-08-01", "pay_type": "HOURLY", "hourly_wage": 10030, "monthly_salary": null, "rounding_unit": 1}
    ],
    "attendances": [
      {"business_date": "2026-09-11", "clock_in_at": "2026-09-11T17:00:00+09:00", "clock_out_at": "2026-09-12T01:00:00.358924+09:00", "break_minutes": 0}
    ],
    "adjustment_amount": 0,
    "expected": {"base_pay": 80241, "total_work_minutes": 480, "total_pay": 80241, "worked_seconds": [28800]}
  },
  {
    "id": "P3",
    "terms": [
      {"effective_from": "2026-08-01", "pay_type": "HOURLY", "hourly_wage": 10000, "monthly_salary": null, "rounding_unit": 10},
      {"effective_from": "2026-09-15", "pay_type": "HOURLY", "hourly_wage": 12000, "monthly_salary": null, "rounding_unit": 10}
    ],
    "attendances": [
      {"business_date": "2026-09-10", "clock_in_at": "2026-09-10T17:00:00+09:00", "clock_out_at": "2026-09-10T21:30:00+09:00", "break_minutes": 30},
      {"business_date": "2026-09-20", "clock_in_at": "2026-09-20T17:00:00+09:00", "clock_out_at": "2026-09-20T19:17:00+09:00", "break_minutes": 0}
    ],
    "adjustment_amount": -5000,
    "expected": {"base_pay": 67400, "total_work_minutes": 407, "total_pay": 62400, "worked_seconds": [16200, 8220]}
  },
  {
    "id": "P4",
    "terms": [
      {"effective_from": "2026-08-01", "pay_type": "HOURLY", "hourly_wage": 10320, "monthly_salary": null, "rounding_unit": 10}
    ],
    "attendances": [
      {"business_date": "2026-09-14", "clock_in_at": "2026-09-14T17:00:00.734868+09:00", "clock_out_at": "2026-09-14T23:07:06.919374+09:00", "break_minutes": 0},
      {"business_date": "2026-09-15", "clock_in_at": "2026-09-15T17:00:00.879109+09:00", "clock_out_at": "2026-09-15T23:54:28.880909+09:00", "break_minutes": 0}
    ],
    "adjustment_amount": 0,
    "expected": {"base_pay": 134430, "total_work_minutes": 781, "total_pay": 134430, "worked_seconds": [22026, 24868]}
  },
  {
    "id": "P5",
    "terms": [
      {"effective_from": "2026-08-01", "pay_type": "MONTHLY", "hourly_wage": null, "monthly_salary": 2800000, "rounding_unit": 10}
    ],
    "attendances": [],
    "adjustment_amount": -1400000,
    "expected": {"base_pay": 2800000, "total_work_minutes": 0, "total_pay": 1400000}
  },
  {
    "id": "P6",
    "terms": [
      {"effective_from": "2026-08-01", "pay_type": "MONTHLY", "hourly_wage": null, "monthly_salary": 2600000, "rounding_unit": 10}
    ],
    "attendances": [
      {"business_date": "2026-09-12", "clock_in_at": "2026-09-12T17:00:00.000001+09:00", "clock_out_at": "2026-09-13T01:00:00+09:00", "break_minutes": 0}
    ],
    "adjustment_amount": -3000000,
    "expected": {"base_pay": 2600000, "total_work_minutes": 479, "total_pay": 0}
  },
  {
    "id": "P7",
    "terms": [
      {"effective_from": "2026-08-01", "pay_type": "HOURLY", "hourly_wage": 12000, "monthly_salary": null, "rounding_unit": 10}
    ],
    "attendances": [
      {"business_date": "2026-09-13", "clock_in_at": "2026-09-13T17:00:00.5+09:00", "clock_out_at": "2026-09-14T01:00:00.5+09:00", "break_minutes": 60}
    ],
    "adjustment_amount": 0,
    "expected": {"base_pay": 84000, "total_work_minutes": 480, "total_pay": 84000, "worked_seconds": [28800]}
  }
]
$parity$::jsonb;
  v_year_month char(7) := '2026-09';
  v_started_on date := DATE '2026-08-01';
  v_store_id uuid := '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a01';
  v_owner_auth uuid := '5b5b5b5b-5b5b-5b5b-5b5b-5b5b5b5b5b01';
  v_owner_id uuid;
  v_case jsonb;
  v_term jsonb;
  v_att jsonb;
  v_first_term boolean;
  v_profile_id uuid;
  v_op_id uuid;
  v_business_date date;
  v_adjustments jsonb := '{}'::jsonb;
  v_profile_by_case jsonb := '{}'::jsonb;
  v_res jsonb;
  v_snap public.payroll_snapshots%ROWTYPE;
  v_worked jsonb;
BEGIN
  -- --------------------------------------------------------------------------
  -- Fixture: 매장 · 사장 · 사례별 직원 1명 · 근태가 있는 영업일은 모두 CLOSED
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES (v_owner_auth, 'parity-owner@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 패리티테스트점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '패리티사장', 'OWNER', true)
  RETURNING id INTO v_owner_id;

  FOR v_case IN SELECT * FROM jsonb_array_elements(v_cases) LOOP
    v_first_term := true;
    FOR v_term IN
      SELECT t.value
      FROM jsonb_array_elements(v_case -> 'terms') AS t(value)
      ORDER BY t.value ->> 'effective_from'
    LOOP
      IF v_first_term THEN
        v_res := public.create_staff_profile(
          v_owner_auth,
          '패리티' || (v_case ->> 'id'),
          'CREW',
          (v_term ->> 'pay_type')::public.pay_type,
          (v_term ->> 'hourly_wage')::integer,
          (v_term ->> 'monthly_salary')::integer,
          v_started_on,
          (v_term ->> 'rounding_unit')::integer,
          0, NULL, NULL, 72
        );
        v_profile_id := (v_res ->> 'profile_id')::uuid;
        v_first_term := false;
      ELSE
        PERFORM public.update_staff_pay_profile(
          v_owner_auth,
          v_profile_id,
          (v_term ->> 'effective_from')::date,
          (v_term ->> 'pay_type')::public.pay_type,
          (v_term ->> 'hourly_wage')::integer,
          (v_term ->> 'monthly_salary')::integer,
          (v_term ->> 'rounding_unit')::integer,
          0
        );
      END IF;
    END LOOP;

    v_profile_by_case := v_profile_by_case
      || jsonb_build_object(v_case ->> 'id', v_profile_id);

    FOR v_att IN SELECT * FROM jsonb_array_elements(v_case -> 'attendances') LOOP
      v_business_date := (v_att ->> 'business_date')::date;

      SELECT id INTO v_op_id
      FROM public.daily_operations
      WHERE store_id = v_store_id AND business_date = v_business_date;

      IF NOT FOUND THEN
        INSERT INTO public.daily_operations (
          store_id, business_date, status, opened_by, opened_at,
          prev_handover_confirmed_at, open_checklist_snapshot,
          attendance_confirmed_at, close_checklist_snapshot, no_handover_issue, closed_by, closed_at
        )
        VALUES (
          v_store_id, v_business_date, 'CLOSED', v_owner_id,
          (v_business_date::timestamp + interval '16 hours') AT TIME ZONE 'Asia/Seoul',
          (v_business_date::timestamp + interval '16 hours') AT TIME ZONE 'Asia/Seoul',
          '[]'::jsonb,
          (v_business_date::timestamp + interval '26 hours') AT TIME ZONE 'Asia/Seoul',
          '[]'::jsonb, true, v_owner_id,
          (v_business_date::timestamp + interval '26 hours') AT TIME ZONE 'Asia/Seoul'
        )
        RETURNING id INTO v_op_id;
      END IF;

      INSERT INTO public.attendance_logs (
        store_id, business_date, operation_id, profile_id,
        clock_in_at, clock_out_at, break_minutes, status
      )
      VALUES (
        v_store_id, v_business_date, v_op_id, v_profile_id,
        (v_att ->> 'clock_in_at')::timestamptz,
        (v_att ->> 'clock_out_at')::timestamptz,
        (v_att ->> 'break_minutes')::integer,
        'NORMAL'
      );
    END LOOP;

    IF (v_case ->> 'adjustment_amount')::integer <> 0 THEN
      v_adjustments := v_adjustments || jsonb_build_object(
        v_profile_id::text,
        jsonb_build_object(
          'adjustment_amount', (v_case ->> 'adjustment_amount')::integer,
          'adjustment_note', '패리티 ' || (v_case ->> 'id')
        )
      );
    END IF;
  END LOOP;

  -- --------------------------------------------------------------------------
  -- confirm_payroll 스냅샷이 골든 expected 와 일치해야 한다
  -- --------------------------------------------------------------------------
  v_res := public.confirm_payroll(v_owner_auth, v_year_month, v_adjustments);
  ASSERT (v_res ->> 'ok')::boolean = true
     AND (v_res ->> 'snapshot_count')::integer = jsonb_array_length(v_cases),
    format('Parity setup failed: expected ok=true & %s snapshots, got %s',
      jsonb_array_length(v_cases), v_res::text);

  FOR v_case IN SELECT * FROM jsonb_array_elements(v_cases) LOOP
    SELECT * INTO v_snap
    FROM public.payroll_snapshots
    WHERE store_id = v_store_id
      AND year_month = v_year_month
      AND profile_id = (v_profile_by_case ->> (v_case ->> 'id'))::uuid;

    ASSERT FOUND, format('Parity %s failed: snapshot missing', v_case ->> 'id');

    ASSERT v_snap.base_pay = (v_case #>> '{expected,base_pay}')::integer,
      format('Parity %s failed: expected base_pay %s, got %s',
        v_case ->> 'id', v_case #>> '{expected,base_pay}', v_snap.base_pay);

    ASSERT v_snap.total_work_minutes = (v_case #>> '{expected,total_work_minutes}')::integer,
      format('Parity %s failed: expected total_work_minutes %s, got %s',
        v_case ->> 'id', v_case #>> '{expected,total_work_minutes}', v_snap.total_work_minutes);

    ASSERT v_snap.total_pay = (v_case #>> '{expected,total_pay}')::integer,
      format('Parity %s failed: expected total_pay %s, got %s',
        v_case ->> 'id', v_case #>> '{expected,total_pay}', v_snap.total_pay);

    ASSERT v_snap.adjustment_amount = (v_case ->> 'adjustment_amount')::integer,
      format('Parity %s failed: expected adjustment_amount %s, got %s',
        v_case ->> 'id', v_case ->> 'adjustment_amount', v_snap.adjustment_amount);

    IF v_case -> 'expected' ? 'worked_seconds' THEN
      SELECT COALESCE(
        jsonb_agg((b.value ->> 'worked_seconds')::integer ORDER BY b.value ->> 'business_date'),
        '[]'::jsonb
      )
      INTO v_worked
      FROM jsonb_array_elements(v_snap.allowances_json -> 'hourly_breakdown') AS b(value);

      ASSERT v_worked = v_case #> '{expected,worked_seconds}',
        format('Parity %s failed: expected worked_seconds %s, got %s',
          v_case ->> 'id', v_case #>> '{expected,worked_seconds}', v_worked::text);
    END IF;
  END LOOP;

  RAISE NOTICE 'ALL M1 PAYROLL PARITY GOLDEN TESTS PASSED! (% cases)', jsonb_array_length(v_cases);
END;
$$;

ROLLBACK;
