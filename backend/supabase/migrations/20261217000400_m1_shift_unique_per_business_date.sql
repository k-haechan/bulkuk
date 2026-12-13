-- ============================================================================
-- Bulkuk (벌컥) M1 같은 직원·같은 영업일 근무 일정 유니크 인덱스 (PostgreSQL 17)
-- GitHub Issue #47 · ADR-0024 (ADR-0014 결정 2 대체)
--
-- 적용 전에 dev · prod 에서 중복 묶음 수를 먼저 확인한다(docs/infra/supabase.md 2.4절).
-- 두 환경 모두 0 일 때만 이 파일을 반영한다.
--
-- 지금까지는 RPC(create_shift · update_shift · review_shift)만 같은 직원·같은 영업일 일정을
-- 거부했다(ADR-0014). 이제 DB 가 모든 행에 대해 강제한다. 예외로 두는 행은 없다.
--
-- 중복이 있는 DB 에서는 아무것도 바꾸지 않고 중단한다.
--   - 행을 지우거나 고치지 않는다. 어느 행을 남길지는 사람이 정한다.
--   - 오류에는 중복 묶음 수만 담는다. CREATE UNIQUE INDEX 의 기본 오류는 중복된 키 값을
--     로그에 남기므로, 그 전에 직접 세어 중단한다.
--   - 검사와 인덱스 생성을 한 문장(DO 블록)에 넣었다. 실행 방식과 무관하게 전부 되거나 전부 안 된다.
--   - 중단되면 이 파일 뒤 순서의 마이그레이션도 적용되지 않는다. 그래서 사전 확인을 먼저 한다.
--
-- RPC 의 SHIFT_ALREADY_EXISTS 검사는 그대로 둔다. RPC 는 인덱스보다 먼저 검사해 같은 오류 코드를 낸다.
-- 다시 실행해도 결과가 같다.
-- ============================================================================

DO $$
DECLARE
  v_duplicate_groups integer;
BEGIN
  SELECT count(*) INTO v_duplicate_groups
  FROM (
    SELECT 1
    FROM public.shifts
    GROUP BY store_id, business_date, profile_id
    HAVING count(*) > 1
  ) AS dup;

  IF v_duplicate_groups > 0 THEN
    RAISE EXCEPTION 'SHIFT_DUPLICATES_EXIST: % duplicate (store, business date, staff) group(s) in public.shifts',
      v_duplicate_groups
      USING HINT = 'No row was changed. Resolve the duplicates first (docs/infra/supabase.md 2.4), then apply this migration again.';
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS uq_shifts_store_date_profile
    ON public.shifts (store_id, business_date, profile_id);
END;
$$;
