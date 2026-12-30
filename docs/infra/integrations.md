# 외부 연동 및 CI/CD 설정 가이드 (GitHub Actions · Kakao · Discord · CodeRabbit)

이 문서는 Cloudflare Workers와 Supabase를 연결하고 실서비스 운영을 뒷받침하는 **GitHub Actions CI/CD & Cron, Kakao Developers OAuth, Discord 관리자 관제실(Layer 1 Webhook), CodeRabbit PR 자동 리뷰**의 설정·운영 절차를 정리합니다.

---

## 1. GitHub Actions CI/CD 및 스케줄 배치

### 1.1 워크플로우 4종 현황 (`.github/workflows/`)

| 워크플로우 파일 | 트리거 | 동시성 제어 | 수행 작업 |
| :--- | :--- | :--- | :--- |
| [`ci.yml`](../../.github/workflows/ci.yml) | `pull_request` / `push` (`main`, `dev`) | `ci-${{ github.ref }}` (진행 중 취소) | `frontend-verify`: Node 22 · `frontend/`에서 `npm ci` → `typecheck` → `lint` → `test` → `build` / `db-verify`: PostgreSQL 17 서비스 컨테이너에서 `bash backend/supabase/tests/run_db_tests.sh`(마이그레이션 적용 + SQL 회귀·동시성·권한 테스트) |
| [`deploy-dev.yml`](../../.github/workflows/deploy-dev.yml) | `push` (`dev`, `backend/supabase/migrations/**` 등 변경 시) · `workflow_dispatch` | `supabase-db-push-dev` (취소 안 함) | Supabase CLI로 `dev` 프로젝트 `link` → `db push --remote --yes` |
| [`deploy-prod.yml`](../../.github/workflows/deploy-prod.yml) | `push` (`main`, `backend/supabase/migrations/**` 등 변경 시) · `workflow_dispatch` (잡은 `main`에서만 실행, 다른 브랜치는 건너뜀. `prod` Environment) | `supabase-db-push-prod` (취소 안 함) | Supabase CLI로 `prod` 프로젝트 `link` → `db push --remote --yes` |
| [`daily-maintenance-sync.yml`](../../.github/workflows/daily-maintenance-sync.yml) | `schedule` (`23 */4 * * *` UTC = **4시간마다, 하루 6번**) · `workflow_dispatch` | 기본 | `curl`로 `prod`·`dev` 앱의 `POST /api/cron/daily-sync`를 각각 호출 (`PROD_APP_URL`·`DEV_APP_URL`, `X-Cron-Secret`, 타임아웃 20초. 한쪽이 실패해도 다른 쪽은 호출) |

> **앱 배포와의 역할 분리:** Next.js 프론트엔드/서버 앱 배포는 GitHub Actions가 아니라 **Cloudflare Workers GitHub 연동**이 담당하며([`cloudflare.md`](cloudflare.md#2-cloudflare-대시보드--github-자동-배포-설정)), GitHub Actions는 **코드·DB 회귀 검증(`ci.yml`) · DB 마이그레이션(`deploy-*.yml`) · Keep-Alive/동기화(`daily-maintenance-sync.yml`)**에 집중합니다.

### 1.2 저장소 Secrets 및 운영 수칙
- 필수 Secrets 9종(저장소 7종 + `prod` Environment 2종) 목록은 [`README.md` 4.2절](README.md#42-github-actions-secrets-9종)을 참조합니다.
- **수동 검증 (`workflow_dispatch`):**
  - DB 마이그레이션 워크플로우나 Keep-Alive Cron을 즉시 검증해야 할 때는 GitHub → **Actions** 탭에서 대상 워크플로우를 선택해 `Run workflow`로 수동 실행합니다.
  - `deploy-prod.yml`은 잡 조건 `if: github.ref == 'refs/heads/main'`이 있어 `main`을 골랐을 때만 prod DB에 반영하고, 다른 브랜치를 고르면 잡을 건너뜁니다(skipped). 수동 실행은 고른 브랜치에 있는 워크플로우 파일을 쓰므로, 이 조건만으로는 조건이 없는 예전 브랜치나 이 파일을 고친 브랜치를 막지 못합니다. 그래서 잡은 `main`만 허용하는 `prod` Environment로 실행되고, prod 시크릿 2종(`SUPABASE_PROJECT_ID_PROD`, `SUPABASE_DB_PASSWORD_PROD`)은 그 Environment에만 둡니다. 2026-12-10에 이관을 마쳐 저장소 시크릿에는 이 2종이 없습니다(GitHub Issue #64). Environment를 다시 만들 때의 절차는 [`README.md` 4.2절](README.md#prod-environment-prod-db-배포-보호)을 따릅니다. `deploy-dev.yml`에는 브랜치 조건이 없어 고른 브랜치의 마이그레이션이 dev DB에 반영됩니다.
  - `daily-maintenance-sync.yml` 실행 후 `Keep-Alive (prod)`·`Keep-Alive (dev)` 두 작업 로그에 각각 `Keep-Alive response: {"ok":true,"mode":"keep_alive"}`가 출력되면 정상입니다.
- **장애 감지:** `daily-maintenance-sync.yml`이 실패하면 GitHub 계정 이메일로 알림이 발송됩니다. 연속 실패 시 실패한 작업의 앱 주소(`PROD_APP_URL` 또는 `DEV_APP_URL`) 응답 상태와 비밀값 일치 여부(GitHub `CRON_SECRET` ↔ Cloudflare `bulkuk-prod`의 `CRON_SECRET`, GitHub `DEV_CRON_SECRET` ↔ Cloudflare `bulkuk-dev`의 `CRON_SECRET`)를 우선 확인합니다. 공개 저장소에 60일 동안 커밋이 없으면 GitHub이 이 워크플로를 꺼 버려 실패 메일도 오지 않습니다. 이때 확인할 것은 [`supabase.md` 5절](supabase.md#5-무료-플랜-7일-휴면-방지-keep-alive)에 있습니다.

### 1.3 브랜치 보호 (머지 필수 체크)
`main`과 `dev`에는 GitHub 브랜치 보호 규칙이 걸려 있어, 아래 체크가 통과해야 PR을 머지할 수 있습니다.

| 필수 체크 | 출처 | 뜻 |
| :--- | :--- | :--- |
| `frontend-verify` | GitHub Actions ([`ci.yml`](../../.github/workflows/ci.yml)) | 타입 검사 · ESLint · 단위 테스트 · 빌드 통과 |
| `db-verify` | GitHub Actions ([`ci.yml`](../../.github/workflows/ci.yml)) | 마이그레이션 적용 + SQL 회귀 테스트 통과 |
| `CodeRabbit` | CodeRabbit GitHub App ([4절](#4-coderabbit-pr-자동-리뷰)) | 리뷰가 끝났음. 지적 사항 유무와는 무관 |

- **최신 브랜치 강제 없음:** 대상 브랜치의 최신 커밋을 반영하지 않은 PR도 머지할 수 있습니다(`strict: false`).
- **강제 푸시·브랜치 삭제 차단:** 보호 규칙의 기본값에 따라 `main`·`dev`에 대한 강제 푸시와 브랜치 삭제가 막힙니다.
- **관리자 우회 허용:** 저장소 관리자는 체크가 통과하지 않아도 머지할 수 있습니다(`enforce_admins: false`). 외부 서비스 장애로 체크가 올라오지 않을 때 쓰는 비상 수단이며, 평소에는 쓰지 않습니다.
- **필수 체크는 이름으로 맞춥니다.** 한 번도 보고된 적 없는 이름을 걸면 열려 있는 모든 PR이 대기 상태로 멈춥니다. 새 체크를 필수로 걸 때는 실제 PR에서 그 이름의 체크가 올라온 것을 먼저 확인합니다. `CodeRabbit`은 2026-12-14에 PR #95에서 확인한 뒤 추가했습니다.
- **`.coderabbit.yaml`이 없는 오래된 브랜치:** CodeRabbit은 PR 브랜치의 설정 파일을 쓰므로, 이 파일이 들어오기 전에 만든 브랜치의 `dev` 대상 PR은 리뷰가 실행되지 않아 `CodeRabbit` 체크가 대기 상태로 남을 수 있습니다. `dev`를 브랜치에 반영한 뒤 `@coderabbitai review` 댓글로 리뷰를 실행합니다.
- **규칙 확인·변경:** GitHub → **Settings → Branches**에서 하거나 아래 명령으로 확인합니다.
  ```bash
  gh api repos/k-haechan/bulkuk/branches/dev/protection/required_status_checks
  gh api repos/k-haechan/bulkuk/branches/main/protection/required_status_checks
  ```

---

## 2. Kakao Developers (OAuth 인증)

국내 매장 크루의 로그인 진입 장벽을 없애기 위해 Supabase Auth의 **Kakao OAuth** 제공자를 사용합니다.

### 2.1 앱 구성 및 개인 개발자 비즈 앱 전환
1. **Kakao Developers** 콘솔에서 ‘벌컥(Bulkuk)’ 앱을 생성합니다.
2. **개인 개발자 비즈 앱 전환:** Supabase Auth는 사용자 식별을 위해 이메일 클레임이 필요하므로, [비즈 앱] 메뉴에서 개인 개발자 비즈 앱으로 전환합니다(사업자등록증 없이 전환 가능).
3. **동의항목 설정:** [카카오 로그인 → 동의항목]에서 아래 **3개 항목을 모두 활성화**합니다(`사용 안 함` 항목이 남아 있으면 로그인 시 **`KOE205`** 오류 발생).
   - **카카오계정(이메일) (`account_email`):** **필수 동의** *(개인 개발자 비즈 앱 전환 필요)*
   - **닉네임 (`profile_nickname`):** 선택 동의 또는 필수 동의
   - **프로필 사진 (`profile_image`):** 선택 동의 또는 필수 동의
   - > **트러블슈팅 (`KOE205` — 잘못된 요청):** Supabase Auth의 Kakao Provider는 OAuth 인가 요청 시 항상 `scope=account_email profile_image profile_nickname` 3종을 기본 포함해 전송합니다(클라이언트 `scopes` 옵션으로 기본 스코프를 제거할 수 없음). 이 중 하나라도 Kakao Developers 동의항목에서 비활성화되어 있으면 카카오가 즉시 `KOE205`를 반환합니다.
4. **보안 설정:** [카카오 로그인 → 보안]에서 **Client Secret**을 생성하고 활성화합니다.

### 2.2 Redirect URI 및 플랫폼 설정
- [카카오 로그인] 상태를 **활성화(ON)**로 전환합니다.
- **Redirect URI 등록:** Supabase Auth Callback URI를 등록합니다.
  - `dev` Supabase 프로젝트: `https://<dev-project-ref>.supabase.co/auth/v1/callback`
  - `prod` Supabase 프로젝트: `https://<prod-project-ref>.supabase.co/auth/v1/callback`
- **인증 흐름 요약:**
  ```text
  사용자 (/auth) -> Kakao OAuth 로그인 -> Supabase Auth (/auth/v1/callback)
    -> Next.js 앱 (GET /auth/callback) -> 세션 교환(exchangeCodeForSession)
    -> profiles 매핑 확인: 미바인딩 시 /auth?step=invite | 퇴사자 /auth/inactive | 재직자 홈(/)
  ```
- **소유권 무중단 이관:** 선물 시점에 Kakao Developers → **[팀 관리]**에서 친구 계정을 초대해 **`Owner`** 권한을 이양하고, 개발자는 **`Editor`**로 잔류합니다. REST API Key, Client Secret, Redirect URI는 변경되지 않습니다.

---

## 3. Discord 관리자 관제실 (Layer 1 Webhook)

디스코드 서버는 **`OWNER` + `MANAGER` + `DEVELOPER` 전용 관리자 관제실**로 운영합니다(`CREW` 미참여, 앱 전용).  
M1에서는 별도 상시 봇 호스팅 없이 **월 0원 Layer 1 Webhook**으로 알림을 발송합니다([ADR-0005](../adr/0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md)).

### 3.1 채널 분리 구성 (운영 3개 + `DEV 테스트` 3개)

실운영 관제실 채널이 개발 테스트 메시지로 오염되지 않도록 **동일 서버 내 테스트 카테고리(`DEV 테스트`)를 분리**해 별도 Webhook을 발급합니다.

| 역할 영역 | 운영 채널 (`prod`) | 테스트 채널 (`dev`) | Cloudflare Secret 키 | 주요 알림 이벤트 (M1) |
| :--- | :--- | :--- | :--- | :--- |
| **근태·근무표** | `#출퇴근-근무표` | `DEV` 근태 테스트 채널 | `DISCORD_WEBHOOK_ATTENDANCE` | 출근/퇴근 체크, 관리자 근태 보정(`ADJUSTED`), 대타·변경 요청 및 결재 |
| **오픈·마감** | `#오픈-마감` | `DEV` 오픈·마감 테스트 채널 | `DISCORD_WEBHOOK_OPERATIONS` | 매장 오픈, 일일 마감(매뉴얼 확인 건수·미처리 필요 물품·내일 오픈 전달사항), 긴급 필요 물품 등록 |
| **개발자 문의** | `#개발자-문의` | `DEV` 문의 테스트 채널 | `DISCORD_WEBHOOK_SUPPORT` | 문의 접수(`BUG`/`FEATURE`/`HOWTO`/`URGENT`), 앱 상세 링크 `/support/<id>` (`URGENT` 시 개발자 멘션). 링크 호스트는 `NEXT_PUBLIC_APP_URL`로만 결정 |

### 3.2 Webhook 발급 및 개발자 멘션 ID 확인
1. 각 채널 → **채널 편집 → 연동(Integrations) → 웹후크(Webhooks) → 새 웹후크** 생성 후 URL을 복사합니다.
2. 복사한 URL은 절대 Git이나 문서에 남기지 않고 즉시 **Cloudflare Workers Secrets**(`bulkuk-dev` / `bulkuk-prod`)에 등록합니다.
3. **`DISCORD_DEVELOPER_USER_ID` 확인:** 디스코드 설정 → 고급 → **개발자 모드** 활성화 → 개발자 프로필 우클릭 → **사용자 ID 복사** → Cloudflare 환경 변수에 등록합니다. 값은 숫자로만 된 사용자 ID여야 합니다(`<@...>` 형태나 역할 ID를 넣으면 멘션 없이 알림만 발송됩니다).

### 3.3 보안 · 장애 격리 · 이관 원칙
- **PII 전송 금지:** 앱은 직원의 시급·월급여액·계좌번호·연락처·JWT·환경변수 시크릿을 저장된 필드에서 읽어 채널에 싣지 않습니다. 예외는 사람이 직접 적는 문구입니다. 문의 본문·보정 사유·대타 사유·마감 전달사항은 가리지 않고 실리므로 거기에 적힌 내용은 채널에 올라갑니다. 이 문구에 연락처·계좌·급여를 적지 않도록 안내합니다([ADR-0029](../adr/0029-디스코드-알림-자유-문구-현행-유지.md)).
- **입력 텍스트 멘션 차단:** 모든 Webhook 발송은 `allowed_mentions: { "parse": [] }`로 멘션 파싱을 끄고, `URGENT` 문의의 `DISCORD_DEVELOPER_USER_ID` 한 명만 `users`로 허용합니다. 직원이 입력한 `@everyone`·역할 멘션은 텍스트로만 표시됩니다.
- **비동기 장애 격리 (Non-Blocking):** 모든 발송은 서버 전용 모듈(`frontend/src/lib/discord/notify.ts`, `import "server-only"`)을 통해 DB 커밋 완료 후 Next.js `after()`(Cloudflare `ctx.waitUntil`) 내부에서 **최대 3초 타임아웃**으로 실행합니다. 디스코드 API 장애·429 Rate Limit 시에도 출퇴근·오픈·마감 저장은 정상 완료됩니다.
- **소유권 이관:** 선물 시점에 친구 계정을 벌컥 서버에 초대하고 **서버 소유권 이전(Transfer Ownership)**을 실행합니다(Webhook URL 무변경).
- **Layer 2 상주 AI 봇 (M1.5+):** Orca Bot / OpenClaw 연동 및 `POST /api/bot-query` 경량 CQRS 설정은 [`docs/bots/README.md`](../bots/README.md)를 참조합니다.

---

## 4. CodeRabbit (PR 자동 리뷰)

PR이 열리거나 새 커밋이 올라오면 CodeRabbit GitHub App이 변경 내용을 리뷰해 PR에 한국어 댓글을 남깁니다. GitHub Actions 워크플로우가 아니라 GitHub App이므로 저장소 Secret이나 API 키가 필요 없습니다.

### 4.1 설치와 요금
- **설치:** [coderabbit.ai](https://coderabbit.ai)에 저장소 소유자 GitHub 계정으로 로그인하고 CodeRabbit GitHub App을 설치합니다. 저장소 접근 범위는 **Only select repositories → `bulkuk`** 하나로 제한합니다.
- **설치 상태 (2026-12-14):** 설치했습니다. PR #95에서 `@coderabbitai review` 댓글로 리뷰가 실행되고 `CodeRabbit` 체크(앱 ID `347564`)가 올라오는 것을 확인했습니다.
- **앱 권한:** 설치 화면에서 코드 · 워크플로우 · PR · 이슈 · 체크 · 커밋 상태의 읽기·쓰기 권한을 요청합니다. 그래서 접근 범위를 이 저장소 하나로 제한합니다.
- **요금:** 공개 저장소의 PR 리뷰는 무료이고 별도 신청이 필요 없습니다. 결제 수단을 등록하거나 유료 플랜을 고르지 않습니다(제로 코스트 원칙).
- **무료 한도:** 개발자 1명당 시간당 리뷰 횟수에 한도가 있고, 한도를 넘으면 리뷰를 건너뜁니다. 스타가 10개 미만인 공개 저장소는 자동 리뷰 대신 수동 실행이 필요할 수 있습니다. 이때는 PR 댓글에 `@coderabbitai review`를 적습니다. 이 저장소는 2026-12-14 기준 스타가 10개 미만이라 여기에 해당할 수 있습니다.
- **저장소를 비공개로 바꾸면:** 공개 저장소 무료 조건이 적용되지 않습니다. 무료 플랜의 요금표 기준으로는 PR 요약만 제공될 수 있으므로, 공개 범위를 바꾸기 전에 CodeRabbit 요금표를 다시 확인하고 `CodeRabbit` 필수 체크를 유지할지 정합니다.

### 4.2 설정 파일 (`.coderabbit.yaml`)
저장소 최상위의 [`.coderabbit.yaml`](../../.coderabbit.yaml)이 리뷰 동작을 정합니다.

| 항목 | 값 | 이유 |
| :--- | :--- | :--- |
| `language` | `ko-KR` | 리뷰 댓글을 한국어로 받습니다. |
| `reviews.profile` | `chill` | 중요한 지적 위주로 받습니다. |
| `reviews.auto_review.base_branches` | `dev` | 기본 브랜치(`main`) 외에 피처 브랜치 PR이 향하는 `dev`도 리뷰합니다. 이 값이 없으면 `main` 대상 PR만 리뷰합니다. |
| `reviews.path_filters` | `frontend/package-lock.json`, `design/**` 제외 | 자동 생성 파일과 디자인 산출물은 리뷰하지 않습니다. |
| `reviews.path_instructions` | 마이그레이션 · `frontend/src` · 워크플로우 · 문서 | 경로별로 특히 확인할 규칙을 적습니다. |

- **리뷰 기준의 단일 원본은 [`AGENTS.md`](../../AGENTS.md)입니다.** CodeRabbit은 `AGENTS.md`와 `CLAUDE.md`를 기본으로 읽어 리뷰 기준으로 씁니다. 규칙을 바꿀 때는 `AGENTS.md`를 고치고, `.coderabbit.yaml`의 경로별 지침에는 그 경로에서 특히 볼 항목만 둡니다.
- **적용되는 설정 파일:** 저장소에 쓰기 권한이 있는 사람이 같은 저장소 브랜치에서 올린 PR은 그 PR 브랜치의 `.coderabbit.yaml`로 리뷰합니다. 포크에서 온 PR은 대상 브랜치의 파일로 리뷰합니다.

### 4.3 PR에서 쓰는 방법
- 리뷰를 다시 받으려면 PR 댓글에 `@coderabbitai review`를 적습니다.
- 지적이 맞지 않으면 그 댓글에 답글로 이유를 적습니다. CodeRabbit이 답하고, 이후 리뷰에 반영합니다.
- **머지 조건:** `CodeRabbit` 체크는 `main`·`dev`의 필수 체크입니다([1.3절](#13-브랜치-보호-머지-필수-체크)). 이 체크는 리뷰가 끝나면 통과하고, 지적 사항이 남아 있어도 통과합니다. 한도 초과나 건너뜀도 통과로 처리됩니다. 지적 사항을 반영했는지는 사람이 확인합니다.
- **체크가 올라오지 않을 때:** 앱이 삭제됐거나 서비스 장애로 `CodeRabbit` 체크가 보고되지 않으면 필수 체크가 대기 상태로 남습니다. 이때는 관리자 우회로 머지하거나 필수 체크에서 `CodeRabbit`을 뺍니다.
