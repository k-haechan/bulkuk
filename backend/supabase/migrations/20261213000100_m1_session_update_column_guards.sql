-- ============================================================================
-- 로그인 세션의 직접 UPDATE 가 바꿀 수 있는 열과 값 제한 (GitHub Issue #64)
-- ============================================================================
-- 배경
--   RLS 정책 supply_requests_update_admin · support_inquiries_update_owner 는 행(매장 · 역할)만
--   거르고 열은 거르지 않는다. Supabase 는 public 테이블에 authenticated 의 테이블 단위 UPDATE
--   권한을 주므로, 매니저 세션이 PostgREST 로 필요 물품의 등록자 · 구매자 · 구매 시각(임의 시각)을,
--   사장 세션이 문의의 작성자 · 분류 · 제목 · 본문을 직접 바꿀 수 있었다.
--
-- 해결 (BEFORE UPDATE 트리거, 결정 근거: docs/adr/0016)
--   1. supply_requests    기존 _guard_purchased_supply_request 를 넓힌다.
--      - 바꿀 수 있는 열은 물품명 · 수량 메모 · 긴급 여부 · 상태뿐이다. 다른 열을 바꾸면
--        SUPPLY_REQUEST_COLUMN_READ_ONLY 로 거부한다.
--      - 구매자 · 구매 시각은 보낸 값과 관계없이 DB 가 정한다. 구매 완료로 바뀌면
--        current_profile_id() 와 now(), 구매 완료를 유지하면 이전 값, 필요함이면 NULL.
--      - 구매 완료 건의 내용 수정은 사장만 (20261209000100 규칙 그대로).
--   2. support_inquiries  새 트리거 trg_support_inquiries_guard_session_update.
--      - 바꿀 수 있는 열은 상태 · 답변 메모뿐이다. 다른 열을 바꾸면
--        SUPPORT_INQUIRY_COLUMN_READ_ONLY 로 거부한다.
--      - 해결 시각은 DB 가 정한다. RESOLVED 로 바뀌면 now(), RESOLVED 를 유지하면 이전 값,
--        그 밖에는 NULL.
--   updated_at 은 기존 set_updated_at 트리거가 정하므로 두 테이블 모두 검사하지 않는다.
--   auth.uid() 가 없는 경로(service_role, 서버 전용 RPC, 마이그레이션, 대시보드 SQL)는
--   검사하지 않는다. 앱의 Server Action 이 보내는 쓰기는 모두 그대로 통과한다.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. supply_requests
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._guard_purchased_supply_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- 세션이 바꿀 수 있는 열 + DB 가 정하는 열. 나머지 열은 그대로여야 한다.
  c_unchecked CONSTANT text[] := ARRAY[
    'item_name', 'quantity_note', 'urgency', 'status', 'purchased_by', 'purchased_at', 'updated_at'
  ];
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - c_unchecked) IS DISTINCT FROM (to_jsonb(OLD) - c_unchecked) THEN
    RAISE EXCEPTION 'SUPPLY_REQUEST_COLUMN_READ_ONLY';
  END IF;

  IF OLD.status = 'PURCHASED'
     AND (NEW.item_name, NEW.quantity_note, NEW.urgency)
         IS DISTINCT FROM (OLD.item_name, OLD.quantity_note, OLD.urgency)
     AND public.current_user_role() IS DISTINCT FROM 'OWNER'::public.user_role THEN
    RAISE EXCEPTION 'PURCHASED_SUPPLY_REQUEST_READ_ONLY';
  END IF;

  IF NEW.status <> 'PURCHASED' THEN
    NEW.purchased_by := NULL;
    NEW.purchased_at := NULL;
  ELSIF OLD.status <> 'PURCHASED' THEN
    NEW.purchased_by := public.current_profile_id();
    NEW.purchased_at := now();
  ELSE
    NEW.purchased_by := OLD.purchased_by;
    NEW.purchased_at := OLD.purchased_at;
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. support_inquiries
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._guard_support_inquiry_session_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- 세션이 바꿀 수 있는 열 + DB 가 정하는 열. 나머지 열은 그대로여야 한다.
  c_unchecked CONSTANT text[] := ARRAY['status', 'resolution_note', 'resolved_at', 'updated_at'];
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - c_unchecked) IS DISTINCT FROM (to_jsonb(OLD) - c_unchecked) THEN
    RAISE EXCEPTION 'SUPPORT_INQUIRY_COLUMN_READ_ONLY';
  END IF;

  IF NEW.status <> 'RESOLVED' THEN
    NEW.resolved_at := NULL;
  ELSIF OLD.status <> 'RESOLVED' THEN
    NEW.resolved_at := now();
  ELSE
    NEW.resolved_at := OLD.resolved_at;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_support_inquiries_guard_session_update ON public.support_inquiries;
CREATE TRIGGER trg_support_inquiries_guard_session_update
  BEFORE UPDATE ON public.support_inquiries
  FOR EACH ROW EXECUTE FUNCTION public._guard_support_inquiry_session_update();

-- ----------------------------------------------------------------------------
-- 실행 권한 (트리거 함수는 직접 호출하지 못하게 회수한다. 재정의한 함수도 다시 적는다)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._guard_purchased_supply_request() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._guard_support_inquiry_session_update() FROM PUBLIC, anon, authenticated;
