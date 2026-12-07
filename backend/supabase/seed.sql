-- ============================================================================
-- Bulkuk (벌컥) M1 Dev Environment Seed Data
-- Note: `supabase --workdir backend db push` does NOT apply seed.sql to prod.
--       Used exclusively for dev testing & local PostgreSQL verification.
-- ============================================================================

INSERT INTO public.stores (id, name, latitude, longitude, allowed_radius_m, timezone)
VALUES (
  '11111111-1111-1111-1111-111111111111',
  '벌컥(Bulkuk) 송리단길점',
  37.508420,
  127.108610,
  40,
  'Asia/Seoul'
)
ON CONFLICT (id) DO NOTHING;

-- Pre-created profiles (auth_user_id NULL until Kakao + 6-char invite code bind)
INSERT INTO public.profiles (id, store_id, name, role, is_active)
VALUES
  ('22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111111', '사장님(테스트)', 'OWNER', true),
  ('22222222-2222-2222-2222-222222222202', '11111111-1111-1111-1111-111111111111', '매니저(테스트)', 'MANAGER', true),
  ('22222222-2222-2222-2222-222222222203', '11111111-1111-1111-1111-111111111111', '주말크루(테스트)', 'CREW', true)
ON CONFLICT (id) DO NOTHING;

-- Pay profiles & initial terms (MANAGER / CREW only — OWNER excluded per ADR-0010)
INSERT INTO public.employee_pay_profiles (profile_id, store_id, employment_started_on)
VALUES
  ('22222222-2222-2222-2222-222222222202', '11111111-1111-1111-1111-111111111111', DATE '2026-11-01'),
  ('22222222-2222-2222-2222-222222222203', '11111111-1111-1111-1111-111111111111', DATE '2026-11-01')
ON CONFLICT (profile_id) DO NOTHING;

INSERT INTO public.employee_pay_terms (
  profile_id, store_id, effective_from, pay_type,
  hourly_wage, monthly_salary, rounding_unit, default_break_minutes
)
VALUES
  ('22222222-2222-2222-2222-222222222202', '11111111-1111-1111-1111-111111111111', DATE '2026-11-01', 'MONTHLY', NULL, 2800000, 10, 0),
  ('22222222-2222-2222-2222-222222222203', '11111111-1111-1111-1111-111111111111', DATE '2026-11-01', 'HOURLY', 12000, NULL, 10, 0)
ON CONFLICT (profile_id, effective_from) DO NOTHING;

-- Sample invite codes (randomized per seed initialization; Day-0 OWNER bootstrap has created_by = NULL)
DO $$
DECLARE
  v_store_id CONSTANT uuid := '11111111-1111-1111-1111-111111111111';
  v_owner_id CONSTANT uuid := '22222222-2222-2222-2222-222222222201';
  v_now timestamptz := now();
  v_target record;
  v_code char(6);
BEGIN
  -- Expire any legacy hardcoded seed codes if still unused
  UPDATE public.invite_codes
  SET expires_at = LEAST(expires_at, v_now)
  WHERE store_id = v_store_id
    AND used_at IS NULL
    AND code IN ('BLKOWN', 'BLKMGR', 'BLKCRW');

  -- Issue a fresh random 6-char code for each unlinked active seed profile lacking an active code
  FOR v_target IN
    SELECT p.id, p.role
    FROM public.profiles AS p
    WHERE p.store_id = v_store_id
      AND p.id IN (
        '22222222-2222-2222-2222-222222222201',
        '22222222-2222-2222-2222-222222222202',
        '22222222-2222-2222-2222-222222222203'
      )
      AND p.is_active = true
      AND p.auth_user_id IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.invite_codes AS ic
        WHERE ic.profile_id = p.id
          AND ic.used_at IS NULL
          AND ic.expires_at > v_now
      )
  LOOP
    v_code := public._generate_invite_code();
    INSERT INTO public.invite_codes (store_id, profile_id, code, expires_at, created_by)
    VALUES (
      v_store_id,
      v_target.id,
      v_code,
      v_now + interval '7 days',
      CASE WHEN v_target.role = 'OWNER' THEN NULL ELSE v_owner_id END
    );
  END LOOP;
END;
$$;

-- Sample recipes (4 signature draft beer pours + 1 food item)
INSERT INTO public.recipes (id, store_id, category, name, ingredients, description, display_order, created_by, updated_by)
VALUES
  (
    '33333333-3333-3333-3333-333333333301',
    '11111111-1111-1111-1111-111111111111',
    'DRINK',
    '생맥주 - 퍼펙트',
    '[{"name": "전용 칠링 잔", "amount": "1잔"}, {"name": "생맥주", "amount": "7:3 비율"}]'::jsonb,
    '잔을 45도로 기울여 맥주를 부드럽게 채운 뒤 마지막 30%를 크리미한 거품으로 마무리합니다.',
    1,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  ),
  (
    '33333333-3333-3333-3333-333333333302',
    '11111111-1111-1111-1111-111111111111',
    'DRINK',
    '생맥주 - 클래식',
    '[{"name": "전용 칠링 잔", "amount": "1잔"}]'::jsonb,
    '탄산감을 살려 청량하게 따르는 기본 스타일입니다.',
    2,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  ),
  (
    '33333333-3333-3333-3333-333333333303',
    '11111111-1111-1111-1111-111111111111',
    'DRINK',
    '생맥주 - 퓨어',
    '[{"name": "전용 칠링 잔", "amount": "1잔"}]'::jsonb,
    '거품을 최소화하고 맥주 본연의 깔끔한 목넘김을 강조해 따릅니다.',
    3,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  ),
  (
    '33333333-3333-3333-3333-333333333304',
    '11111111-1111-1111-1111-111111111111',
    'DRINK',
    '생맥주 - 밀코',
    '[{"name": "전용 칠링 잔", "amount": "1잔"}]'::jsonb,
    '조밀하고 달콤한 거품으로 잔을 가득 채워 한 번에 마시는 체코식 밀코 푸어링입니다.',
    4,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  ),
  (
    '33333333-3333-3333-3333-333333333305',
    '11111111-1111-1111-1111-111111111111',
    'FOOD',
    '명란 구이',
    '[{"name": "저염 명란", "amount": "2줄"}, {"name": "오이 슬라이스", "amount": "6조각"}, {"name": "마요네즈", "amount": "1스푼"}]'::jsonb,
    '겉면만 노릇하게 구워 한입 크기로 썰고 오이·마요네즈와 함께 플레이팅합니다.',
    1,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  )
ON CONFLICT (id) DO NOTHING;

-- Sample open/close manuals
INSERT INTO public.operation_manuals (id, store_id, phase, title, description, is_required, display_order, created_by, updated_by)
VALUES
  (
    '44444444-4444-4444-4444-444444444401',
    '11111111-1111-1111-1111-111111111111',
    'OPEN',
    '탄산(CO2) 메인 밸브 개방 및 압력 게이지 확인',
    '게이지 정상 압력 구간 진입 여부를 확인하고 누출 소리가 없는지 점검합니다.',
    true,
    1,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  ),
  (
    '44444444-4444-4444-4444-444444444402',
    '11111111-1111-1111-1111-111111111111',
    'OPEN',
    '생맥주 냉각기 온도 확인 및 잔 칠링 준비',
    '냉각기 온도 정상 여부 확인 후 잔 칠링 냉장고를 점검합니다.',
    false,
    2,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  ),
  (
    '44444444-4444-4444-4444-444444444403',
    '11111111-1111-1111-1111-111111111111',
    'CLOSE',
    '탄산(CO2) 메인 밸브 잠금 확인',
    '마감 시 반드시 메인 밸브를 완전히 잠그고 잠금 상태를 재확인합니다.',
    true,
    1,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  ),
  (
    '44444444-4444-4444-4444-444444444404',
    '11111111-1111-1111-1111-111111111111',
    'CLOSE',
    '생맥주 타워 노즐 및 드립 트레이 세척',
    '미온수로 노즐과 드립 트레이를 깨끗하게 세척합니다.',
    true,
    2,
    '22222222-2222-2222-2222-222222222201',
    '22222222-2222-2222-2222-222222222201'
  )
ON CONFLICT (id) DO NOTHING;

-- Sample supply request
INSERT INTO public.supply_requests (id, store_id, item_name, quantity_note, urgency, status, requested_by)
VALUES (
  '55555555-5555-5555-5555-555555555501',
  '11111111-1111-1111-1111-111111111111',
  '키친타월',
  '2팩',
  'NORMAL',
  'NEEDED',
  '22222222-2222-2222-2222-222222222202'
)
ON CONFLICT (id) DO NOTHING;
