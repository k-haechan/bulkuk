-- ============================================================================
-- 초대 코드 연결의 만료 판정을 매장 잠금 뒤 실제 시각으로 (GitHub Issue #53)
-- ============================================================================
-- 배경
--   redeem_invite_code 는 매장 잠금을 얻은 뒤 코드를 다시 읽어 expires_at 을 now() 와
--   비교했다. now() 는 트랜잭션 시작 시각이다. 재발급(reissue_invite_code)과 퇴사 처리
--   (deactivate_staff)는 옛 미사용 코드의 expires_at 을 자기 now() 로 당긴다.
--   연결 요청의 트랜잭션이 먼저 시작되고 재발급이 매장 잠금을 먼저 잡아 커밋하면,
--   당겨진 expires_at 이 연결 요청의 now() 보다 늦어 재발급으로 만료된 옛 코드로 연결된다.
--
-- 해결
--   잠금 뒤 만료 비교만 clock_timestamp() 로 바꾼다. 매장 잠금을 얻은 시각은 앞서 커밋한
--   재발급·퇴사의 now() 보다 항상 늦다. used_at 기록은 이전처럼 now() 를 쓴다.
--   함수 본문은 20261209000100 정의를 그대로 옮기고 이 비교만 바꿨다.
--   실행 권한은 이전 정의와 같다(authenticated, service_role 만 EXECUTE).
--   lookup_invite_code 는 잠금 없이 읽는 미리보기라 바꾸지 않는다. 재발급과 겹친 호출이
--   found = true 를 돌려줘도 재발급 전에 읽은 결과와 구별되지 않는다.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.redeem_invite_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_now timestamptz := now();
  v_clean_code text;
  v_store_id uuid;
  v_invite public.invite_codes%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_remaining integer;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  v_clean_code := upper(trim(COALESCE(p_code, '')));
  IF char_length(v_clean_code) <> 6 THEN
    RAISE EXCEPTION 'INVALID_INVITE_CODE';
  END IF;

  -- 한도 검사(계정 행 잠금)는 매장 잠금보다 먼저 한다.
  PERFORM public._invite_attempt_guard(v_uid, false);

  IF EXISTS (SELECT 1 FROM public.profiles WHERE auth_user_id = v_uid) THEN
    RAISE EXCEPTION 'AUTH_USER_ALREADY_LINKED';
  END IF;

  -- 잠금 없이 읽어 매장만 알아낸다. 코드 행 잠금은 매장·프로필 잠금 뒤에 잡는다.
  SELECT ic.store_id
  INTO v_store_id
  FROM public.invite_codes AS ic
  WHERE ic.code = v_clean_code;

  IF NOT FOUND THEN
    v_remaining := public._invite_attempt_guard(v_uid, true);
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_OR_EXPIRED_INVITE_CODE',
      'remaining_attempts', v_remaining
    );
  END IF;

  PERFORM public._lock_store(v_store_id);

  -- 초대 코드를 바꾸는 쓰기는 모두 매장 잠금 안에서 일어나므로, 이 시점의 값이 확정 값이다.
  -- 잠금을 기다리는 동안 커밋한 재발급·퇴사는 옛 코드의 expires_at 을 자기 now() 로 당기고,
  -- 그 시각은 이 트랜잭션의 now() 보다 늦을 수 있다. 그래서 잠금을 얻은 뒤의 실제 시각과 비교한다.
  SELECT *
  INTO v_invite
  FROM public.invite_codes
  WHERE code = v_clean_code
    AND store_id = v_store_id;

  IF NOT FOUND OR v_invite.used_at IS NOT NULL OR v_invite.expires_at <= clock_timestamp() THEN
    v_remaining := public._invite_attempt_guard(v_uid, true);
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_OR_EXPIRED_INVITE_CODE',
      'remaining_attempts', v_remaining
    );
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_invite.profile_id
    AND store_id = v_invite.store_id
  FOR UPDATE;

  IF NOT FOUND OR v_profile.is_active = false THEN
    RAISE EXCEPTION 'INACTIVE_PROFILE';
  END IF;

  IF v_profile.auth_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'PROFILE_ALREADY_LINKED';
  END IF;

  PERFORM 1 FROM public.invite_codes WHERE id = v_invite.id FOR UPDATE;

  UPDATE public.profiles
  SET auth_user_id = v_uid
  WHERE id = v_profile.id;

  UPDATE public.invite_codes
  SET used_at = v_now
  WHERE id = v_invite.id;

  DELETE FROM public.invite_code_attempts WHERE auth_user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'profile_id', v_profile.id,
    'store_id', v_profile.store_id,
    'name', v_profile.name,
    'role', v_profile.role
  );
END;
$$;

-- 실행 권한 (20261209000100 과 같게 다시 적는다)
REVOKE ALL ON FUNCTION public.redeem_invite_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invite_code(text) TO authenticated, service_role;
