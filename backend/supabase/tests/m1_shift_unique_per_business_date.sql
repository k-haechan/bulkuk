-- ============================================================================
-- Bulkuk (벌컥) M1 같은 직원·같은 영업일 근무 일정 유니크 인덱스 테스트 (PostgreSQL 17)
-- GitHub Issue #47 · ADR-0024
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. 중복이 없는 DB      RPC 밖의 직접 INSERT · UPDATE 도 DB 가 거부한다(23505). RPC 는 이전처럼
--                          SHIFT_ALREADY_EXISTS 로 먼저 거부한다. 다른 영업일·다른 직원은 등록된다.
--   B. 중복이 있는 DB      빈 DB 로는 "중복이 있으면 아무것도 바꾸지 않고 중단한다"를 확인할 수
--                          없다. 그래서 인덱스를 떼고 중복 행을 넣은 뒤 마이그레이션 파일
--                          (20261217000400)을 그대로 다시 실행한다.
--                          - SHIFT_DUPLICATES_EXIST 로 중단하고 오류에는 묶음 수만 있다.
--                          - 인덱스는 생기지 않고, 모든 행의 모든 열이 그대로다.
--   C. 중복을 정리한 뒤    같은 파일을 다시 실행하면 인덱스가 생기고, 한 번 더 실행해도 그대로다.
--
-- B 에서 psql 이 ERROR 한 줄(SHIFT_DUPLICATES_EXIST)을 출력한다. 의도한 오류다.
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

CREATE TEMP TABLE shift_snapshot (id uuid PRIMARY KEY, body jsonb NOT NULL) ON COMMIT DROP;

-- --------------------------------------------------------------------------
-- 고정 데이터 + A. 중복이 없는 DB
-- --------------------------------------------------------------------------
DO $$
DECLARE
  v_store uuid := 'dddddddd-dddd-dddd-dddd-dddddddd4711';
  v_owner_auth uuid := 'cccccccc-cccc-cccc-cccc-cccccccc4711';
  v_owner uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4711';
  v_c1 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4712';
  v_c2 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4713';
  v_c3 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4714';
  v_d date := public.kst_business_date(now()) + 2;
  v_start timestamptz;
  v_end timestamptz;
  v_err text;
  v_state text;
  v_n integer;
BEGIN
  v_start := (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul';
  v_end := (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul';

  INSERT INTO auth.users (id, email) VALUES (v_owner_auth, 'uq-owner@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store, '일정유일테스트점', 37.5085, 127.1095, 40);
  INSERT INTO public.profiles (id, store_id, auth_user_id, name, role, is_active) VALUES
    (v_owner, v_store, v_owner_auth, '유일사장', 'OWNER', true),
    (v_c1, v_store, NULL, '유일크루1', 'CREW', true),
    (v_c2, v_store, NULL, '유일크루2', 'CREW', true),
    (v_c3, v_store, NULL, '유일크루3', 'CREW', true);

  -- A1. 모든 행에 걸린 유니크 인덱스다(조건이 붙은 부분 인덱스가 아니다).
  SELECT count(*) INTO v_n
  FROM pg_index AS i
  JOIN pg_class AS c ON c.oid = i.indexrelid
  WHERE i.indrelid = 'public.shifts'::regclass
    AND c.relname = 'uq_shifts_store_date_profile'
    AND i.indisunique
    AND i.indisvalid
    AND i.indpred IS NULL
    AND pg_get_indexdef(i.indexrelid) LIKE '%(store_id, business_date, profile_id)';
  ASSERT v_n = 1, 'A1 failed: full unique index uq_shifts_store_date_profile is missing';

  PERFORM public.create_shift(v_owner_auth, v_c1, v_d, v_start, v_end, false);

  -- A2. RPC 는 이전처럼 SHIFT_ALREADY_EXISTS 로 거부한다(인덱스 오류가 먼저 나오지 않는다).
  v_err := NULL;
  BEGIN
    PERFORM public.create_shift(v_owner_auth, v_c1, v_d, v_start + interval '1 hour', v_end, false);
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  ASSERT v_err = 'SHIFT_ALREADY_EXISTS',
    format('A2 failed: expected SHIFT_ALREADY_EXISTS from create_shift, got %s', COALESCE(v_err, 'NONE'));

  -- A3. RPC 를 거치지 않는 직접 INSERT 도 DB 가 거부한다. 미근무 처리된 행이어도 같다.
  v_state := NULL;
  BEGIN
    INSERT INTO public.shifts
      (store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at, is_absent, absent_note)
    VALUES (v_store, v_c1, v_d, v_start, v_end, true, '미근무');
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE;
  END;
  ASSERT v_state = '23505',
    format('A3 failed: expected 23505 on a direct duplicate insert, got %s', COALESCE(v_state, 'NONE'));

  -- A4. 다른 영업일·다른 직원은 그대로 등록된다.
  INSERT INTO public.shifts (store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at)
  VALUES (v_store, v_c1, v_d + 1, v_start + interval '1 day', v_end + interval '1 day'),
         (v_store, v_c2, v_d, v_start, v_end);

  -- A5. 직접 UPDATE 로 담당자를 겹치게 바꾸는 것도 거부한다.
  v_state := NULL;
  BEGIN
    UPDATE public.shifts SET profile_id = v_c1
    WHERE store_id = v_store AND profile_id = v_c2 AND business_date = v_d;
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE;
  END;
  ASSERT v_state = '23505',
    format('A5 failed: expected 23505 on a direct reassignment onto an existing shift, got %s', COALESCE(v_state, 'NONE'));

  RAISE NOTICE 'A. shift uniqueness on a clean database passed';

  -- ------------------------------------------------------------------------
  -- B 준비: 인덱스가 없던 때로 되돌려 중복 행을 넣는다.
  --   크루1 v_d: 3건(위에서 만든 1건 + 2건), 크루2 v_d: 2건, 크루3 v_d: 1건 → 중복 묶음 2개
  -- ------------------------------------------------------------------------
  DROP INDEX public.uq_shifts_store_date_profile;

  INSERT INTO public.shifts
    (id, store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at, is_open_shift,
     is_absent, absent_note)
  VALUES
    ('ffffffff-ffff-ffff-ffff-ffffffff4701', v_store, v_c1, v_d, v_start + interval '1 hour', v_end, true,
      false, NULL),
    ('ffffffff-ffff-ffff-ffff-ffffffff4702', v_store, v_c1, v_d, v_start + interval '2 hours', v_end, false,
      true, '중복으로 들어간 일정'),
    ('ffffffff-ffff-ffff-ffff-ffffffff4703', v_store, v_c2, v_d, v_start + interval '1 hour', v_end, false,
      false, NULL),
    ('ffffffff-ffff-ffff-ffff-ffffffff4704', v_store, v_c3, v_d, v_start, v_end, false,
      false, NULL);

  INSERT INTO shift_snapshot (id, body)
  SELECT s.id, to_jsonb(s) FROM public.shifts AS s WHERE s.store_id = v_store;
END;
$$;

-- 중복이 있는 상태에서 마이그레이션 파일을 그대로 실행한다. 실패해야 한다.
-- ON_ERROR_ROLLBACK 은 실패한 문장만 되돌려 이 테스트의 트랜잭션을 살려 둔다.
\echo '    (expected below: ERROR SHIFT_DUPLICATES_EXIST from the migration re-run)'
\set ON_ERROR_STOP off
\set ON_ERROR_ROLLBACK on
\ir ../migrations/20261217000400_m1_shift_unique_per_business_date.sql
\set ON_ERROR_ROLLBACK off
\set ON_ERROR_STOP on
SELECT set_config('test.migration_error', :'LAST_ERROR_MESSAGE', true) \g /dev/null
SELECT set_config('test.migration_sqlstate', :'LAST_ERROR_SQLSTATE', true) \g /dev/null

-- --------------------------------------------------------------------------
-- B. 중복이 있는 DB: 중단하고 아무것도 바꾸지 않는다
-- --------------------------------------------------------------------------
DO $$
DECLARE
  v_store uuid := 'dddddddd-dddd-dddd-dddd-dddddddd4711';
  v_msg text := current_setting('test.migration_error', true);
  v_state text := current_setting('test.migration_sqlstate', true);
  v_n integer;
  v_list text;
BEGIN
  -- B1. 직접 센 묶음 수(2)로 중단했다. PostgreSQL 의 중복 키 오류(23505)가 아니다.
  ASSERT v_state = 'P0001' AND v_msg LIKE 'SHIFT\_DUPLICATES\_EXIST: 2 duplicate %',
    format('B1 failed: the migration must stop with SHIFT_DUPLICATES_EXIST for 2 groups, got [%s] %s',
      COALESCE(v_state, 'NONE'), COALESCE(v_msg, 'NONE'));

  -- B2. 오류 문구에는 묶음 수만 있다(행의 ID·직원·매장 식별자가 없다).
  ASSERT v_msg !~ '[0-9a-f]{8}-[0-9a-f]{4}-', format('B2 failed: the error must not carry row identifiers: %s', v_msg);

  -- B3. 인덱스는 생기지 않았다.
  SELECT count(*) INTO v_n
  FROM pg_indexes
  WHERE schemaname = 'public' AND tablename = 'shifts' AND indexname = 'uq_shifts_store_date_profile';
  ASSERT v_n = 0, 'B3 failed: the unique index must not exist after an aborted migration';

  -- B4. 지워지거나 바뀐 행이 없다(updated_at 포함 모든 열).
  SELECT count(*) INTO v_n FROM public.shifts WHERE store_id = v_store;
  ASSERT v_n = 7, format('B4a failed: expected all 7 shifts to remain, got %s', v_n);

  SELECT string_agg(COALESCE(s.id, snap.id)::text, ', ') INTO v_list
  FROM (SELECT * FROM public.shifts WHERE store_id = v_store) AS s
  FULL JOIN shift_snapshot AS snap ON snap.id = s.id
  WHERE to_jsonb(s) IS DISTINCT FROM snap.body;
  ASSERT v_list IS NULL, format('B4b failed: the aborted migration changed shift row(s): %s', v_list);

  RAISE NOTICE 'B. aborted migration on a database with duplicates changed nothing';

  -- C 준비: 사람이 중복을 정리한다(여기서는 나중에 넣은 3건을 지운다).
  DELETE FROM public.shifts
  WHERE id IN (
    'ffffffff-ffff-ffff-ffff-ffffffff4701',
    'ffffffff-ffff-ffff-ffff-ffffffff4702',
    'ffffffff-ffff-ffff-ffff-ffffffff4703'
  );
END;
$$;

-- 정리한 뒤에는 같은 파일이 성공한다. 한 번 더 실행해도 된다.
\ir ../migrations/20261217000400_m1_shift_unique_per_business_date.sql
\ir ../migrations/20261217000400_m1_shift_unique_per_business_date.sql

-- --------------------------------------------------------------------------
-- C. 중복을 정리한 뒤
-- --------------------------------------------------------------------------
DO $$
DECLARE
  v_store uuid := 'dddddddd-dddd-dddd-dddd-dddddddd4711';
  v_c3 uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeee4714';
  v_d date := public.kst_business_date(now()) + 2;
  v_state text;
  v_n integer;
BEGIN
  SELECT count(*) INTO v_n
  FROM pg_index AS i
  JOIN pg_class AS c ON c.oid = i.indexrelid
  WHERE i.indrelid = 'public.shifts'::regclass
    AND c.relname = 'uq_shifts_store_date_profile'
    AND i.indisunique
    AND i.indisvalid
    AND i.indpred IS NULL;
  ASSERT v_n = 1, 'C1 failed: the unique index must be created once the duplicates are resolved';

  SELECT count(*) INTO v_n FROM public.shifts WHERE store_id = v_store;
  ASSERT v_n = 4, format('C2 failed: the successful migration must not delete rows, got %s', v_n);

  v_state := NULL;
  BEGIN
    INSERT INTO public.shifts (store_id, profile_id, business_date, scheduled_start_at, scheduled_end_at)
    VALUES (
      v_store, v_c3, v_d,
      (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul',
      (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul'
    );
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE;
  END;
  ASSERT v_state = '23505',
    format('C3 failed: expected 23505 on a duplicate insert after the index was created, got %s', COALESCE(v_state, 'NONE'));

  RAISE NOTICE 'C. migration succeeds after the duplicates are resolved';
  RAISE NOTICE 'ALL M1 SHIFT UNIQUENESS TESTS PASSED!';
END;
$$;

ROLLBACK;
