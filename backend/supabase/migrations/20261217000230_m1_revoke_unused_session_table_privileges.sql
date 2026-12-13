-- ============================================================================
-- Bulkuk (벌컥) M1 로그인 세션의 쓰지 않는 테이블 권한 회수 (PostgreSQL 17)
-- GitHub Issue #47: CI 부트스트랩에 Supabase 기본 권한을 넣고 남은 권한을 읽어 찾은 것
--
-- Supabase 기본 권한은 새 테이블마다 authenticated 에 ALL 을 준다. 기존 마이그레이션은
-- 서버 전용 테이블 9개에서 INSERT · UPDATE · DELETE · TRUNCATE 만 회수했다. 그래서 다음이 남아 있었다.
--   - 세션이 직접 쓰는 테이블 5개(stores · support_inquiries · recipes · operation_manuals ·
--     supply_requests)의 TRUNCATE. TRUNCATE 는 RLS 정책을 거치지 않는다.
--   - 15개 테이블 전체의 REFERENCES · TRIGGER.
-- 앱은 PostgREST 로만 접속하고 PostgREST 에는 TRUNCATE 요청이 없어서 지금 열려 있는 경로는 아니다.
-- 그래도 로그인 세션에 필요 없는 권한이므로 회수한다. SELECT · INSERT · UPDATE · DELETE 는 그대로
-- 두며, 어느 행을 읽고 쓰는지는 지금처럼 RLS 정책이 정한다.
-- anon 은 이미 15개 테이블 모두 권한이 없지만 같은 문장에 넣어 다시 실행해도 결과가 같게 한다.
-- ============================================================================

REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
