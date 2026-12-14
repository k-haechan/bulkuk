-- ============================================================================
-- M1.5 Bot Add-on: 봇 조회용 읽기 모델 (GitHub Issue #17 · ADR-0005 · ADR-0025)
-- ============================================================================
-- 구성
--   1. bot_redact_free_text      사람이 직접 적은 문구에서 민감정보 패턴을 가린다.
--   2. v_bot_* View 5종          단일 그레인, 급여·연락처·계좌·좌표·초대 코드 열 없음.
--   3. bot_* 읽기 함수 6종       POST /api/bot-query 의 허용 액션과 1:1 로 대응한다.
--
-- 규칙
--   - View 는 security_invoker = true 이고 PUBLIC / anon / authenticated / service_role 권한을
--     모두 회수한 뒤 service_role 에 SELECT 만 준다. 스키마 기본 권한(ALTER DEFAULT PRIVILEGES)이
--     무엇이든 결과가 같고, 권한이 잘못 부여되어도 원본 테이블 RLS 가 한 번 더 막는다.
--   - 읽기 함수는 SECURITY DEFINER STABLE SET search_path = public 이고 EXECUTE 는
--     service_role 에만 준다 (ADR-0011 과 같은 계약). STABLE 이라 쓰기 문장을 실행할 수 없다.
--   - 모든 읽기 함수는 p_store_id 를 필수로 받는다. NULL 이면 BOT_STORE_REQUIRED 로 거부한다.
--     매장 식별자는 요청 본문이 아니라 서버 설정(BOT_QUERY_STORE_ID)에서만 온다.
--   - 함수마다 SET statement_timeout = '3s' 를 둔다. PostgREST 는 함수 설정의
--     statement_timeout 을 트랜잭션 설정으로 올려 적용한다.
--   - 반환 행 수는 1~100 으로 고정한다 (기본 20).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 자유 문구 가림
--    보정 사유, 근무 변경 메모, 미근무 메모, 마감 전달사항, 문의 제목·본문·처리 메모처럼
--    사람이 직접 적는 칸에는 연락처·계좌·급여가 섞여 들어올 수 있다.
--    직원 이름도 사장이 직접 적는 칸이라 같은 함수를 거친다.
--    패턴으로 잡히는 값만 가리며, 사람 이름이나 풀어 쓴 문장은 가리지 못한다.
-- ----------------------------------------------------------------------------
-- 전각 숫자와 전각 구분 기호를 반각으로 바꾼다. 가림 함수와 검색어가 함께 쓴다.
-- 저장된 문구는 이 정규화를 거쳐 나가므로, 검색어도 같은 정규화를 거쳐야 적힌 그대로 찾는다.
CREATE OR REPLACE FUNCTION public._bot_normalize_width(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT translate(p_text, '０１２３４５６７８９－／～，ㆍ', '0123456789-/~,·');
$$;

REVOKE ALL ON FUNCTION public._bot_normalize_width(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._bot_normalize_width(text) TO service_role;

CREATE OR REPLACE FUNCTION public.bot_redact_free_text(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v text := p_text;
BEGIN
  IF v IS NULL THEN
    RETURN NULL;
  END IF;

  -- 전각 숫자와 전각 구분 기호를 반각으로 바꾼 뒤 가린다 ("０１０－１２３４－５６７８").
  -- 가릴 것이 없는 문구의 전각 숫자도 반각으로 나간다.
  v := public._bot_normalize_width(v);

  -- 디스코드 Webhook 주소
  v := regexp_replace(
    v, 'https?://[^\s]*discord(?:app)?\.com/api/webhooks/[^\s]+', '[가림:웹훅]', 'gi');
  -- JWT
  v := regexp_replace(
    v, 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}', '[가림:토큰]', 'g');
  -- 접두어가 있는 키
  v := regexp_replace(
    v, '(?:sb_secret_|sb_publishable_|sbp_|sk-|ghp_|gho_|github_pat_)[A-Za-z0-9_-]{8,}',
    '[가림:토큰]', 'g');
  -- 길이 32자 이상의 연속된 영숫자 (키·토큰·해시)
  v := regexp_replace(v, '[A-Za-z0-9_-]{32,}', '[가림:토큰]', 'g');
  -- 비밀번호 (구분 기호가 있을 때만)
  v := regexp_replace(
    v, '(비밀번호|비번|패스워드|password|passwd)\s*[:=]\s*\S+', '\1 [가림:비밀번호]', 'gi');
  -- 이메일
  v := regexp_replace(
    v, '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+', '[가림:이메일]', 'g');
  -- 주민등록번호
  v := regexp_replace(v, '(?<!\d)\d{6}\s*-\s*[1-8]\d{6}(?!\d)', '[가림:주민번호]', 'g');
  -- 휴대전화 (국가 번호, 괄호 표기 포함). 구분 기호는 띄어쓰기 . - / ~ · 를 받는다.
  -- 새 구분 기호(/ ~ ·)는 01x · 0xx 로 시작하는 전화번호 패턴에만 둔다. 숫자 일반 규칙까지
  -- 넓히면 "2026/12/01~2026/12/07" 같은 날짜 범위가 가려진다.
  v := regexp_replace(
    v,
    '(?<!\d)\(?(?:\+?82[\s.-]*\(?0?\)?[\s.-]*|0)1[016789]\)?[\s./~·-]*\d{3,4}[\s./~·-]*\d{4}(?!\d)',
    '[가림:연락처]', 'g');
  -- 유선 전화 (괄호 표기 포함)
  v := regexp_replace(
    v, '(?<!\d)\(?0\d{1,2}(?:\)\s*|[\s./~·-])\d{3,4}[\s./~·-]\d{4}(?!\d)', '[가림:연락처]', 'g');
  -- 계좌·통장 뒤에 오는 숫자. 낱말이 앞에 있으므로 구분 기호를 넓게(띄어쓰기 - / ~ ·) 받는다.
  v := regexp_replace(
    v, '(계좌\s*번호|계좌|통장)([^\d\n]{0,12})\d[\d /~·-]{4,}\d', '\1\2[가림:계좌]', 'g');
  -- 급여 낱말 뒤에 오는 금액 (단위가 붙었거나("1만 2천원" 포함), 쉼표가 있거나, 4자리 이상).
  -- 날짜 · 시각의 일부인 숫자(앞뒤가 - / : . 이거나 뒤가 년 · 월 · 일 · 시 · 분)는 금액으로 보지 않는다.
  v := regexp_replace(
    v,
    '(월급여|시급|월급|급여|연봉|일급|주급|일당|수당|임금)([^\d\n]{0,12})'
      || '(?:\d[\d,.]*\s*(?:만\s*원|천\s*원|원|만|천)(?:\s*\d[\d,.]*\s*(?:만\s*원|천\s*원|원|만|천))*|\d{1,3}(?:,\d{3})+'
      || '|(?<![\d/:.-])\d{4,}(?![\d/:.년월일시분-]))',
    '\1\2[가림:금액]', 'g');
  -- 급여 낱말 앞에 오는 금액 ("12,000원으로 시급 인상")
  v := regexp_replace(
    v,
    '(?:\d[\d,.]*\s*(?:만\s*원|천\s*원|원|만|천)(?:\s*\d[\d,.]*\s*(?:만\s*원|천\s*원|원|만|천))*|\d{1,3}(?:,\d{3})+'
      || '|(?<![\d/:.-])\d{4,}(?![\d/:.년월일시분-]))'
      || '([^\d\n]{0,12})(월급여|시급|월급|급여|연봉|일급|주급|일당|수당|임금)',
    '[가림:금액]\1\2', 'g');
  -- 초대 코드
  v := regexp_replace(
    v, '(초대\s*코드)([^A-Za-z0-9\n]{0,6})[A-Za-z0-9]{6}(?![A-Za-z0-9])', '\1\2[가림:코드]', 'g');
  -- 붙임표로 이어진 10자리 이상 숫자 (계좌·카드)
  v := regexp_replace(v, '(?<!\d)\d(?:-?\d){9,}(?!\d)', '[가림:숫자]', 'g');
  -- 띄어쓰기로 이어진 숫자 묶음 (계좌·카드)
  v := regexp_replace(v, '(?<!\d)\d{3,6} \d{3,7}(?: \d{3,7})+(?!\d)', '[가림:숫자]', 'g');

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.bot_redact_free_text(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bot_redact_free_text(text) TO service_role;

-- ----------------------------------------------------------------------------
-- 1b. 화면 경로 · 플랫폼 정리
--     화면 경로는 쿼리 문자열과 해시를 버리고, 앱의 화면 이름으로 알려진 구간만 남긴다.
--     그 밖의 구간(문의 번호, 초대 코드, 직접 적은 글자 등)은 모두 :id 로 바꾼다.
--     화면을 새로 추가하면 이 목록에 넣어야 봇에게 화면 이름이 보인다. 넣지 않아도
--     :id 로 가려질 뿐 값이 새지는 않는다.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bot_safe_route_path(p_path text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_path IS NULL OR left(p_path, 1) <> '/' THEN NULL
    ELSE '/' || COALESCE((
      SELECT string_agg(
        CASE
          WHEN seg.part IN (
            'admin', 'auth', 'close', 'inactive', 'manuals', 'operations', 'payroll',
            'recipes', 'shifts', 'store', 'supplies', 'support'
          ) THEN seg.part
          ELSE ':id'
        END,
        '/' ORDER BY seg.ord
      )
      FROM unnest(
        string_to_array(
          btrim(split_part(split_part(left(p_path, 200), '?', 1), '#', 1), '/'),
          '/'
        )
      ) WITH ORDINALITY AS seg(part, ord)
      WHERE seg.part <> '' AND seg.ord <= 8
    ), '')
  END;
$$;

-- 플랫폼은 브라우저가 알려 주는 값의 형태일 때만 남긴다. 그 밖의 글자는 싣지 않는다.
CREATE OR REPLACE FUNCTION public.bot_safe_platform(p_platform text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_platform ~ '^(iPhone|iPad|iPod|MacIntel|Win32|Win64|Android|Linux( (armv[0-9][a-z]{0,2}|aarch64|x86_64|i686))?)$'
      THEN p_platform
  END;
$$;

REVOKE ALL ON FUNCTION public.bot_safe_platform(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bot_safe_platform(text) TO service_role;

REVOKE ALL ON FUNCTION public.bot_safe_route_path(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bot_safe_route_path(text) TO service_role;

-- ----------------------------------------------------------------------------
-- 2. 읽기 전용 View 5종
-- ----------------------------------------------------------------------------

-- 2.1 출퇴근 기록 1건
CREATE OR REPLACE VIEW public.v_bot_attendance_logs
WITH (security_invoker = true) AS
SELECT
  a.store_id,
  a.business_date,
  public.bot_redact_free_text(p.name) AS staff_name,
  p.role AS staff_role,
  a.clock_in_at,
  a.clock_out_at,
  a.status,
  a.no_open_resolution,
  public.bot_redact_free_text(adj.name) AS adjusted_by_name,
  a.adjusted_at,
  public.bot_redact_free_text(a.adjustment_reason) AS adjustment_reason
FROM public.attendance_logs AS a
JOIN public.profiles AS p ON p.id = a.profile_id
LEFT JOIN public.profiles AS adj ON adj.id = a.adjusted_by;

-- 2.2 근무 일정 1건
CREATE OR REPLACE VIEW public.v_bot_shifts
WITH (security_invoker = true) AS
SELECT
  s.store_id,
  s.business_date,
  public.bot_redact_free_text(p.name) AS staff_name,
  p.role AS staff_role,
  s.scheduled_start_at,
  s.scheduled_end_at,
  s.is_open_shift,
  s.is_absent,
  public.bot_redact_free_text(s.absent_note) AS absent_note,
  s.request_status,
  public.bot_redact_free_text(sub.name) AS requested_substitute_name,
  public.bot_redact_free_text(s.request_note) AS request_note,
  public.bot_redact_free_text(rev.name) AS reviewed_by_name,
  s.reviewed_at
FROM public.shifts AS s
JOIN public.profiles AS p ON p.id = s.profile_id
LEFT JOIN public.profiles AS sub ON sub.id = s.requested_substitute_id
LEFT JOIN public.profiles AS rev ON rev.id = s.reviewed_by;

-- 2.3 영업일 1건
--     체크리스트는 항목 제목을 싣지 않고 건수와 필수 항목 완료 여부만 싣는다.
--     checked · is_required 는 글자 값으로 비교한다. 초기 RPC 가 저장한 스냅샷에는
--     불리언 true 대신 문자열 "true" 가 남아 있을 수 있다. 필수 항목의 checked 가
--     null 이거나 없으면 미확인으로 센다 (bool_and 는 NULL 을 건너뛰므로 false 로 묶는다).
--     마감 체크 요약은 마감한 영업일에만 싣는다. 마감 스냅샷은 close_store 가 마감할 때
--     한 번 채우므로, 그 전의 빈 배열을 "필수 항목 모두 완료"로 읽으면 안 된다.
CREATE OR REPLACE VIEW public.v_bot_daily_operations
WITH (security_invoker = true) AS
SELECT
  o.store_id,
  o.business_date,
  o.status,
  o.opened_at,
  public.bot_redact_free_text(ob.name) AS opened_by_name,
  o.closed_at,
  public.bot_redact_free_text(cb.name) AS closed_by_name,
  o.prev_handover_confirmed_at,
  oc.total AS open_checklist_total,
  oc.checked AS open_checklist_checked,
  oc.completed AS open_checklist_completed,
  CASE WHEN o.status = 'CLOSED' THEN cc.total END AS close_checklist_total,
  CASE WHEN o.status = 'CLOSED' THEN cc.checked END AS close_checklist_checked,
  CASE WHEN o.status = 'CLOSED' THEN cc.completed END AS close_checklist_completed,
  public.bot_redact_free_text(o.closing_handover_memo) AS closing_handover_memo,
  o.no_handover_issue,
  adj.adjusted_attendance_count
FROM public.daily_operations AS o
JOIN public.profiles AS ob ON ob.id = o.opened_by
LEFT JOIN public.profiles AS cb ON cb.id = o.closed_by
CROSS JOIN LATERAL (
  SELECT
    COUNT(*)::integer AS total,
    (COUNT(*) FILTER (WHERE e ->> 'checked' = 'true'))::integer AS checked,
    COALESCE(
      bool_and(COALESCE(e ->> 'checked' = 'true', false))
        FILTER (WHERE e ->> 'is_required' = 'true'),
      true
    ) AS completed
  FROM jsonb_array_elements(o.open_checklist_snapshot) AS e
) AS oc
CROSS JOIN LATERAL (
  SELECT
    COUNT(*)::integer AS total,
    (COUNT(*) FILTER (WHERE e ->> 'checked' = 'true'))::integer AS checked,
    COALESCE(
      bool_and(COALESCE(e ->> 'checked' = 'true', false))
        FILTER (WHERE e ->> 'is_required' = 'true'),
      true
    ) AS completed
  FROM jsonb_array_elements(o.close_checklist_snapshot) AS e
) AS cc
CROSS JOIN LATERAL (
  SELECT COUNT(*)::integer AS adjusted_attendance_count
  FROM public.attendance_logs AS a
  WHERE a.store_id = o.store_id
    AND a.business_date = o.business_date
    AND a.status = 'ADJUSTED'
) AS adj;

-- 2.4 문의 1건
--     기기 정보는 4개 키만 싣고, 값마다 허용 목록이나 고정 형식을 통과한 것만 싣는다.
--     화면 경로는 쿼리 문자열을 버리고 알려진 화면 이름이 아닌 구간을 :id 로 바꾼다.
--     스크린샷 경로는 첨부 여부로만 싣는다.
CREATE OR REPLACE VIEW public.v_bot_support_inquiries
WITH (security_invoker = true) AS
SELECT
  i.store_id,
  i.id,
  i.category,
  public.bot_redact_free_text(i.title) AS title,
  public.bot_redact_free_text(i.description) AS description,
  i.status,
  public.bot_redact_free_text(i.resolution_note) AS resolution_note,
  jsonb_strip_nulls(jsonb_build_object(
    'routePath', public.bot_safe_route_path(i.device_context ->> 'routePath'),
    'viewport', CASE
      WHEN i.device_context ->> 'viewport' ~ '^\d{2,5}x\d{2,5}$'
        THEN i.device_context ->> 'viewport'
    END,
    'platform', public.bot_safe_platform(i.device_context ->> 'platform'),
    'appMode', CASE
      WHEN i.device_context ->> 'appMode' IN ('standalone', 'browser')
        THEN i.device_context ->> 'appMode'
    END
  )) AS device_context,
  (i.screenshot_path IS NOT NULL) AS has_screenshot,
  public.bot_redact_free_text(p.name) AS reporter_name,
  p.role AS reporter_role,
  i.created_at,
  i.resolved_at
FROM public.support_inquiries AS i
JOIN public.profiles AS p ON p.id = i.reporter_id;

-- 2.5 매장 1건 (진단 요약)
--     매장 좌표와 개별 출퇴근 좌표는 싣지 않는다. 거리는 최근 7영업일 합계 통계만 싣는다.
CREATE OR REPLACE VIEW public.v_bot_store_diagnostics
WITH (security_invoker = true) AS
SELECT
  s.id AS store_id,
  public.kst_business_date(now()) AS today_business_date,
  cur.business_date,
  cur.status,
  NOT EXISTS (
    SELECT 1
    FROM public.daily_operations AS stale
    WHERE stale.store_id = s.id
      AND stale.status = 'OPENED'
      AND stale.business_date < public.kst_business_date(now())
  ) AS previous_day_closed,
  s.allowed_radius_m,
  gps.gps_record_count,
  gps.gps_avg_distance_m,
  gps.gps_max_distance_m,
  adj.adjusted_attendance_count
FROM public.stores AS s
LEFT JOIN LATERAL (
  SELECT o.business_date, o.status
  FROM public.daily_operations AS o
  WHERE o.store_id = s.id
  ORDER BY (o.status = 'OPENED') DESC, o.business_date DESC
  LIMIT 1
) AS cur ON true
CROSS JOIN LATERAL (
  SELECT
    COUNT(d.distance_m)::integer AS gps_record_count,
    round(avg(d.distance_m)::numeric, 1) AS gps_avg_distance_m,
    round(max(d.distance_m)::numeric, 1) AS gps_max_distance_m
  FROM public.attendance_logs AS a
  CROSS JOIN LATERAL (
    VALUES (a.clock_in_distance_m), (a.clock_out_distance_m)
  ) AS d(distance_m)
  WHERE a.store_id = s.id
    AND a.business_date >= public.kst_business_date(now()) - 6
) AS gps
CROSS JOIN LATERAL (
  SELECT COUNT(*)::integer AS adjusted_attendance_count
  FROM public.attendance_logs AS a
  WHERE a.store_id = s.id
    AND a.business_date >= public.kst_business_date(now()) - 6
    AND a.status = 'ADJUSTED'
) AS adj;

REVOKE ALL ON
  public.v_bot_attendance_logs,
  public.v_bot_shifts,
  public.v_bot_daily_operations,
  public.v_bot_support_inquiries,
  public.v_bot_store_diagnostics
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON
  public.v_bot_attendance_logs,
  public.v_bot_shifts,
  public.v_bot_daily_operations,
  public.v_bot_support_inquiries,
  public.v_bot_store_diagnostics
TO service_role;

-- ----------------------------------------------------------------------------
-- 3. 읽기 함수 공통 도우미
-- ----------------------------------------------------------------------------

-- 매장 식별자와 조회 기간을 확인한다. 기간은 최대 93일(양 끝 포함)이다.
CREATE OR REPLACE FUNCTION public._bot_assert_scope(
  p_store_id uuid,
  p_from date,
  p_to date
)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
BEGIN
  IF p_store_id IS NULL THEN
    RAISE EXCEPTION 'BOT_STORE_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR (p_to - p_from) > 92 THEN
    RAISE EXCEPTION 'BOT_INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- 반환 행 수를 1~101 로 고정한다.
--   API 가 받는 limit 은 1~100 이다. API 는 뒤에 더 있는지 알려 주려고(has_more) 한 건을
--   더 요청한 뒤 잘라 내므로, 함수 상한은 100 + 확인용 1건이다.
CREATE OR REPLACE FUNCTION public._bot_limit(p_limit integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 101);
$$;

-- ILIKE 검색어의 와일드카드 문자를 글자 그대로 찾도록 바꾼다.
-- 검색어의 전각 문자는 저장 문구와 같은 방식으로 반각으로 바꾼다 (가림은 적용하지 않는다).
CREATE OR REPLACE FUNCTION public._bot_like_pattern(p_keyword text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_keyword IS NULL OR btrim(p_keyword) = '' THEN NULL
    ELSE '%' || replace(replace(replace(
      public._bot_normalize_width(btrim(p_keyword)), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  END;
$$;

REVOKE ALL ON FUNCTION public._bot_assert_scope(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._bot_limit(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._bot_like_pattern(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._bot_assert_scope(uuid, date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public._bot_limit(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public._bot_like_pattern(text) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. 읽기 함수 6종 (허용 액션과 1:1)
-- ----------------------------------------------------------------------------

-- attendance.list_logs
CREATE OR REPLACE FUNCTION public.bot_attendance_list_logs(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.v_bot_attendance_logs
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
SET statement_timeout = '3s'
AS $$
BEGIN
  PERFORM public._bot_assert_scope(p_store_id, p_from, p_to);

  RETURN QUERY
  SELECT v.*
  FROM public.v_bot_attendance_logs AS v
  WHERE v.store_id = p_store_id
    AND v.business_date BETWEEN p_from AND p_to
  ORDER BY v.business_date DESC, v.clock_in_at DESC NULLS LAST, v.staff_name
  LIMIT public._bot_limit(p_limit);
END;
$$;

-- attendance.list_shifts
--   오늘 영업일에 가까운 날짜부터 싣는다. 같은 거리면 다가올 날짜가 먼저다.
--   기본 기간이 과거 6일 + 앞으로 7일이라, 최신순으로 자르면 오늘 근무 예정자가 먼저 빠진다.
CREATE OR REPLACE FUNCTION public.bot_attendance_list_shifts(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.v_bot_shifts
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
SET statement_timeout = '3s'
AS $$
BEGIN
  PERFORM public._bot_assert_scope(p_store_id, p_from, p_to);

  RETURN QUERY
  SELECT v.*
  FROM public.v_bot_shifts AS v
  WHERE v.store_id = p_store_id
    AND v.business_date BETWEEN p_from AND p_to
  ORDER BY
    abs(v.business_date - public.kst_business_date(now())),
    v.business_date DESC,
    v.scheduled_start_at,
    v.staff_name
  LIMIT public._bot_limit(p_limit);
END;
$$;

-- operations.list_daily
CREATE OR REPLACE FUNCTION public.bot_operations_list_daily(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.v_bot_daily_operations
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
SET statement_timeout = '3s'
AS $$
BEGIN
  PERFORM public._bot_assert_scope(p_store_id, p_from, p_to);

  RETURN QUERY
  SELECT v.*
  FROM public.v_bot_daily_operations AS v
  WHERE v.store_id = p_store_id
    AND v.business_date BETWEEN p_from AND p_to
  ORDER BY v.business_date DESC
  LIMIT public._bot_limit(p_limit);
END;
$$;

-- operations.search_handovers
--   검색은 가림 처리가 끝난 전달사항에 대해 수행한다. 가려진 값은 검색으로도 확인할 수 없다.
CREATE OR REPLACE FUNCTION public.bot_operations_search_handovers(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_keyword text DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.v_bot_daily_operations
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
SET statement_timeout = '3s'
AS $$
DECLARE
  v_pattern text := public._bot_like_pattern(p_keyword);
BEGIN
  PERFORM public._bot_assert_scope(p_store_id, p_from, p_to);

  RETURN QUERY
  SELECT v.*
  FROM public.v_bot_daily_operations AS v
  WHERE v.store_id = p_store_id
    AND v.business_date BETWEEN p_from AND p_to
    AND v.closing_handover_memo IS NOT NULL
    AND btrim(v.closing_handover_memo) <> ''
    AND (v_pattern IS NULL OR v.closing_handover_memo ILIKE v_pattern)
  ORDER BY v.business_date DESC
  LIMIT public._bot_limit(p_limit);
END;
$$;

-- support.list_inquiries
--   기간은 문의 접수 시각의 한국 날짜 기준이다.
CREATE OR REPLACE FUNCTION public.bot_support_list_inquiries(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_category public.inquiry_category DEFAULT NULL,
  p_status public.inquiry_status DEFAULT NULL,
  p_keyword text DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.v_bot_support_inquiries
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
SET statement_timeout = '3s'
AS $$
DECLARE
  v_pattern text := public._bot_like_pattern(p_keyword);
BEGIN
  PERFORM public._bot_assert_scope(p_store_id, p_from, p_to);

  RETURN QUERY
  SELECT v.*
  FROM public.v_bot_support_inquiries AS v
  WHERE v.store_id = p_store_id
    AND v.created_at >= (p_from::timestamp AT TIME ZONE 'Asia/Seoul')
    AND v.created_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Seoul')
    AND (p_category IS NULL OR v.category = p_category)
    AND (p_status IS NULL OR v.status = p_status)
    AND (
      v_pattern IS NULL
      OR v.title ILIKE v_pattern
      OR v.description ILIKE v_pattern
    )
  ORDER BY v.created_at DESC
  LIMIT public._bot_limit(p_limit);
END;
$$;

-- support.get_diagnostics
CREATE OR REPLACE FUNCTION public.bot_support_get_diagnostics(
  p_store_id uuid
)
RETURNS SETOF public.v_bot_store_diagnostics
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
SET statement_timeout = '3s'
AS $$
BEGIN
  IF p_store_id IS NULL THEN
    RAISE EXCEPTION 'BOT_STORE_REQUIRED' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT v.*
  FROM public.v_bot_store_diagnostics AS v
  WHERE v.store_id = p_store_id;
END;
$$;

REVOKE ALL ON FUNCTION public.bot_attendance_list_logs(uuid, date, date, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bot_attendance_list_shifts(uuid, date, date, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bot_operations_list_daily(uuid, date, date, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bot_operations_search_handovers(uuid, date, date, text, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bot_support_list_inquiries(
  uuid, date, date, public.inquiry_category, public.inquiry_status, text, integer
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bot_support_get_diagnostics(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.bot_attendance_list_logs(uuid, date, date, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.bot_attendance_list_shifts(uuid, date, date, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.bot_operations_list_daily(uuid, date, date, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.bot_operations_search_handovers(uuid, date, date, text, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.bot_support_list_inquiries(
  uuid, date, date, public.inquiry_category, public.inquiry_status, text, integer
) TO service_role;
GRANT EXECUTE ON FUNCTION public.bot_support_get_diagnostics(uuid)
  TO service_role;
