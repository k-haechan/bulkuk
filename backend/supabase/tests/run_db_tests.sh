#!/usr/bin/env bash
set -euo pipefail

# Runs all Supabase migrations + SQL regression tests + 2-session concurrency / lock-order tests
# against a target PostgreSQL 17 database (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE or DATABASE_URL).
# The 2-session steps commit their fixtures (payroll runs included, which cannot be deleted),
# so always run this against a throwaway database.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS_DIR="$(cd "${SCRIPT_DIR}/../migrations" && pwd)"

PSQL_ARGS=(-v ON_ERROR_STOP=1 -q)
if [[ -n "${DATABASE_URL:-}" ]]; then
  PSQL_ARGS+=("${DATABASE_URL}")
fi

# --- 2세션 테스트 도우미 ---------------------------------------------------------
# 세션 A 는 RPC 를 실행한 뒤 표시용 advisory lock 을 잡고 트랜잭션을 연 채 1초 머문다.
# 세션 B 는 그 표시가 잡힌 것을 확인한 뒤에 시작하므로, CI 가 느려도
# "A 가 매장 잠금을 쥔 상태에서 B 가 들어온다"는 순서가 고정 sleep 없이 보장된다.
wait_for_marker() {
  local key="$1" tries=0 held
  while (( tries < 150 )); do
    held="$(psql "${PSQL_ARGS[@]}" -tA -c "SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory' AND classid = 0 AND objid = ${key} AND granted;")"
    if [[ "${held}" == "1" ]]; then
      return 0
    fi
    sleep 0.1
    tries=$((tries + 1))
  done
  echo "2-session test FAILED: session A never reached its marker (${key})" >&2
  return 1
}

# start_session_a <marker key> <SQL run inside the transaction before the marker>; PID is in $!
start_session_a() {
  psql "${PSQL_ARGS[@]}" <<SQL &
BEGIN;
$2
SELECT pg_advisory_xact_lock($1);
SELECT pg_sleep(1.0);
COMMIT;
SQL
}

# run_session_b <SQL>; prints the result or the error text (never fails the script by itself)
run_session_b() {
  psql "${PSQL_ARGS[@]}" -tA -c "$1" 2>&1 || true
}

# assert_sql <label> <SQL returning one value> <expected>
assert_sql() {
  local got
  got="$(psql "${PSQL_ARGS[@]}" -tA -c "$2")"
  if [[ "${got}" != "$3" ]]; then
    echo "Concurrency test FAILED (${1}): expected '${3}', got '${got}'" >&2
    exit 1
  fi
}

echo "==> 1. Bootstrapping Supabase-compatible shims..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/ci_bootstrap.sql"

echo "==> 2. Applying migrations in lexical order..."
for f in "${MIGRATIONS_DIR}"/*.sql; do
  echo "    - $(basename "${f}")"
  psql "${PSQL_ARGS[@]}" -f "${f}"
done

echo "==> 3. Running M1 RPC regression test suite..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_rpc_regression.sql"

echo "==> 3b. Running M1 server-only read lookup test suite..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_server_read_lookups.sql"

echo "==> 3c. Running M1 estimated-vs-confirmed payroll parity golden test suite..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_payroll_parity.sql"

echo "==> 4. Running 2-session concurrency test (deactivate_staff vs record_attendance)..."
psql "${PSQL_ARGS[@]}" <<'SQL'
INSERT INTO auth.users (id, email) VALUES
  ('cccccccc-cccc-cccc-cccc-ccccccccccc1', 'conc-owner@test.local'),
  ('cccccccc-cccc-cccc-cccc-ccccccccccc2', 'conc-crew@test.local');

INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
VALUES ('dddddddd-dddd-dddd-dddd-ddddddddddd1', '동시성테스트점', 37.5085, 127.1095, 40);

INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'dddddddd-dddd-dddd-dddd-ddddddddddd1', 'cccccccc-cccc-cccc-cccc-ccccccccccc1', '동시성사장', 'OWNER', true),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2', 'dddddddd-dddd-dddd-dddd-ddddddddddd1', 'cccccccc-cccc-cccc-cccc-ccccccccccc2', '동시성크루', 'CREW', true);

INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on)
VALUES ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2', 'dddddddd-dddd-dddd-dddd-ddddddddddd1', DATE '2026-12-01');
SQL

# Session A acquires store lock via deactivate_staff and holds transaction open for 1s before COMMIT
psql "${PSQL_ARGS[@]}" <<'SQL' &
BEGIN;
SELECT public.deactivate_staff(
  'cccccccc-cccc-cccc-cccc-ccccccccccc1',
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2',
  public.kst_business_date(now())
);
SELECT pg_sleep(1.0);
COMMIT;
SQL
PID_A=$!

# Give Session A time to hold the store lock while CREW is still committed as is_active=true
sleep 0.3

# Session B attempts CLOCK_IN for CREW: must block on _lock_store, then re-read profiles and fail with INACTIVE_PROFILE
ERR_OUT="$(psql "${PSQL_ARGS[@]}" -c "SELECT public.record_attendance('cccccccc-cccc-cccc-cccc-ccccccccccc2', 'CLOCK_IN', 37.5085, 127.1095, 5.0);" 2>&1 || true)"

wait "${PID_A}"

if [[ "${ERR_OUT}" != *"INACTIVE_PROFILE"* ]]; then
  echo "Concurrency test FAILED: expected INACTIVE_PROFILE, got: ${ERR_OUT}" >&2
  exit 1
fi

ATT_COUNT="$(psql "${PSQL_ARGS[@]}" -tA -c "SELECT COUNT(*) FROM public.attendance_logs WHERE store_id = 'dddddddd-dddd-dddd-dddd-ddddddddddd1';")"
if [[ "${ATT_COUNT}" != "0" ]]; then
  echo "Concurrency test FAILED: expected 0 attendance rows, got ${ATT_COUNT}" >&2
  exit 1
fi

echo "==> 4b. Running 2-session lock-order test (reissue_invite_code vs redeem_invite_code)..."
# 잠금 순서는 매장 → 프로필 → 초대 코드다. redeem_invite_code 가 코드 행을 먼저 잠그면
# 매장 잠금을 쥔 reissue_invite_code 와 서로 기다리다 40P01(deadlock detected)이 난다.
psql "${PSQL_ARGS[@]}" <<'SQL'
INSERT INTO auth.users (id, email)
VALUES ('cccccccc-cccc-cccc-cccc-ccccccccccc3', 'conc-invitee@test.local');

INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active)
VALUES ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3', 'dddddddd-dddd-dddd-dddd-ddddddddddd1', NULL, '동시성초대대기', 'CREW', true);

INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on)
VALUES ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3', 'dddddddd-dddd-dddd-dddd-ddddddddddd1', DATE '2026-12-01');

INSERT INTO public.invite_codes (store_id, profile_id, code, expires_at, created_by)
VALUES (
  'dddddddd-dddd-dddd-dddd-ddddddddddd1',
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3',
  'LCKTST',
  now() + interval '1 hour',
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1'
);
SQL

# Session A holds the store lock (as reissue_invite_code / deactivate_staff do first), then reissues the code
psql "${PSQL_ARGS[@]}" <<'SQL' &
BEGIN;
SELECT 1 FROM public.stores WHERE id = 'dddddddd-dddd-dddd-dddd-ddddddddddd1' FOR UPDATE;
SELECT pg_advisory_xact_lock(3300);
SELECT pg_sleep(1.0);
SELECT public.reissue_invite_code(
  'cccccccc-cccc-cccc-cccc-ccccccccccc1',
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3',
  72
);
COMMIT;
SQL
PID_B=$!

wait_for_marker 3300

# Session B redeems the old code while A holds the store lock: it must wait for the store lock
# without holding the invite row, then see the code as no longer usable ({"ok": false}).
REDEEM_OUT="$(psql "${PSQL_ARGS[@]}" -tA -c "SELECT set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-ccccccccccc3', false); SELECT public.redeem_invite_code('LCKTST');" 2>&1 || true)"

if ! wait "${PID_B}"; then
  echo "Lock-order test FAILED: reissue_invite_code session failed (deadlock victim?)" >&2
  exit 1
fi

if [[ "${REDEEM_OUT}" == *"deadlock"* ]]; then
  echo "Lock-order test FAILED: deadlock detected in redeem_invite_code: ${REDEEM_OUT}" >&2
  exit 1
fi

if [[ "${REDEEM_OUT}" != *'"ok": false'* ]]; then
  echo "Lock-order test FAILED: expected {\"ok\": false} for the replaced code, got: ${REDEEM_OUT}" >&2
  exit 1
fi

LINKED_COUNT="$(psql "${PSQL_ARGS[@]}" -tA -c "SELECT COUNT(*) FROM public.profiles WHERE id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3' AND auth_user_id IS NOT NULL;")"
if [[ "${LINKED_COUNT}" != "0" ]]; then
  echo "Lock-order test FAILED: the replaced invite code must not link the profile" >&2
  exit 1
fi

echo "==> 4b2. Running 2-session expiry-clock test (reissue_invite_code commits inside an open redeem_invite_code transaction)..."
# 연결 요청의 트랜잭션이 먼저 시작되고, 재발급이 그 뒤에 시작해 매장 잠금을 먼저 잡고 커밋하는 경우다.
# 재발급은 옛 코드의 expires_at 을 자기 now() 로 당기므로, 그 값은 연결 요청의 now()(트랜잭션 시작 시각)보다 늦다.
# 잠금 뒤 다시 읽은 expires_at 을 트랜잭션 시작 시각과 비교하면 재발급으로 만료된 옛 코드로 연결된다.
psql "${PSQL_ARGS[@]}" <<'SQL'
INSERT INTO auth.users (id, email)
VALUES ('cccccccc-cccc-cccc-cccc-ccccccccccc4', 'clock-invitee@test.local');

INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active)
VALUES ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee4', 'dddddddd-dddd-dddd-dddd-ddddddddddd1', NULL, '만료시각초대대기', 'CREW', true);

INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on)
VALUES ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee4', 'dddddddd-dddd-dddd-dddd-ddddddddddd1', DATE '2026-12-01');

INSERT INTO public.invite_codes (store_id, profile_id, code, expires_at, created_by)
VALUES (
  'dddddddd-dddd-dddd-dddd-ddddddddddd1',
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee4',
  'CLKTST',
  now() + interval '1 hour',
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1'
);
SQL

# Session A opens the redeem transaction first (its now() is fixed at BEGIN) and calls redeem_invite_code
# only after the marker's 1s wait. PostgREST likewise runs set_config calls in the RPC's transaction first.
CLOCK_REDEEM_LOG="$(mktemp)"
psql "${PSQL_ARGS[@]}" -tA >"${CLOCK_REDEEM_LOG}" 2>&1 <<'SQL' &
BEGIN;
SELECT set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-ccccccccccc4', true);
SELECT pg_advisory_xact_lock(3400);
SELECT pg_sleep(1.0);
SELECT public.redeem_invite_code('CLKTST');
COMMIT;
SQL
PID_A=$!

wait_for_marker 3400

# Session B: the owner reissues after A's transaction started. It takes the store lock first and commits.
REISSUE_OUT="$(run_session_b "SELECT public.reissue_invite_code('cccccccc-cccc-cccc-cccc-ccccccccccc1', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee4', 72);")"

wait "${PID_A}" || true
CLOCK_REDEEM_OUT="$(cat "${CLOCK_REDEEM_LOG}")"
rm -f "${CLOCK_REDEEM_LOG}"

if [[ "${REISSUE_OUT}" != *'"invite_code"'* ]]; then
  echo "Expiry-clock test FAILED: reissue_invite_code must succeed before the redeem call, got: ${REISSUE_OUT}" >&2
  exit 1
fi

if [[ "${CLOCK_REDEEM_OUT}" != *'"ok": false'* ]]; then
  echo "Expiry-clock test FAILED: the code replaced before redeem took the store lock must be rejected, got: ${CLOCK_REDEEM_OUT}" >&2
  exit 1
fi

assert_sql "expiry clock: the replaced code did not link the profile" "SELECT COUNT(*) FROM public.profiles WHERE id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee4' AND auth_user_id IS NOT NULL;" "0"
assert_sql "expiry clock: the replaced code stays unused" "SELECT COUNT(*) FROM public.invite_codes WHERE code = 'CLKTST' AND used_at IS NULL;" "1"

# The reissued code still links the same account.
NEW_CODE_OUT="$(run_session_b "SELECT set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-ccccccccccc4', false); SELECT public.redeem_invite_code((SELECT code FROM public.invite_codes WHERE profile_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee4' AND used_at IS NULL AND expires_at > now()));")"
if [[ "${NEW_CODE_OUT}" != *'"ok": true'* ]]; then
  echo "Expiry-clock test FAILED: the reissued code must link the profile, got: ${NEW_CODE_OUT}" >&2
  exit 1
fi

echo "==> 4c. Running M1 RPC input integrity test suite (Issue #33)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_rpc_input_integrity.sql"

echo "==> 4d. Running M1 RLS SELECT matrix test suite (Issue #33)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_rls_select_matrix.sql"

echo "==> 4e. Running M1 operation boundary test suite (06:00 KST, close_store break map)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_operation_boundaries.sql"

echo "==> 4e2. Running M1 review follow-up test suite (Issue #55: owner unclosed, first pay term, shift reassignment)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_review_followup.sql"

echo "==> 4e3. Running M1 staff name edit test suite (Issue #63: OWNER corrects a staff name)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_staff_name_edit.sql"

echo "==> 4e4. Running M1 decision follow-up test suite (Issue #64: session UPDATE column guards, retired assignee shift edit)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_decision_followup.sql"

echo "==> 4e5. Running M1 store default shift hours test suite (Issue #80: weekday/weekend default hours, OWNER-only update)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_store_default_shift_hours.sql"

echo "==> 4e6. Running M1 default privilege audit (Issue #47: Supabase default grants, anon lockout, REVOKE gaps)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_default_privileges.sql"

echo "==> 4e7. Running M1 crew operation read scope test suite (Issue #47: today's or still-open business date only)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_crew_operation_read_scope.sql"

echo "==> 4e8. Running M1 VOID attendance recovery test suite (Issue #64: VOID -> WORKED recovery audit, roles, payroll lock)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_void_recovery.sql"

echo "==> 4e9. Running M1 confirmed payroll months lookup test suite (Issue #64: MANAGER payroll lock display, column contract, role/store isolation)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_confirmed_payroll_months.sql"

echo "==> 4e10. Running M1 shift uniqueness test suite (Issue #47: unique index, abort without changes on duplicates)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m1_shift_unique_per_business_date.sql"

echo "==> 4e11. Running M1.5 bot query read model test suite (Issue #17: locked v_bot_* views, store isolation, free-text redaction)..."
psql "${PSQL_ARGS[@]}" -f "${SCRIPT_DIR}/m15_bot_query.sql"

echo "==> 4f. Running 2-session concurrency pairs (open/clock-in, close/clock-in, adjust/confirm)..."
# 각 쌍을 양쪽 순서로 한 번씩 돌린다. 쓰기 RPC 는 모두 매장 행 잠금을 먼저 잡으므로 실제로는
# 한 줄로 실행되며, 어느 쪽이 먼저 끝나도 지켜져야 하는 불변식을 확인한다.
# 급여 확정 기록은 지울 수 없으므로(불변 트리거) 이 단계는 SQL 파일 스위트를 모두 돌린 뒤에 둔다.

# 이 단계는 여러 트랜잭션에 걸쳐 돈다. 도중에 06:00 KST(영업일·월 경계)를 넘기면 세션 A 와 B 가
# 서로 다른 영업일을 보게 되므로, 경계가 임박했으면 지난 뒤에 시작한다(하루 중 90초 구간에서만 대기).
SECS_TO_BOUNDARY="$(psql "${PSQL_ARGS[@]}" -tA -c "SELECT CEIL(EXTRACT(EPOCH FROM ((((public.kst_business_date(now()) + 1)::timestamp + interval '6 hours') AT TIME ZONE 'Asia/Seoul') - now())))::integer;")"
if (( SECS_TO_BOUNDARY < 90 )); then
  echo "    (waiting ${SECS_TO_BOUNDARY}s for the 06:00 KST business-date boundary to pass)"
  sleep "$((SECS_TO_BOUNDARY + 1))"
fi

# 시나리오마다 매장을 따로 쓴다: 매장 N 의 사장 계정은 cccc...33N1, 크루 계정은 cccc...33N2.
#   1·2: 오픈 전 상태            3·4: 오늘 영업 중            5·6: 지난달 10일 마감 완료 + 6시간 근태 1건
psql "${PSQL_ARGS[@]}" <<'SQL'
DO $$
DECLARE
  i integer;
  v_store uuid;
  v_owner_auth uuid;
  v_crew_auth uuid;
  v_owner uuid;
  v_crew uuid;
  v_op uuid;
  v_today date := public.kst_business_date(now());
  v_started date := public.kst_business_date(now()) - 400;
  v_p date := (date_trunc('month', public.kst_business_date(now())) - interval '1 month')::date + 9;
BEGIN
  FOR i IN 1..6 LOOP
    v_store := format('dddddddd-dddd-dddd-dddd-dddddddd33%s0', i)::uuid;
    v_owner_auth := format('cccccccc-cccc-cccc-cccc-cccccccc33%s1', i)::uuid;
    v_crew_auth := format('cccccccc-cccc-cccc-cccc-cccccccc33%s2', i)::uuid;
    v_owner := format('eeeeeeee-eeee-eeee-eeee-eeeeeeee33%s1', i)::uuid;
    v_crew := format('eeeeeeee-eeee-eeee-eeee-eeeeeeee33%s2', i)::uuid;

    INSERT INTO auth.users (id, email) VALUES
      (v_owner_auth, format('pair-owner%s@test.local', i)),
      (v_crew_auth, format('pair-crew%s@test.local', i));

    INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
    VALUES (v_store, format('동시성쌍테스트 %s점', i), 37.5085, 127.1095, 40);

    INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
      (v_owner, v_store, v_owner_auth, format('쌍사장%s', i), 'OWNER', true),
      (v_crew, v_store, v_crew_auth, format('쌍크루%s', i), 'CREW', true);

    INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on)
    VALUES (v_crew, v_store, v_started);

    INSERT INTO public.employee_pay_terms
      (profile_id, store_id, effective_from, pay_type, hourly_wage, rounding_unit, default_break_minutes)
    VALUES (v_crew, v_store, v_started, 'HOURLY', 10000, 10, 0);

    IF i IN (3, 4) THEN
      INSERT INTO public.daily_operations
        (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at)
      VALUES (v_store, v_today, 'OPENED', v_owner, now(), now());
    ELSIF i IN (5, 6) THEN
      INSERT INTO public.daily_operations
        (store_id, business_date, status, opened_by, opened_at, prev_handover_confirmed_at,
         attendance_confirmed_at, no_handover_issue, closed_by, closed_at)
      VALUES (
        v_store, v_p, 'CLOSED', v_owner,
        (v_p::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
        (v_p::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
        (v_p::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul', true, v_owner,
        (v_p::timestamp + interval '25 hours') AT TIME ZONE 'Asia/Seoul'
      )
      RETURNING id INTO v_op;

      INSERT INTO public.attendance_logs
        (store_id, business_date, operation_id, profile_id, clock_in_at, clock_out_at, break_minutes)
      VALUES (
        v_store, v_p, v_op, v_crew,
        (v_p::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
        (v_p::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul', 0
      );
    END IF;
  END LOOP;
END;
$$;
SQL

PAIR_PREV_YM="$(psql "${PSQL_ARGS[@]}" -tA -c "SELECT to_char(date_trunc('month', public.kst_business_date(now())) - interval '1 month', 'YYYY-MM');")"
PAIR_P_DATE="$(psql "${PSQL_ARGS[@]}" -tA -c "SELECT ((date_trunc('month', public.kst_business_date(now())) - interval '1 month')::date + 9)::text;")"

pair_store() { echo "dddddddd-dddd-dddd-dddd-dddddddd33${1}0"; }
pair_owner() { echo "cccccccc-cccc-cccc-cccc-cccccccc33${1}1"; }
pair_crew() { echo "cccccccc-cccc-cccc-cccc-cccccccc33${1}2"; }
pair_crew_profile() { echo "eeeeeeee-eeee-eeee-eeee-eeeeeeee33${1}2"; }

SQL_CLOCK_IN() { echo "SELECT public.record_attendance('$(pair_crew "$1")', 'CLOCK_IN', 37.5085, 127.1095, 5.0);"; }
SQL_OPEN() { echo "SELECT public.open_store('$(pair_owner "$1")', true, '[]'::jsonb);"; }
SQL_CLOSE() { echo "SELECT public.close_store('$(pair_owner "$1")', (SELECT id FROM public.daily_operations WHERE store_id = '$(pair_store "$1")' AND status = 'OPENED'), true, '{}'::jsonb, '[]'::jsonb, NULL, true);"; }
SQL_CONFIRM() { echo "SELECT public.confirm_payroll('$(pair_owner "$1")', '${PAIR_PREV_YM}'::char(7), '{}'::jsonb);"; }
# 지난달 10일 17:00~23:00 근태의 퇴근을 22:00 으로 당기는 보정(360분 -> 300분)
SQL_ADJUST() { echo "SELECT public.adjust_attendance('$(pair_owner "$1")', '$(pair_crew_profile "$1")', DATE '${PAIR_P_DATE}', TIMESTAMPTZ '${PAIR_P_DATE} 17:00:00+09', TIMESTAMPTZ '${PAIR_P_DATE} 22:00:00+09', 0, '동시성 테스트 보정');"; }

# 불변식 (오픈 ↔ 출근): 어느 쪽이 먼저 끝나도 그 영업일의 출근 기록은 영업일 행에 연결된다.
SQL_INV_OPEN_LINK() {
  echo "SELECT CASE WHEN
      (SELECT COUNT(*) FROM public.daily_operations WHERE store_id = '$(pair_store "$1")' AND status = 'OPENED') = 1
      AND (SELECT COUNT(*) FROM public.attendance_logs WHERE store_id = '$(pair_store "$1")') = 1
      AND (SELECT COUNT(*) FROM public.attendance_logs AS a
           JOIN public.daily_operations AS op ON op.id = a.operation_id AND op.business_date = a.business_date
           WHERE a.store_id = '$(pair_store "$1")' AND a.clock_in_at IS NOT NULL) = 1
    THEN 'ok' ELSE 'broken' END;"
}
# 불변식 (마감 ↔ 출근): 마감된 영업일에 퇴근하지 않은 근태가 남지 않는다.
SQL_INV_NO_UNCLOSED_IN_CLOSED() {
  echo "SELECT COUNT(*) FROM public.attendance_logs AS a
    JOIN public.daily_operations AS op ON op.store_id = a.store_id AND op.business_date = a.business_date
    WHERE a.store_id = '$(pair_store "$1")' AND op.status = 'CLOSED'
      AND COALESCE(a.no_open_resolution, '') <> 'VOID'
      AND (a.clock_in_at IS NULL OR a.clock_out_at IS NULL);"
}
# 불변식 (보정 ↔ 확정): 확정 명세의 근무 분·기본급이 지금 저장된 근태와 일치한다
# (= 확정된 뒤에는 근태가 바뀌지 않았고, 확정 전에 끝난 보정은 명세에 반영됐다).
SQL_INV_SNAPSHOT_MATCHES() {
  echo "SELECT CASE WHEN
      (SELECT COUNT(*) FROM public.payroll_runs WHERE store_id = '$(pair_store "$1")' AND year_month = '${PAIR_PREV_YM}') = 1
      AND (SELECT COUNT(*) FROM public.payroll_snapshots WHERE store_id = '$(pair_store "$1")') = 1
      AND (SELECT ps.total_work_minutes = FLOOR(EXTRACT(EPOCH FROM (a.clock_out_at - a.clock_in_at)) / 60)
                  AND ps.base_pay = FLOOR(EXTRACT(EPOCH FROM (a.clock_out_at - a.clock_in_at)) * 10000 / 3600 / 10) * 10
                  AND ps.adjusted_count = CASE WHEN a.status = 'ADJUSTED' THEN 1 ELSE 0 END
           FROM public.payroll_snapshots AS ps
           JOIN public.attendance_logs AS a ON a.store_id = ps.store_id AND a.profile_id = ps.profile_id
           WHERE ps.store_id = '$(pair_store "$1")')
    THEN 'ok' ELSE 'broken' END;"
}

expect_output() {  # <label> <output> <expected substring>
  if [[ "$2" != *"$3"* ]]; then
    echo "Concurrency test FAILED (${1}): expected output containing '${3}', got: ${2}" >&2
    exit 1
  fi
}

wait_session_a() {  # <label> <pid>
  if ! wait "$2"; then
    echo "Concurrency test FAILED (${1}): session A failed" >&2
    exit 1
  fi
}

# --- 쌍 1: 오픈 ↔ 출근 --------------------------------------------------------
echo "    - open_store first, clock-in second"
start_session_a 3311 "$(SQL_OPEN 1)"
PID_A=$!
wait_for_marker 3311
OUT_B="$(run_session_b "$(SQL_CLOCK_IN 1)")"
wait_session_a "open->clock-in" "${PID_A}"
expect_output "open->clock-in" "${OUT_B}" '"action": "CLOCK_IN"'
assert_sql "open->clock-in: attendance linked to the operation" "$(SQL_INV_OPEN_LINK 1)" "ok"

echo "    - clock-in first, open_store second"
start_session_a 3312 "$(SQL_CLOCK_IN 2)"
PID_A=$!
wait_for_marker 3312
OUT_B="$(run_session_b "$(SQL_OPEN 2)")"
wait_session_a "clock-in->open" "${PID_A}"
expect_output "clock-in->open" "${OUT_B}" '"linked_attendance_count": 1'
assert_sql "clock-in->open: pre-open attendance linked to the operation" "$(SQL_INV_OPEN_LINK 2)" "ok"

# --- 쌍 2: 마감 ↔ 출근 --------------------------------------------------------
echo "    - close_store first, clock-in second"
start_session_a 3313 "$(SQL_CLOSE 3)"
PID_A=$!
wait_for_marker 3313
OUT_B="$(run_session_b "$(SQL_CLOCK_IN 3)")"
wait_session_a "close->clock-in" "${PID_A}"
expect_output "close->clock-in" "${OUT_B}" 'OPERATION_CLOSED'
assert_sql "close->clock-in: operation closed" "SELECT status FROM public.daily_operations WHERE store_id = '$(pair_store 3)';" "CLOSED"
assert_sql "close->clock-in: no attendance row was created" "SELECT COUNT(*) FROM public.attendance_logs WHERE store_id = '$(pair_store 3)';" "0"
assert_sql "close->clock-in: no unclosed attendance on a closed business date" "$(SQL_INV_NO_UNCLOSED_IN_CLOSED 3)" "0"

echo "    - clock-in first, close_store second"
start_session_a 3314 "$(SQL_CLOCK_IN 4)"
PID_A=$!
wait_for_marker 3314
OUT_B="$(run_session_b "$(SQL_CLOSE 4)")"
wait_session_a "clock-in->close" "${PID_A}"
expect_output "clock-in->close" "${OUT_B}" 'UNCLOSED_ATTENDANCE_EXISTS'
assert_sql "clock-in->close: operation stays open" "SELECT status FROM public.daily_operations WHERE store_id = '$(pair_store 4)';" "OPENED"
assert_sql "clock-in->close: the clock-in is kept and linked" "SELECT COUNT(*) FROM public.attendance_logs AS a JOIN public.daily_operations AS op ON op.id = a.operation_id WHERE a.store_id = '$(pair_store 4)' AND a.clock_out_at IS NULL;" "1"
assert_sql "clock-in->close: no unclosed attendance on a closed business date" "$(SQL_INV_NO_UNCLOSED_IN_CLOSED 4)" "0"

# --- 쌍 3: 보정 ↔ 급여 확정 ----------------------------------------------------
echo "    - confirm_payroll first, adjust_attendance second"
start_session_a 3315 "$(SQL_CONFIRM 5)"
PID_A=$!
wait_for_marker 3315
OUT_B="$(run_session_b "$(SQL_ADJUST 5)")"
wait_session_a "confirm->adjust" "${PID_A}"
expect_output "confirm->adjust" "${OUT_B}" "PAYROLL_LOCKED:${PAIR_PREV_YM}"
assert_sql "confirm->adjust: attendance of the confirmed month is unchanged" "SELECT status || '|' || (EXTRACT(EPOCH FROM (clock_out_at - clock_in_at)) / 60)::integer || '|' || (adjusted_by IS NULL) FROM public.attendance_logs WHERE store_id = '$(pair_store 5)';" "NORMAL|360|true"
assert_sql "confirm->adjust: snapshot keeps the original 360 minutes" "SELECT total_work_minutes || '|' || base_pay || '|' || adjusted_count FROM public.payroll_snapshots WHERE store_id = '$(pair_store 5)';" "360|60000|0"
assert_sql "confirm->adjust: snapshot matches stored attendance" "$(SQL_INV_SNAPSHOT_MATCHES 5)" "ok"

echo "    - adjust_attendance first, confirm_payroll second"
start_session_a 3316 "$(SQL_ADJUST 6)"
PID_A=$!
wait_for_marker 3316
OUT_B="$(run_session_b "$(SQL_CONFIRM 6)")"
wait_session_a "adjust->confirm" "${PID_A}"
expect_output "adjust->confirm" "${OUT_B}" '"ok": true'
assert_sql "adjust->confirm: the adjustment is stored" "SELECT status || '|' || (EXTRACT(EPOCH FROM (clock_out_at - clock_in_at)) / 60)::integer FROM public.attendance_logs WHERE store_id = '$(pair_store 6)';" "ADJUSTED|300"
assert_sql "adjust->confirm: snapshot reflects the adjusted 300 minutes" "SELECT total_work_minutes || '|' || base_pay || '|' || adjusted_count FROM public.payroll_snapshots WHERE store_id = '$(pair_store 6)';" "300|50000|1"
assert_sql "adjust->confirm: snapshot matches stored attendance" "$(SQL_INV_SNAPSHOT_MATCHES 6)" "ok"

echo "==> 5. Verifying authenticated session cannot directly write core tables or call server-only RPCs..."
psql "${PSQL_ARGS[@]}" <<'SQL'
DO $$
DECLARE
  v_err text;
BEGIN
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claim.sub = 'cccccccc-cccc-cccc-cccc-ccccccccccc1';

  BEGIN
    INSERT INTO public.attendance_logs (store_id, business_date, profile_id, status)
    VALUES ('dddddddd-dddd-dddd-dddd-ddddddddddd1', CURRENT_DATE, 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'NORMAL');
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501', format('Expected 42501 on direct attendance insert, got %s', COALESCE(v_err, 'NONE'));

  v_err := NULL;
  BEGIN
    PERFORM public.record_attendance('cccccccc-cccc-cccc-cccc-ccccccccccc1', 'CLOCK_IN', 37.5085, 127.1095, 5.0);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  ASSERT v_err = '42501', format('Expected 42501 on server-only RPC execution, got %s', COALESCE(v_err, 'NONE'));

  RESET ROLE;
END;
$$;
SQL

echo "✅ ALL POSTGRESQL 17 MIGRATION, REGRESSION, AND CONCURRENCY TESTS PASSED!"
