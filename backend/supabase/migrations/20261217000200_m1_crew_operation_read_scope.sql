-- ============================================================================
-- Bulkuk (벌컥) M1 크루의 영업일 조회 범위를 오늘 또는 열려 있는 영업일로 한정 (PostgreSQL 17)
-- GitHub Issue #47 · ADR-0023
--
-- 이전 can_crew_read_operation 은 오픈 권한 배정(is_open_shift)의 날짜를 보지 않았다.
-- 배정이 하나라도 있으면 그 배정 영업일의 직전 마감 행(전달사항·체크리스트)을 열어 주었다.
--   - 다음 주 배정만 있는 크루도 지금 가장 최근 마감 행을 읽었다.
--   - 지난 배정도 계속 유효해서, 그 배정 영업일의 직전 마감 행을 계속 읽었다.
--
-- 이제 다음 두 경우의 배정만 인정한다.
--   1. 배정 영업일이 오늘 영업일(kst_business_date(now()), 06:00 KST 경계)이다.
--   2. 배정 영업일이 지금 열려 있는(OPENED) 영업일이다. 마감하지 못한 채 06:00 을 넘긴 날의
--      오픈 권한 크루가 그 영업일 행을 계속 읽을 수 있게 한다.
-- 인정된 배정이 열어 주는 행은 이전과 같다. 그 영업일의 영업 중(OPENED) 행과 그 영업일
-- 직전의 마감(CLOSED) 행이다. 미근무 처리(is_absent)된 배정은 이전처럼 제외한다.
--
-- 시그니처·SECURITY DEFINER·STABLE·search_path·실행 권한은 그대로다. daily_operations_select
-- 정책은 이 함수를 부르므로 정책을 다시 만들지 않는다.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_crew_read_operation(
  p_store_id uuid,
  p_business_date date,
  p_status public.operation_status
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.shifts AS s
    WHERE s.store_id = p_store_id
      AND s.profile_id = public.current_profile_id()
      AND s.is_open_shift = true
      AND s.is_absent = false
      AND (
        s.business_date = public.kst_business_date(now())
        OR EXISTS (
          SELECT 1
          FROM public.daily_operations AS open_op
          WHERE open_op.store_id = s.store_id
            AND open_op.business_date = s.business_date
            AND open_op.status = 'OPENED'
        )
      )
      AND (
        (p_business_date = s.business_date AND p_status = 'OPENED')
        OR (
          p_status = 'CLOSED'
          AND p_business_date = (
            SELECT MAX(prev_op.business_date)
            FROM public.daily_operations AS prev_op
            WHERE prev_op.store_id = s.store_id
              AND prev_op.status = 'CLOSED'
              AND prev_op.business_date < s.business_date
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_crew_read_operation(uuid, date, public.operation_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_crew_read_operation(uuid, date, public.operation_status) TO authenticated;
