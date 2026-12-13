-- ============================================================================
-- 매장 기본 근무 시간 (GitHub Issue #80)
-- ============================================================================
-- 배경
--   근무 일정 등록 화면이 출근·퇴근 시각을 슬라이더 하나로 받는다. 등록 화면을 열 때
--   슬라이더에 미리 놓을 시간을 평일과 주말(토·일)로 나눠 사장이 정할 수 있게 한다.
--
-- 값의 뜻
--   영업일 00:00(KST)부터 센 분. 17:00 = 1020, 23:00 = 1380, 익일 01:00 = 1500.
--   1440 이상이면 익일 새벽이다. 화면 슬라이더와 같은 규칙으로 제한한다:
--   30분 단위, 06:00(360) ~ 익일 06:00(1800), 출근 < 퇴근.
--
-- 범위
--   - 미리 놓는 시간일 뿐이다. 이미 등록된 근무 일정과 create_shift · update_shift 의
--     검사는 바뀌지 않는다.
--   - 기존 매장도 DEFAULT 로 평일 17:00~23:00, 주말 17:00~익일 01:00 을 받는다.
--   - 권한은 기존 stores RLS 를 그대로 쓴다. 같은 매장 재직자는 읽고
--     (stores_select_same_store), 사장만 고친다(stores_update_owner).
-- ============================================================================

ALTER TABLE public.stores
  ADD COLUMN weekday_shift_start_min integer NOT NULL DEFAULT 1020,
  ADD COLUMN weekday_shift_end_min integer NOT NULL DEFAULT 1380,
  ADD COLUMN weekend_shift_start_min integer NOT NULL DEFAULT 1020,
  ADD COLUMN weekend_shift_end_min integer NOT NULL DEFAULT 1500,
  ADD CONSTRAINT stores_weekday_shift_hours_valid CHECK (
    weekday_shift_start_min >= 360
    AND weekday_shift_end_min <= 1800
    AND weekday_shift_start_min < weekday_shift_end_min
    AND weekday_shift_start_min % 30 = 0
    AND weekday_shift_end_min % 30 = 0
  ),
  ADD CONSTRAINT stores_weekend_shift_hours_valid CHECK (
    weekend_shift_start_min >= 360
    AND weekend_shift_end_min <= 1800
    AND weekend_shift_start_min < weekend_shift_end_min
    AND weekend_shift_start_min % 30 = 0
    AND weekend_shift_end_min % 30 = 0
  );

COMMENT ON COLUMN public.stores.weekday_shift_start_min IS
  '평일(월~금) 기본 출근 예정 시각. 영업일 00:00 KST 부터 센 분(17:00 = 1020).';
COMMENT ON COLUMN public.stores.weekday_shift_end_min IS
  '평일(월~금) 기본 퇴근 예정 시각. 영업일 00:00 KST 부터 센 분. 1440 이상이면 익일 새벽.';
COMMENT ON COLUMN public.stores.weekend_shift_start_min IS
  '주말(토·일) 기본 출근 예정 시각. 영업일 00:00 KST 부터 센 분(17:00 = 1020).';
COMMENT ON COLUMN public.stores.weekend_shift_end_min IS
  '주말(토·일) 기본 퇴근 예정 시각. 영업일 00:00 KST 부터 센 분. 1440 이상이면 익일 새벽(01:00 = 1500).';
