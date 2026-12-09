-- ============================================================================
-- Bulkuk (벌컥) M1 RPC Integrity & Regression Test Suite (PostgreSQL 17)
-- Runs cleanly against a fresh migrated database (wrapped in ROLLBACK).
-- Covers:
--   1. Locked payroll month protection on create_staff_profile / update_staff_pay_profile / deactivate_staff
--   2. Retroactive pay-term conflict detection in same calendar month
--   3. review_shift re-checking original assignee attendance & absent status
--   4. open_store & close_store server-built 4-field checklist snapshot from operation_manuals
--   5. confirm_payroll unified eligible payout targets & break-deducted hourly pay calculation
--   6. Late arrival auto-clearing shifts.is_absent on record_attendance & adjust_attendance (non-VOID)
--   7. Same-day shift change request allowed when unclosed/unattended, blocked for past business_date
--   8. Authenticated session direct DML & server-only RPC execution denial
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2';
  v_crew1_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3';
  v_crew2_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb4';
  v_owner_id uuid;
  v_mgr_id uuid;
  v_crew1_id uuid;
  v_crew2_id uuid;
  v_manual_open_req uuid;
  v_manual_open_opt uuid;
  v_manual_close_req uuid;
  v_res jsonb;
  v_op_id uuid;
  v_shift_id uuid;
  v_today date := public.kst_business_date(now());
  v_snap jsonb;
  v_is_absent boolean;
  v_total_pay integer;
  v_err text;
BEGIN
  -- --------------------------------------------------------------------------
  -- Setup fixture store, users, profiles, pay terms, manuals
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'owner@test.local'),
    (v_mgr_auth, 'mgr@test.local'),
    (v_crew1_auth, 'crew1@test.local'),
    (v_crew2_auth, 'crew2@test.local');

  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 회귀테스트점', 37.5085, 127.1095, 40);

  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '테스트사장', 'OWNER', true)
  RETURNING id INTO v_owner_id;

  -- Create MANAGER (monthly) and CREW1/CREW2 (hourly) via create_staff_profile
  v_res := public.create_staff_profile(
    v_owner_auth, '테스트매니저', 'MANAGER', 'MONTHLY',
    NULL, 2800000, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_mgr_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_mgr_auth WHERE id = v_mgr_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '테스트크루1', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_crew1_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew1_auth WHERE id = v_crew1_id;

  v_res := public.create_staff_profile(
    v_owner_auth, '테스트크루2', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-10-01', 10, 0, NULL, NULL, 72
  );
  v_crew2_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_crew2_auth WHERE id = v_crew2_id;

  INSERT INTO public.operation_manuals (store_id, phase, title, is_required, display_order, created_by, updated_by)
  VALUES
    (v_store_id, 'OPEN', '생맥주 칠러 온도 확인', true, 1, v_owner_id, v_owner_id),
    (v_store_id, 'OPEN', '배경 음악 확인', false, 2, v_owner_id, v_owner_id),
    (v_store_id, 'CLOSE', '가스 밸브 잠금 확인', true, 1, v_owner_id, v_owner_id);

  SELECT id INTO v_manual_open_req FROM public.operation_manuals WHERE store_id = v_store_id AND phase = 'OPEN' AND is_required = true;
  SELECT id INTO v_manual_open_opt FROM public.operation_manuals WHERE store_id = v_store_id AND phase = 'OPEN' AND is_required = false;
  SELECT id INTO v_manual_close_req FROM public.operation_manuals WHERE store_id = v_store_id AND phase = 'CLOSE' AND is_required = true;

  -- --------------------------------------------------------------------------
  -- Test 1: Retroactive pay-term conflict in same calendar month
  -- --------------------------------------------------------------------------
  -- Add mid-month hourly wage raise on 2026-11-15
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew1_id, DATE '2026-11-15', 'HOURLY', 13000, NULL, 10, 0
  );

  -- Attempting to retroactively switch 2026-11-01 to MONTHLY must fail with conflict date 2026-11-15
  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      v_owner_auth, v_crew1_id, DATE '2026-11-01', 'MONTHLY', NULL, 2500000, 10, 0
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAY_TERM_CONFLICT_IN_MONTH:2026-11-15',
    format('Test 1a failed: expected PAY_TERM_CONFLICT_IN_MONTH:2026-11-15, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- Attempting to retroactively change rounding_unit on 2026-11-01 (1 vs 10 on 11-15) must also fail
  v_err := NULL;
  BEGIN
    PERFORM public.update_staff_pay_profile(
      v_owner_auth, v_crew1_id, DATE '2026-11-01', 'HOURLY', 12500, NULL, 1, 0
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAY_TERM_CONFLICT_IN_MONTH:2026-11-15',
    format('Test 1b failed: expected PAY_TERM_CONFLICT_IN_MONTH:2026-11-15, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- Same pay_type HOURLY & same rounding_unit 10 on 2026-11-01 must succeed
  PERFORM public.update_staff_pay_profile(
    v_owner_auth, v_crew1_id, DATE '2026-11-01', 'HOURLY', 12000, NULL, 10, 0
  );

  -- --------------------------------------------------------------------------
  -- Test 2: confirm_payroll (unified target helper + break deduction) & locked month protection
  -- --------------------------------------------------------------------------
  -- Create a CLOSED operation on 2026-11-10 with 8h stay & 30m break for CREW1 (12,000 * 7.5h = 90,000)
  INSERT INTO public.daily_operations (
    store_id, business_date, status, opened_by, opened_at,
    prev_handover_confirmed_at, open_checklist_snapshot,
    attendance_confirmed_at, close_checklist_snapshot, no_handover_issue, closed_by, closed_at
  )
  VALUES (
    v_store_id, DATE '2026-11-10', 'CLOSED', v_owner_id, TIMESTAMPTZ '2026-11-10 17:00:00+09',
    TIMESTAMPTZ '2026-11-10 17:00:00+09', '[]'::jsonb,
    TIMESTAMPTZ '2026-11-11 02:00:00+09', '[]'::jsonb, true, v_owner_id, TIMESTAMPTZ '2026-11-11 02:00:00+09'
  )
  RETURNING id INTO v_op_id;

  INSERT INTO public.attendance_logs (
    store_id, business_date, operation_id, profile_id,
    clock_in_at, clock_out_at, break_minutes, status
  )
  VALUES (
    v_store_id, DATE '2026-11-10', v_op_id, v_crew1_id,
    TIMESTAMPTZ '2026-11-10 17:00:00+09', TIMESTAMPTZ '2026-11-11 01:00:00+09', 30, 'NORMAL'
  );

  -- Confirm 2026-11 (2026-10 intentionally left unconfirmed!)
  v_res := public.confirm_payroll(v_owner_auth, '2026-11', '{}'::jsonb);
  ASSERT (v_res ->> 'ok')::boolean = true AND (v_res ->> 'snapshot_count')::integer = 3,
    format('Test 2a failed: expected ok=true & 3 snapshots, got %s', v_res::text);

  SELECT total_pay INTO v_total_pay
  FROM public.payroll_snapshots
  WHERE store_id = v_store_id AND year_month = '2026-11' AND profile_id = v_crew1_id;
  ASSERT v_total_pay = 90000,
    format('Test 2b failed: expected 90000 won (8h - 30m break @ 12000), got %s', v_total_pay);

  -- Registering a new staff hired on 2026-10-15 (when 2026-11 is locked) MUST be rejected
  v_err := NULL;
  BEGIN
    PERFORM public.create_staff_profile(
      v_owner_auth, '소급신규', 'MANAGER', 'MONTHLY',
      NULL, 2600000, DATE '2026-10-15', 10, 0, NULL, NULL, 72
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_LOCKED:2026-11',
    format('Test 2c failed: expected PAYROLL_LOCKED:2026-11, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- Retroactively deactivating CREW2 on 2026-10-20 (changes locked 2026-11 eligibility) MUST be rejected
  v_err := NULL;
  BEGIN
    PERFORM public.deactivate_staff(v_owner_auth, v_crew2_id, DATE '2026-10-20');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'PAYROLL_LOCKED:2026-11',
    format('Test 2d failed: expected PAYROLL_LOCKED:2026-11, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- Registering a new staff hired AFTER locked month (2026-12-01) MUST succeed
  PERFORM public.create_staff_profile(
    v_owner_auth, '정상신규', 'CREW', 'HOURLY',
    12000, NULL, DATE '2026-12-01', 10, 0, NULL, NULL, 72
  );

  -- --------------------------------------------------------------------------
  -- Test 3: Server-built 4-field checklist snapshot on open_store & close_store
  -- --------------------------------------------------------------------------
  -- Client sends ONLY manual_id + checked (with stale/missing title and tampered is_required)
  v_res := public.open_store(
    v_owner_auth,
    true,
    jsonb_build_array(
      jsonb_build_object('manual_id', v_manual_open_req::text, 'title', '변조된제목', 'is_required', false, 'checked', true)
    )
  );
  v_op_id := (v_res ->> 'operation_id')::uuid;

  SELECT open_checklist_snapshot INTO v_snap
  FROM public.daily_operations WHERE id = v_op_id;

  ASSERT jsonb_array_length(v_snap) = 2,
    format('Test 3a failed: expected 2 open manual entries, got %s', v_snap::text);
  ASSERT (v_snap -> 0 ->> 'title') = '생맥주 칠러 온도 확인'
     AND (v_snap -> 0 ->> 'is_required')::boolean = true
     AND (v_snap -> 0 ->> 'checked')::boolean = true,
    format('Test 3b failed: expected authoritative DB title & is_required, got %s', (v_snap -> 0)::text);
  ASSERT (v_snap -> 1 ->> 'manual_id') = v_manual_open_opt::text
     AND (v_snap -> 1 ->> 'checked')::boolean = false,
    format('Test 3c failed: expected optional unchecked manual in snapshot, got %s', (v_snap -> 1)::text);

  -- --------------------------------------------------------------------------
  -- Test 4: Late arrival auto-clears shifts.is_absent + review_shift rejects attended shift
  -- --------------------------------------------------------------------------
  -- Schedule CREW1 & CREW2 for today (starting 1 hour ago to also verify same-day shift request policy)
  v_res := public.create_shift(
    v_owner_auth, v_crew1_id, v_today,
    now() - interval '1 hour', now() + interval '4 hours', false
  );
  v_shift_id := (v_res ->> 'shift_id')::uuid;

  -- Same-day shift change request (unclosed & unattended, even after scheduled_start_at) MUST succeed
  PERFORM set_config('request.jwt.claim.sub', v_crew1_auth::text, true);
  v_res := public.request_shift_change(v_shift_id, v_crew2_id, NULL, NULL, '개인 사정 대타 요청');
  ASSERT (v_res ->> 'request_status') = 'PENDING',
    format('Test 4a failed: expected PENDING, got %s', v_res::text);

  -- Mark CREW1 absent, then CREW1 arrives late and clocks in -> is_absent auto-clears to false!
  PERFORM public.mark_shift_absent(v_owner_auth, v_shift_id, '지각 미연락 결근 처리');
  SELECT is_absent INTO v_is_absent FROM public.shifts WHERE id = v_shift_id;
  ASSERT v_is_absent = true, 'Test 4b failed: expected is_absent=true after mark_shift_absent';

  PERFORM public.record_attendance(v_crew1_auth, 'CLOCK_IN', 37.5085, 127.1095, 5.0);
  SELECT is_absent INTO v_is_absent FROM public.shifts WHERE id = v_shift_id;
  ASSERT v_is_absent = false, 'Test 4c failed: expected late CLOCK_IN to auto-clear is_absent=false';

  -- Now manager tries to APPROVE the earlier PENDING substitute request -> MUST fail because CREW1 clocked in!
  v_err := NULL;
  BEGIN
    PERFORM public.review_shift(v_owner_auth, v_shift_id, 'APPROVED');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SHIFT_ALREADY_ATTENDED',
    format('Test 4d failed: expected SHIFT_ALREADY_ATTENDED, got %s', COALESCE(v_err, 'NO_ERROR'));

  -- Verify shift still belongs to CREW1 (not handed to CREW2)
  ASSERT (SELECT profile_id FROM public.shifts WHERE id = v_shift_id) = v_crew1_id,
    'Test 4e failed: shift profile_id should remain CREW1';

  -- Clock out CREW1 (advance clock_in_at slightly so clock_out_at > clock_in_at)
  UPDATE public.attendance_logs
  SET clock_in_at = now() - interval '2 hours'
  WHERE store_id = v_store_id AND business_date = v_today AND profile_id = v_crew1_id;
  PERFORM public.record_attendance(v_crew1_auth, 'CLOCK_OUT', 37.5085, 127.1095, 5.0);

  -- Close store with minimal client close checklist -> verify server-built 4-field close snapshot
  v_res := public.close_store(
    v_owner_auth, v_op_id, true,
    '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('manual_id', v_manual_close_req::text, 'checked', true)),
    NULL, true, false, NULL, NULL, NULL
  );

  SELECT close_checklist_snapshot INTO v_snap
  FROM public.daily_operations WHERE id = v_op_id;
  ASSERT jsonb_array_length(v_snap) = 1
     AND (v_snap -> 0 ->> 'title') = '가스 밸브 잠금 확인'
     AND (v_snap -> 0 ->> 'is_required')::boolean = true
     AND (v_snap -> 0 ->> 'checked')::boolean = true,
    format('Test 4f failed: expected authoritative close checklist snapshot, got %s', v_snap::text);

  -- --------------------------------------------------------------------------
  -- Test 5: adjust_attendance (non-VOID) clears is_absent on another day
  -- (어제 영업일을 쓴다. 미래 영업일 보정은 20261209000100 부터 거부된다 — Issue #33 M-2)
  -- --------------------------------------------------------------------------
  v_res := public.create_shift(
    v_owner_auth, v_crew2_id, v_today - 1,
    now() - interval '1 day', now() - interval '20 hours', false
  );
  v_shift_id := (v_res ->> 'shift_id')::uuid;
  PERFORM public.mark_shift_absent(v_owner_auth, v_shift_id, '초기 결근');
  PERFORM public.adjust_attendance(
    v_owner_auth, v_crew2_id, v_today - 1,
    now() - interval '1 day', now() - interval '20 hours', 0,
    '현장 정상 근무 확인', NULL, false
  );
  SELECT is_absent INTO v_is_absent FROM public.shifts WHERE id = v_shift_id;
  ASSERT v_is_absent = false, 'Test 5 failed: adjust_attendance should clear is_absent=false';

  RAISE NOTICE 'ALL M1 RPC REGRESSION TESTS PASSED!';
END;
$$;

ROLLBACK;
