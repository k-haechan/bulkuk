#!/usr/bin/env bash
set -euo pipefail

# Runs all Supabase migrations + SQL regression tests + 2-session concurrency lock test
# against a target PostgreSQL 17 database (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE or DATABASE_URL).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS_DIR="$(cd "${SCRIPT_DIR}/../migrations" && pwd)"

PSQL_ARGS=(-v ON_ERROR_STOP=1 -q)
if [[ -n "${DATABASE_URL:-}" ]]; then
  PSQL_ARGS+=("${DATABASE_URL}")
fi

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
