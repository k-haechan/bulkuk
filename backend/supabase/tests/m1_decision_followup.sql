-- ============================================================================
-- Bulkuk (벌컥) M1 결정 후속 회귀 테스트 (PostgreSQL 17, GitHub Issue #64)
-- 대상 마이그레이션: 20261215000100_m1_session_update_column_guards.sql (A, B)
--                    20261215000200_m1_shift_retired_assignee_edit.sql (C)
-- 빈 DB 에 전체 마이그레이션을 적용한 뒤 실행한다. 전체를 ROLLBACK 으로 감싼다.
--
--   A. supply_requests    로그인 세션의 직접 UPDATE 는 허용 밖 열을 바꿀 수 없고, 구매자·구매 시각은
--                         DB 가 채운다. 앱의 구매 완료·되돌리기·내용 수정은 그대로 된다.
--   B. support_inquiries  사장 세션은 상태·답변 메모만 바꾸고, 해결 시각은 DB 가 채운다.
--   두 테이블 모두 service_role 경로는 검사하지 않는다.
--   C. update_shift       퇴사자의 일정은 담당자를 그대로 두면 시간을 고칠 수 있고,
--                         퇴사자에게 새로 배정하는 것은 계속 거부한다.
--
-- Supabase 는 public 테이블에 anon · authenticated · service_role 기본 권한(ALL)을 주고, 마이그레이션은
-- 두 테이블에서 anon 권한만 회수한다. CI 의 빈 PostgreSQL 에는 그 기본 권한이 없으므로 같은 권한을
-- 여기서 준다(ROLLBACK 으로 되돌아간다).
--
-- 사례마다 쓰기 한 번과 읽기 한 번을 실행하고 결과를 기대값과 비교한다. 쓰기는 매번 되돌리므로
-- 모든 사례가 같은 고정 데이터에서 시작하고, 실패한 사례를 마지막에 한꺼번에 보여 준다.
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

GRANT ALL ON public.supply_requests, public.support_inquiries TO authenticated, service_role;

-- 쓰기(p_write)를 실행하고 반영된 행 수와 읽기(p_read) 결과를 'rows=N 읽은값'으로 돌려준다.
-- 쓰기가 거부되면 오류 메시지를 돌려준다. 어느 쪽이든 쓰기는 되돌린다.
CREATE FUNCTION public._test_probe_write(p_write text, p_read text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_rows integer;
  v_read text;
BEGIN
  EXECUTE p_write;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  EXECUTE p_read INTO v_read;
  RAISE EXCEPTION 'rows=% %', v_rows, COALESCE(v_read, '');
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END;
$$;

DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa64';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6401';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6402';
  v_crew_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6403';
  v_owner_id uuid;
  v_mgr_id uuid;
  v_crew_id uuid;
  v_needed_id uuid;
  v_done_id uuid;
  v_done_at timestamptz := now() - interval '2 days';
  v_open_id uuid;
  v_resolved_id uuid;
  v_resolved_at timestamptz := now() - interval '1 day';
  v_read_needed text;
  v_read_done text;
  v_read_open text;
  v_read_resolved text;
  v_case record;
  v_got text;
  v_failures text[] := ARRAY[]::text[];
  v_total integer := 0;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i64-owner@test.local'),
    (v_mgr_auth, 'i64-mgr@test.local'),
    (v_crew_auth, 'i64-crew@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 열제한테스트점', 37.5085, 127.1095, 40);
  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '열제한사장', 'OWNER', true) RETURNING id INTO v_owner_id;
  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_mgr_auth, '열제한매니저', 'MANAGER', true) RETURNING id INTO v_mgr_id;
  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_crew_auth, '열제한크루', 'CREW', true) RETURNING id INTO v_crew_id;

  -- 크루가 등록한 미완료 건, 크루가 등록하고 사장이 이틀 전에 구매 완료한 건
  INSERT INTO public.supply_requests (store_id, item_name, quantity_note, urgency, status, requested_by)
  VALUES (v_store_id, '키친타월', '2박스', 'NORMAL', 'NEEDED', v_crew_id)
  RETURNING id INTO v_needed_id;
  INSERT INTO public.supply_requests (
    store_id, item_name, quantity_note, urgency, status, requested_by, purchased_by, purchased_at
  )
  VALUES (v_store_id, '레몬', '1망', 'URGENT', 'PURCHASED', v_crew_id, v_owner_id, v_done_at)
  RETURNING id INTO v_done_id;

  -- 크루가 접수한 열린 문의, 하루 전에 해결된 문의
  INSERT INTO public.support_inquiries (
    store_id, reporter_id, category, title, description, screenshot_path, device_context
  )
  VALUES (
    v_store_id, v_crew_id, 'BUG', '출근 체크 버튼이 안 눌려요', '매장 안에서 눌러도 반응이 없어요.',
    v_store_id || '/' || v_crew_id || '/0000000000000000.jpg', '{"routePath": "/"}'::jsonb
  )
  RETURNING id INTO v_open_id;
  INSERT INTO public.support_inquiries (
    store_id, reporter_id, category, title, description, status, resolution_note, resolved_at
  )
  VALUES (
    v_store_id, v_crew_id, 'HOWTO', '마감 순서가 궁금해요', '정산 전에 무엇을 먼저 하나요?',
    'RESOLVED', '안내 완료', v_resolved_at
  )
  RETURNING id INTO v_resolved_id;

  -- 사례마다 대상 행 전체(등록자 · 등록 시각이 그대로인지 · 내용 · 상태 · 구매자 · 구매 시각)를 읽는다.
  v_read_needed := format('SELECT format(''%%s|%%s|%%s|%%s|%%s|%%s|%%s|%%s'', requested_by, created_at = now(), '
    'item_name, quantity_note, urgency, status, purchased_by, purchased_at) '
    'FROM public.supply_requests WHERE id = %L', v_needed_id);
  v_read_done := replace(v_read_needed, v_needed_id::text, v_done_id::text);
  v_read_open := format('SELECT format(''%%s|%%s|%%s|%%s|%%s|%%s|%%s'', reporter_id, category, title, '
    'description, status, resolution_note, resolved_at) FROM public.support_inquiries WHERE id = %L', v_open_id);
  v_read_resolved := replace(v_read_open, v_open_id::text, v_resolved_id::text);

  FOR v_case IN
    SELECT * FROM (VALUES
      -- ======================================================================
      -- A. supply_requests
      -- ======================================================================
      -- A1. 허용 밖 열(등록자·등록 시각)은 어떤 역할의 세션도 바꿀 수 없다.
      ('A1a 매니저가 등록자를 자기 이름으로 바꿈', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET requested_by = %L WHERE id = %L', v_mgr_id, v_needed_id),
        v_read_needed, 'SUPPLY_REQUEST_COLUMN_READ_ONLY'),
      ('A1b 매니저가 등록 시각을 30일 전으로 바꿈', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET created_at = now() - interval ''30 days'' WHERE id = %L', v_needed_id),
        v_read_needed, 'SUPPLY_REQUEST_COLUMN_READ_ONLY'),
      ('A1c 사장이 구매 완료 건의 등록자를 바꿈', 'authenticated', v_owner_auth,
        format('UPDATE public.supply_requests SET requested_by = %L WHERE id = %L', v_owner_id, v_done_id),
        v_read_done, 'SUPPLY_REQUEST_COLUMN_READ_ONLY'),
      -- A2. 구매자·구매 시각은 보낸 값과 관계없이 DB 가 채운다.
      ('A2a 매니저가 사장 이름·사흘 전 시각으로 구매 완료', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET status = ''PURCHASED'', purchased_by = %L, '
          'purchased_at = now() - interval ''3 days'' WHERE id = %L', v_owner_id, v_needed_id),
        v_read_needed, format('rows=1 %s|t|키친타월|2박스|NORMAL|PURCHASED|%s|%s', v_crew_id, v_mgr_id, now())),
      ('A2b 매니저가 구매 완료 건의 구매자·시각만 바꿈', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET purchased_by = %L, '
          'purchased_at = now() - interval ''10 days'' WHERE id = %L', v_mgr_id, v_done_id),
        v_read_done, format('rows=1 %s|t|레몬|1망|URGENT|PURCHASED|%s|%s', v_crew_id, v_owner_id, v_done_at)),
      ('A2c 매니저가 되돌리면서 구매자·시각을 남김', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET status = ''NEEDED'', purchased_by = %L, '
          'purchased_at = now() WHERE id = %L', v_mgr_id, v_done_id),
        v_read_done, format('rows=1 %s|t|레몬|1망|URGENT|NEEDED||', v_crew_id)),
      -- A3. 앱(Server Action)이 보내는 쓰기는 그대로 된다. 구매 시각은 서버 시계가 5분 느려도 DB 시각.
      ('A3a 앱 구매 완료 (매니저)', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET status = ''PURCHASED'', purchased_by = %L, purchased_at = %L '
          'WHERE id = %L AND store_id = %L AND status = ''NEEDED'' RETURNING id',
          v_mgr_id, now() - interval '5 minutes', v_needed_id, v_store_id),
        v_read_needed, format('rows=1 %s|t|키친타월|2박스|NORMAL|PURCHASED|%s|%s', v_crew_id, v_mgr_id, now())),
      ('A3b 앱 구매 완료 (사장)', 'authenticated', v_owner_auth,
        format('UPDATE public.supply_requests SET status = ''PURCHASED'', purchased_by = %L, purchased_at = %L '
          'WHERE id = %L AND store_id = %L AND status = ''NEEDED'' RETURNING id',
          v_owner_id, now() - interval '5 minutes', v_needed_id, v_store_id),
        v_read_needed, format('rows=1 %s|t|키친타월|2박스|NORMAL|PURCHASED|%s|%s', v_crew_id, v_owner_id, now())),
      ('A3c 앱 다시 필요로 되돌리기 (매니저)', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET status = ''NEEDED'', purchased_by = NULL, purchased_at = NULL '
          'WHERE id = %L AND store_id = %L AND status = ''PURCHASED'' RETURNING id', v_done_id, v_store_id),
        v_read_done, format('rows=1 %s|t|레몬|1망|URGENT|NEEDED||', v_crew_id)),
      ('A3d 앱 내용 수정 (매니저, 미완료 건)', 'authenticated', v_mgr_auth,
        format('UPDATE public.supply_requests SET item_name = ''키친타월(대)'', quantity_note = ''3박스'', '
          'urgency = ''URGENT'' WHERE id = %L AND store_id = %L AND status = ''NEEDED'' RETURNING id',
          v_needed_id, v_store_id),
        v_read_needed, format('rows=1 %s|t|키친타월(대)|3박스|URGENT|NEEDED||', v_crew_id)),
      ('A3e 앱 내용 수정 (사장, 구매 완료 건)', 'authenticated', v_owner_auth,
        format('UPDATE public.supply_requests SET item_name = ''라임'', quantity_note = NULL, urgency = ''NORMAL'' '
          'WHERE id = %L AND store_id = %L RETURNING id', v_done_id, v_store_id),
        v_read_done, format('rows=1 %s|t|라임||NORMAL|PURCHASED|%s|%s', v_crew_id, v_owner_id, v_done_at)),
      ('A3f 앱 내용 수정 (크루, 본인 미완료 건)', 'authenticated', v_crew_auth,
        format('UPDATE public.supply_requests SET item_name = ''키친타월'', quantity_note = ''4박스'', '
          'urgency = ''NORMAL'' WHERE id = %L AND store_id = %L AND status = ''NEEDED'' RETURNING id',
          v_needed_id, v_store_id),
        v_read_needed, format('rows=1 %s|t|키친타월|4박스|NORMAL|NEEDED||', v_crew_id)),
      -- A4. service_role 경로는 검사하지 않는다.
      ('A4 service_role 은 등록자·구매 시각을 그대로 씀', 'service_role', NULL::uuid,
        format('UPDATE public.supply_requests SET requested_by = %L, purchased_at = %L WHERE id = %L',
          v_owner_id, v_done_at - interval '5 days', v_done_id),
        v_read_done, format('rows=1 %s|t|레몬|1망|URGENT|PURCHASED|%s|%s', v_owner_id, v_owner_id,
          v_done_at - interval '5 days')),

      -- ======================================================================
      -- B. support_inquiries
      -- ======================================================================
      -- B1. 사장 세션도 문의의 작성자·분류·제목·본문은 바꿀 수 없다.
      ('B1a 사장이 문의 작성자를 바꿈', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET reporter_id = %L WHERE id = %L', v_owner_id, v_open_id),
        v_read_open, 'SUPPORT_INQUIRY_COLUMN_READ_ONLY'),
      ('B1b 사장이 문의 분류를 바꿈', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET category = ''FEATURE'' WHERE id = %L', v_open_id),
        v_read_open, 'SUPPORT_INQUIRY_COLUMN_READ_ONLY'),
      ('B1c 사장이 문의 제목을 바꿈', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET title = ''바뀐 제목'' WHERE id = %L', v_open_id),
        v_read_open, 'SUPPORT_INQUIRY_COLUMN_READ_ONLY'),
      ('B1d 사장이 문의 본문을 바꿈', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET description = ''바뀐 본문'' WHERE id = %L', v_open_id),
        v_read_open, 'SUPPORT_INQUIRY_COLUMN_READ_ONLY'),
      -- B2. 해결 시각은 보낸 값과 관계없이 DB 가 채운다.
      ('B2a 사장이 아흐레 전 시각으로 해결 처리', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET status = ''RESOLVED'', '
          'resolved_at = now() - interval ''9 days'' WHERE id = %L', v_open_id),
        v_read_open, format('rows=1 %s|BUG|출근 체크 버튼이 안 눌려요|매장 안에서 눌러도 반응이 없어요.|RESOLVED||%s',
          v_crew_id, now())),
      ('B2b 사장이 해결된 문의의 해결 시각만 바꿈', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET resolved_at = now() - interval ''9 days'' WHERE id = %L',
          v_resolved_id),
        v_read_resolved, format('rows=1 %s|HOWTO|마감 순서가 궁금해요|정산 전에 무엇을 먼저 하나요?|RESOLVED|안내 완료|%s',
          v_crew_id, v_resolved_at)),
      ('B2c 사장이 다시 열면서 해결 시각을 남김', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET status = ''OPEN'', resolved_at = now() WHERE id = %L',
          v_resolved_id),
        v_read_resolved, format('rows=1 %s|HOWTO|마감 순서가 궁금해요|정산 전에 무엇을 먼저 하나요?|OPEN|안내 완료|',
          v_crew_id)),
      -- B3. 앱(updateInquiryStatusAction)이 보내는 쓰기는 그대로 된다.
      ('B3a 앱 진행 중 + 답변 메모', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET status = ''IN_PROGRESS'', resolution_note = ''확인 중이에요'', '
          'resolved_at = NULL WHERE id = %L AND store_id = %L', v_open_id, v_store_id),
        v_read_open, format('rows=1 %s|BUG|출근 체크 버튼이 안 눌려요|매장 안에서 눌러도 반응이 없어요.|IN_PROGRESS|확인 중이에요|',
          v_crew_id)),
      ('B3b 앱 해결 처리 (서버 시계 5분 느림)', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET status = ''RESOLVED'', resolution_note = ''고쳤어요'', '
          'resolved_at = %L WHERE id = %L AND store_id = %L', now() - interval '5 minutes', v_open_id, v_store_id),
        v_read_open, format('rows=1 %s|BUG|출근 체크 버튼이 안 눌려요|매장 안에서 눌러도 반응이 없어요.|RESOLVED|고쳤어요|%s',
          v_crew_id, now())),
      ('B3c 앱 해결된 문의의 답변 메모 수정 (해결 시각 유지)', 'authenticated', v_owner_auth,
        format('UPDATE public.support_inquiries SET status = ''RESOLVED'', resolution_note = ''추가 안내'', '
          'resolved_at = %L WHERE id = %L AND store_id = %L', now() - interval '5 minutes', v_resolved_id, v_store_id),
        v_read_resolved, format('rows=1 %s|HOWTO|마감 순서가 궁금해요|정산 전에 무엇을 먼저 하나요?|RESOLVED|추가 안내|%s',
          v_crew_id, v_resolved_at)),
      -- B4. service_role 경로(개발자 운영 도구)는 검사하지 않는다.
      ('B4 service_role 은 제목·해결 시각을 그대로 씀', 'service_role', NULL::uuid,
        format('UPDATE public.support_inquiries SET title = ''개발자 정리'', resolved_at = %L WHERE id = %L',
          v_resolved_at - interval '2 days', v_resolved_id),
        v_read_resolved, format('rows=1 %s|HOWTO|개발자 정리|정산 전에 무엇을 먼저 하나요?|RESOLVED|안내 완료|%s',
          v_crew_id, v_resolved_at - interval '2 days'))
    ) AS c(label, db_role, actor_auth, write_sql, read_sql, expected)
  LOOP
    v_total := v_total + 1;
    EXECUTE format('SET LOCAL ROLE %I', v_case.db_role);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(v_case.actor_auth::text, ''), true);
    v_got := public._test_probe_write(v_case.write_sql, v_case.read_sql);
    RESET ROLE;
    IF v_got IS DISTINCT FROM v_case.expected THEN
      v_failures := v_failures || format('%s%s    expected: %s%s    got:      %s',
        v_case.label, E'\n', v_case.expected, E'\n', v_got);
    END IF;
  END LOOP;

  IF cardinality(v_failures) > 0 THEN
    -- 읽기 쉽게 프로필 ID 를 역할 이름으로 바꿔 보여 준다.
    RAISE EXCEPTION E'% of % session update guard cases failed:\n%',
      cardinality(v_failures), v_total,
      replace(replace(replace(array_to_string(v_failures, E'\n'),
        v_owner_id::text, '<사장>'), v_mgr_id::text, '<매니저>'), v_crew_id::text, '<크루>');
  END IF;
  RAISE NOTICE 'ALL % SESSION UPDATE GUARD CASES PASSED!', v_total;
END;
$$;

-- ============================================================================
-- C. update_shift: 퇴사자에게 배정된 일정
--    어제 출근 기록이 있는 크루가 어제 날짜로 퇴사 처리됐다. 그 일정의 퇴근 예정 시각을 고치는 것은
--    담당자가 그대로이므로 허용하고, 퇴사자에게 새로 배정하는 것과 출근 기록이 있는 일정을 넘기는
--    것은 계속 거부한다. 서버 전용 RPC 이므로 서버 경로(superuser)로 호출한다.
-- ============================================================================
DO $$
DECLARE
  v_store_id uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa6465';
  v_owner_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6411';
  v_mgr_auth uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb6412';
  v_started date := public.kst_business_date(now()) - 400;
  v_d date := public.kst_business_date(now()) - 1;
  v_start timestamptz;
  v_end timestamptz;
  v_mgr_id uuid;
  v_active_id uuid;
  v_retired_id uuid;
  v_active_shift uuid;
  v_retired_shift uuid;
  v_read_active text;
  v_read_retired text;
  v_res jsonb;
  v_case record;
  v_got text;
  v_failures text[] := ARRAY[]::text[];
  v_total integer := 0;
BEGIN
  v_start := (v_d::timestamp + interval '17 hours') AT TIME ZONE 'Asia/Seoul';
  v_end := (v_d::timestamp + interval '23 hours') AT TIME ZONE 'Asia/Seoul';

  INSERT INTO auth.users (id, email) VALUES
    (v_owner_auth, 'i64-shift-owner@test.local'),
    (v_mgr_auth, 'i64-shift-mgr@test.local');
  INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m)
  VALUES (v_store_id, '벌컥 퇴사자일정테스트점', 37.5085, 127.1095, 40);
  INSERT INTO public.profiles (store_id, auth_user_id, name, role, is_active)
  VALUES (v_store_id, v_owner_auth, '일정사장', 'OWNER', true);

  v_res := public.create_staff_profile(v_owner_auth, '일정매니저', 'MANAGER', 'MONTHLY', NULL, 2800000, v_started);
  v_mgr_id := (v_res ->> 'profile_id')::uuid;
  UPDATE public.profiles SET auth_user_id = v_mgr_auth WHERE id = v_mgr_id;
  v_res := public.create_staff_profile(v_owner_auth, '재직크루', 'CREW', 'HOURLY', 12000, NULL, v_started);
  v_active_id := (v_res ->> 'profile_id')::uuid;
  v_res := public.create_staff_profile(v_owner_auth, '퇴사크루', 'CREW', 'HOURLY', 12000, NULL, v_started);
  v_retired_id := (v_res ->> 'profile_id')::uuid;

  v_res := public.create_shift(v_owner_auth, v_active_id, v_d, v_start, v_end, false);
  v_active_shift := (v_res ->> 'shift_id')::uuid;
  v_res := public.create_shift(v_owner_auth, v_retired_id, v_d, v_start, v_end, false);
  v_retired_shift := (v_res ->> 'shift_id')::uuid;
  INSERT INTO public.attendance_logs (store_id, business_date, profile_id, clock_in_at, clock_out_at)
  VALUES (v_store_id, v_d, v_retired_id, v_start, v_end);
  PERFORM public.deactivate_staff(v_owner_auth, v_retired_id, v_d);

  v_read_active := format('SELECT format(''%%s|%%s|%%s'', profile_id, scheduled_start_at, scheduled_end_at) '
    'FROM public.shifts WHERE id = %L', v_active_shift);
  v_read_retired := replace(v_read_active, v_active_shift::text, v_retired_shift::text);

  FOR v_case IN
    SELECT * FROM (VALUES
      ('C1 퇴사자 일정의 퇴근 예정 시각을 담당자 그대로 정정',
        format('SELECT public.update_shift(%L, %L, %L, %L, %L, false)',
          v_mgr_auth, v_retired_shift, v_retired_id, v_start, v_end + interval '30 minutes'),
        v_read_retired, format('rows=1 %s|%s|%s', v_retired_id, v_start, v_end + interval '30 minutes')),
      ('C2 재직자 일정을 퇴사자에게 배정',
        format('SELECT public.update_shift(%L, %L, %L, %L, %L, false)',
          v_mgr_auth, v_active_shift, v_retired_id, v_start, v_end),
        v_read_active, 'INVALID_SHIFT_PROFILE'),
      ('C3 출근 기록이 있는 퇴사자 일정을 재직자에게 넘김',
        format('SELECT public.update_shift(%L, %L, %L, %L, %L, false)',
          v_mgr_auth, v_retired_shift, v_active_id, v_start, v_end),
        v_read_retired, 'SHIFT_HAS_ATTENDANCE')
    ) AS c(label, write_sql, read_sql, expected)
  LOOP
    v_total := v_total + 1;
    v_got := public._test_probe_write(v_case.write_sql, v_case.read_sql);
    IF v_got IS DISTINCT FROM v_case.expected THEN
      v_failures := v_failures || format('%s%s    expected: %s%s    got:      %s',
        v_case.label, E'\n', v_case.expected, E'\n', v_got);
    END IF;
  END LOOP;

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION E'% of % retired assignee shift cases failed:\n%',
      cardinality(v_failures), v_total,
      replace(replace(array_to_string(v_failures, E'\n'),
        v_retired_id::text, '<퇴사크루>'), v_active_id::text, '<재직크루>');
  END IF;
  RAISE NOTICE 'ALL % RETIRED ASSIGNEE SHIFT CASES PASSED!', v_total;
END;
$$;

ROLLBACK;
