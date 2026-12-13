## 요약
<!-- 이번 PR의 목표와 대상 마일스톤/Phase를 1~3줄로 요약합니다. -->
<!-- 관련 이슈: Closes #N (또는 Refs #N) -->

## 주요 변경 사항
-

## 통과 조건 체크리스트 (Merge Gate)

> 해당 없는 항목은 `[x]` 체크 후 `(해당 없음)`을 덧붙여 주세요.

### 1. 자동 검증 (CI · 빌드 · 테스트)
- [ ] `npm --prefix frontend run typecheck` 통과 (`any` 남용 없음)
- [ ] `npm --prefix frontend run lint` 통과 (에러 0, 경고 0)
- [ ] `npm --prefix frontend run test` 통과 (신규/변경 로직 단위 테스트 포함)
- [ ] `npm --prefix frontend run build` 및 필요 시 `npm --prefix frontend run cf:build` 통과
- [ ] GitHub Actions(`frontend-verify`, `db-verify`) 및 Preview 체크 전체 통과

### 2. 보안 · 권한 · PII 격리
- [ ] 시크릿 키·토큰·웹훅 URL·실운영 개인정보 미커밋 확인
- [ ] 역할(`OWNER` / `MANAGER` / `CREW`) 및 퇴사자(`is_active = false`) 차단을 서버(Server Action / Route Handler / `proxy.ts`)와 DB RLS로 이중 강제
- [ ] `profiles` PII 0% 유지 및 화면에 미사용인 민감정보(`phone`, `bank_account`, 급여 등)가 클라이언트 RSC payload·응답·디스코드 알림으로 노출되지 않음
- [ ] `/api/*` Route Handler가 `proxy.ts` 페이지 리다이렉트에 가로채이지 않고 JSON 401/403 또는 전용 토큰으로 자체 검증
- [ ] DB 스키마·RLS·RPC 변경 시 모두 `backend/supabase/migrations/*.sql`로 커밋하고 모든 도메인 테이블에 RLS 적용 (`backend/supabase/tests/` 회귀 검증 포함)

### 3. 도메인 규칙 · UX · 장애 비차단
- [ ] 시간 기록은 클라이언트 시계가 아닌 서버 시각(`now()`) 기준이며, 자정 경과 기록도 오전 06:00 KST `business_date` 1건에 귀속
- [ ] 외부 연동(디스코드 `after()` 알림, Gemini API 등) 장애·지연·429 시에도 핵심 매장 흐름이 차단되지 않음
- [ ] `DESIGN.md` 다크 팔레트(`#151715` / `#20221F` / `#F7BA55`), 모바일 세로 PWA 우선 UX 및 도메인 표준 용어(`출퇴근 체크`, `근무표`, `오픈 권한`/`오픈 담당` 구분, `대타·근무 변경`) 준수
- [ ] 현재 마일스톤/Phase 범위를 넘는 기능 임의 선구현 없음

### 4. 문서 · 인프라 · 이슈 동기화
- [ ] 관련 GitHub Issue 연결(`Closes #N` / `Refs #N`) 및 이슈 체크리스트 갱신 (Phase 단위 완료 시 `docs/plan.md` 상태 표 동기화)
- [ ] 스키마·요구사항·아키텍처·봇·인프라 설정 변경 시 해당 문서(`prd.md`, `trd.md`, `docs/adr/`, `docs/bots/`, `docs/infra/`) 동기화 완료

## 참고
<!-- 배포 주의사항, dev 환경 수동 QA 포인트, 후속 이슈 등이 있으면 작성합니다. -->
