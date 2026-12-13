#!/usr/bin/env bash
set -euo pipefail

# M1.5 봇 조회 로컬 통합 검증 (GitHub Issue #17).
#
#   POST /api/bot-query (Next.js Route Handler)
#     -> supabase-js -> PostgREST -> PostgreSQL 17
#
# Docker 로 일회용 PostgreSQL 17 과 PostgREST 를 띄우고, 끝나면 모두 지운다.
# dev · prod Supabase, 디스코드, 실제 토큰은 쓰지 않는다. 비밀번호와 JWT 서명 키는
# 실행할 때마다 새로 만든 임시 값이다.
#
# 스키마 기본 권한은 Supabase 와 같게(anon · authenticated · service_role 에 ALL) 먼저
# 걸어 둔다. 그 상태에서도 v_bot_* View 와 읽기 함수가 잠겨 있는지 함께 확인한다.
#
# 사용:  bash backend/supabase/tests/run_bot_query_integration.sh
# 필요:  docker, node (frontend 의존성 설치 완료)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"

PG_IMAGE="${BOT_QUERY_IT_PG_IMAGE:-postgres:17}"
REST_IMAGE="${BOT_QUERY_IT_REST_IMAGE:-postgrest/postgrest:v13.0.4}"

SUFFIX="$$-${RANDOM}"
NETWORK="bulkuk-botq-${SUFFIX}"
PG_CONTAINER="bulkuk-botq-pg-${SUFFIX}"
REST_CONTAINER="bulkuk-botq-rest-${SUFFIX}"

random_hex() {
  od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'
}

PG_PASSWORD="$(random_hex 16)"
AUTHENTICATOR_PASSWORD="$(random_hex 16)"
JWT_SECRET="$(random_hex 32)"

cleanup() {
  docker rm -f "${REST_CONTAINER}" "${PG_CONTAINER}" >/dev/null 2>&1 || true
  docker network rm "${NETWORK}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

run_psql() {
  docker exec -e PGUSER=postgres -e PGDATABASE=postgres "${PG_CONTAINER}" \
    psql -v ON_ERROR_STOP=1 -q "$@"
}

echo "==> 1. Starting throwaway PostgreSQL 17 (${PG_CONTAINER})..."
docker network create "${NETWORK}" >/dev/null
docker run -d --name "${PG_CONTAINER}" --network "${NETWORK}" \
  -e POSTGRES_PASSWORD="${PG_PASSWORD}" \
  -v "${REPO_ROOT}/backend/supabase:/supabase:ro" \
  "${PG_IMAGE}" >/dev/null

# 이미지의 초기화 과정은 임시 서버를 띄웠다가 다시 시작한다. TCP 로 받을 때까지 기다린다.
tries=0
until docker exec "${PG_CONTAINER}" pg_isready -q -h 127.0.0.1 -U postgres; do
  tries=$((tries + 1))
  if (( tries > 120 )); then
    echo "PostgreSQL did not become ready." >&2
    exit 1
  fi
  sleep 0.5
done

echo "==> 2. Bootstrapping roles, Supabase-like default privileges and migrations..."
run_psql -f /supabase/tests/ci_bootstrap.sql
run_psql -c "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;" \
  -c "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;" \
  -c "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;"
for f in "${REPO_ROOT}"/backend/supabase/migrations/*.sql; do
  if ! out="$(run_psql -f "/supabase/migrations/$(basename "${f}")" 2>&1)"; then
    echo "Migration failed: $(basename "${f}")" >&2
    echo "${out}" >&2
    exit 1
  fi
done

echo "==> 3. Re-running the read model suite under the Supabase-like default privileges..."
run_psql -f /supabase/tests/m15_bot_query.sql

echo "==> 4. Loading the integration fixture (2 stores)..."
run_psql -f /supabase/tests/m15_bot_query_integration_fixture.sql
run_psql -c "CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD '${AUTHENTICATOR_PASSWORD}';" \
  -c "GRANT anon, authenticated, service_role TO authenticator;"

echo "==> 5. Starting PostgREST (${REST_CONTAINER})..."
docker run -d --name "${REST_CONTAINER}" --network "${NETWORK}" \
  -p 127.0.0.1::3000 \
  -e PGRST_DB_URI="postgres://authenticator:${AUTHENTICATOR_PASSWORD}@${PG_CONTAINER}:5432/postgres" \
  -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="${JWT_SECRET}" \
  "${REST_IMAGE}" >/dev/null

REST_PORT="$(docker port "${REST_CONTAINER}" 3000/tcp | head -n 1 | sed 's/.*://')"
REST_URL="http://127.0.0.1:${REST_PORT}"

tries=0
until curl -fsS -o /dev/null "${REST_URL}/" 2>/dev/null; do
  tries=$((tries + 1))
  if (( tries > 120 )); then
    echo "PostgREST did not become ready." >&2
    docker logs "${REST_CONTAINER}" >&2 || true
    exit 1
  fi
  sleep 0.5
done

echo "==> 6. Running route -> supabase-js -> PostgREST -> PostgreSQL 17 integration tests..."
(
  cd "${REPO_ROOT}/frontend"
  BOT_QUERY_IT_REST_URL="${REST_URL}" \
  BOT_QUERY_IT_JWT_SECRET="${JWT_SECRET}" \
  BOT_QUERY_IT_PG_CONTAINER="${PG_CONTAINER}" \
    npx vitest run src/app/api/bot-query/route.integration.test.ts
)

echo "✅ M1.5 BOT QUERY LOCAL INTEGRATION PASSED!"
