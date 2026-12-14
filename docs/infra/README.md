# 벌컥(Bulkuk) 인프라 설정·운영 가이드 (`docs/infra/`)

이 디렉터리는 **‘벌컥(Bulkuk)’**의 클라우드 인프라와 외부 연동 파이프라인(Cloudflare Workers, Supabase, GitHub Actions, Kakao OAuth, Discord Webhook)의 **실제 구성·설정 절차·환경 변수 매트릭스·트러블슈팅**을 단일 원본(SSOT)으로 관리합니다.

---

## 1. 문서 역할 분리

중복 서술과 문서 간 불일치를 막기 위해 인프라 관련 문서는 아래 역할로 나눕니다.

| 영역 | 단일 원본 문서 | 다루는 내용 |
| :--- | :--- | :--- |
| **아키텍처·정책 (What / Policy)** | [`docs/context.md`](../context.md) | 전체 시스템 아키텍처, 기술 스택 선정 요약, RBAC/RLS 원칙, 소유권 이관 경계 |
| **설계 결정 근거 (Why / Alternatives)** | [`docs/adr/README.md`](../adr/README.md) | Cloudflare 채택([ADR-0001](../adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md)), 2단계 클라우드 환경·이관 경계([ADR-0002](../adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)), 디스코드 2계층·CQRS([ADR-0005](../adr/0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md)) |
| **인프라 설정·운영 (How / Config & Runbook)** | **`docs/infra/` (본 디렉터리)** | 대시보드 설정값, CLI·자동 배포 파이프라인, 환경 변수·Secrets 매트릭스, 실전 트러블슈팅 |
| **Layer 2 상주 AI 봇 (M1.5+)** | [`docs/bots/README.md`](../bots/README.md) | 5개 채널×봇 매핑, `POST /api/bot-query` CQRS 명세, Orca Bot / OpenClaw 세팅 |

> [!IMPORTANT]
> **시크릿·내부 식별자 비기재 원칙:** 이 디렉터리의 모든 문서에는 실제 시크릿 값, Supabase Project Ref, Cloudflare Account ID, DB 비밀번호, Webhook URL 원문, API 키를 절대 기록하지 않습니다. 변수 키 이름, 리소스 네이밍, 설정 경로와 절차만 유지합니다.

---

## 2. 문서 인덱스

| 문서 | 대상 범위 | 주요 내용 |
| :--- | :--- | :--- |
| **[`cloudflare.md`](cloudflare.md)** | Cloudflare Workers (`@opennextjs/cloudflare`) | `wrangler.jsonc` 해설, `bulkuk-dev`/`bulkuk-prod` GitHub 자동 배포, `keep_vars`·`next@16.4.6` 고정·`bulkuk-prod` preview builds 비활성화 트러블슈팅 |
| **[`supabase.md`](supabase.md)** | Supabase (PostgreSQL 17 · Auth · Storage) | 2단계 조직/프로젝트, `backend/supabase/migrations/` CLI 워크플로우, `seed.sql` 원칙, 비공개 Storage 버킷 3종, Auth URL 설정, Keep-Alive 및 소유권 이관 |
| **[`integrations.md`](integrations.md)** | GitHub Actions · Kakao OAuth · Discord Webhook · CodeRabbit | CI/CD·06:00 KST Cron 워크플로우 4종, 카카오 개인 개발자 비즈 앱 OAuth 설정, 디스코드 운영/DEV 채널 분리 및 Layer 1 Webhook 구성, CodeRabbit PR 자동 리뷰 설정 |
| **[`handover-data.md`](handover-data.md)** | 인계 전 `prod` 데이터 교체 | `prod` 현황 확인 쿼리(읽기 전용), Day-0 `OWNER` 부트스트랩 SQL 템플릿, 테스트 기록 초기화 순서, 자료 입력 순서, `dev` → `main` 릴리스 전 체크리스트 |

---

## 3. 2단계 클라우드 환경 (`dev` / `prod`) 토폴로지

로컬 Docker 기반 DB를 두지 않고 클라우드 `dev`/`prod` 2단계 환경으로 분리합니다([ADR-0002](../adr/0002-2단계-클라우드-환경-및-소유권-이관-경계.md)).

```mermaid
flowchart LR
    subgraph GitHub["GitHub Repository (bulkuk)"]
        devBranch["dev 브랜치"]
        mainBranch["main 브랜치"]
        cron["GitHub Actions Cron<br/>(매일 06:00 KST)"]
    end

    subgraph Dev["dev 환경 (개발·실기기 검증)"]
        cfDev["Cloudflare Worker<br/>bulkuk-dev"]
        sbDev["Supabase dev<br/>(개발자 개인 무료 조직)"]
        dcDev["Discord DEV 테스트 채널 3개"]
    end

    subgraph Prod["prod 환경 (실매장 운영)"]
        cfProd["Cloudflare Worker<br/>bulkuk-prod"]
        sbProd["Supabase prod<br/>(‘벌컥’ 전용 무료 조직)"]
        dcProd["Discord 운영 관제실 채널 3개"]
    end

    kakao["Kakao Developers<br/>(개인 개발자 비즈 앱)"]

    devBranch -->|"CF 자동 배포"| cfDev
    devBranch -->|"deploy-dev.yml db push"| sbDev
    mainBranch -->|"CF 자동 배포"| cfProd
    mainBranch -->|"deploy-prod.yml db push"| sbProd
    cron -->|"POST /api/cron/daily-sync"| cfProd
    cfDev --> sbDev
    cfDev -.->|"Non-Blocking after()"| dcDev
    cfProd --> sbProd
    cfProd -.->|"Non-Blocking after()"| dcProd
    kakao --> sbDev
    kakao --> sbProd
```

| 구분 | `dev` 환경 | `prod` 환경 | 소유권·관리 주체 |
| :--- | :--- | :--- | :--- |
| **Git 트리거 브랜치** | `dev` | `main` | 개발자(`DEVELOPER`) |
| **Cloudflare Worker** | `bulkuk-dev` (`wrangler.jsonc` `env.dev`) | `bulkuk-prod` (기본 환경, PR preview builds 비활성화) | 개발자(`DEVELOPER`, 추후 이관 가능) |
| **Supabase 프로젝트** | 개발자 개인 무료 조직 (`dev`) | ‘벌컥’ 전용 무료 조직 (`prod`) | `prod`: 친구(`OWNER`) 이관 · 개발자 `Developer` |
| **DB 스키마 배포** | `.github/workflows/deploy-dev.yml` | `.github/workflows/deploy-prod.yml` | GitHub Actions (`db push --remote --yes`) |
| **시드 데이터** | `backend/supabase/seed.sql` 수동 적용 | **미적용** (Day-0 `OWNER` 선물 부트스트랩 별도) | 환경별 엄격 분리 |
| **Kakao OAuth** | 개인 개발자 비즈 앱 (dev Callback 등록) | 개인 개발자 비즈 앱 (prod Callback 등록) | 친구(`OWNER`) 이관 · 개발자 `Editor` |
| **Discord 알림 채널** | `DEV 테스트` 채널 3개 Webhook | 운영 관제실 3개(`#출퇴근-근무표`, `#오픈-마감`, `#개발자-문의`) Webhook | 친구(`OWNER`) 이관 |

---

## 4. 통합 환경 변수 및 Secrets 매트릭스

### 4.1 Cloudflare Workers 런타임 변수 · Secrets (M1 기준 10종)

기준 템플릿은 [`frontend/.env.example`](../../frontend/.env.example)입니다. `bulkuk-dev`와 `bulkuk-prod`에 **반드시 환경별 값을 분리 등록**합니다.

| 변수 키 | 타입 / 노출 범위 | `dev` / `prod` 분리 | 용도 |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Plaintext (클라이언트 공개) | 환경별 Supabase URL | 브라우저·서버 `@supabase/ssr` 연결 대상 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Plaintext (클라이언트 공개) | 환경별 Anon Key | RLS 적용 일반 세션 요청 키 |
| `NEXT_PUBLIC_APP_URL` | Plaintext (클라이언트 공개 가능) | 환경별 앱 베이스 URL (`bulkuk-dev` / `bulkuk-prod` Worker 도메인, 로컬은 `http://localhost:3000`) | 앱 밖으로 나가는 절대 링크의 유일한 기준(`INQUIRY_CREATED` 디스코드 상세 링크). `http(s)` origin만 허용하며, 요청 헤더(`Host`/`X-Forwarded-Host`) 폴백은 없음. 미설정·오류 시 문의 저장은 정상 완료되고 링크만 상대 경로(`/support/<id>`)로 내려감 |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret (서버 전용)** | 환경별 Service Role Key | `createSupabaseAdminClient()`, 서버 전용 원자적 RPC·Keep-Alive |
| `SESSION_FORWARD_SECRET` | **Secret (서버 전용)** | 환경별 랜덤 문자열 (32자 이상, 예: `openssl rand -base64 48`. `SUPABASE_SERVICE_ROLE_KEY`와 다른 값) | `proxy.ts`가 확인한 세션을 페이지로 넘길 때 쓰는 HMAC 서명 키([ADR-0022](../adr/0022-세션-포워딩-전용-서명-키.md)). 서명에만 씀. **미설정·32자 미만·service role 키와 같은 값이면 포워딩이 꺼지고** 페이지가 세션을 직접 확인함(화면 이동이 느려질 뿐 로그인·권한 동작은 같음) |
| `CRON_SECRET` | **Secret (서버 전용)** | 환경별 랜덤 문자열 (`prod`는 GH Secret 일치) | `POST /api/cron/daily-sync`의 `X-Cron-Secret` 상수 시간 검증 |
| `DISCORD_WEBHOOK_ATTENDANCE` | **Secret (서버 전용)** | `dev` 테스트 / `prod` `#출퇴근-근무표` | 출퇴근 체크·보정·대타 요청/결재 알림 |
| `DISCORD_WEBHOOK_OPERATIONS` | **Secret (서버 전용)** | `dev` 테스트 / `prod` `#오픈-마감` | 매장 오픈·마감·긴급 필요 물품 알림 |
| `DISCORD_WEBHOOK_SUPPORT` | **Secret (서버 전용)** | `dev` 테스트 / `prod` `#개발자-문의` | 앱 내 개발자 문의 접수 알림 |
| `DISCORD_DEVELOPER_USER_ID` | Plaintext 또는 Secret (서버 전용) | 공통 또는 환경별 | `URGENT` 개발자 문의 시 `<@USER_ID>` 멘션 대상 |
| `BOT_QUERY_TOKEN_ATTENDANCE` | **Secret (서버 전용)** · M1.5 선택 | 환경별 랜덤 문자열 (32자 이상) | `POST /api/bot-query`의 `ATTENDANCE` 스코프(`벌컥 근태봇`) 토큰 |
| `BOT_QUERY_TOKEN_OPERATIONS` | **Secret (서버 전용)** · M1.5 선택 | 환경별 랜덤 문자열 (32자 이상) | `OPERATIONS` 스코프(`벌컥 운영봇`) 토큰 |
| `BOT_QUERY_TOKEN_SUPPORT` | **Secret (서버 전용)** · M1.5 선택 | 환경별 랜덤 문자열 (32자 이상) | `SUPPORT` 스코프(`벌컥 서포트봇`) 토큰 |
| `BOT_QUERY_STORE_ID` | Plaintext 또는 Secret (서버 전용) · M1.5 선택 | 환경별 `stores.id` (UUID) | 봇 조회를 묶을 매장. 없거나 형식이 틀리면 `/api/bot-query`가 `503`으로 닫힘 |

> **향후 마일스톤 예약 Secrets (M1 미등록):**
> - **M1.5 Bot Add-on:** 위 표의 `BOT_QUERY_*` 4종은 상주 AI 봇을 연결할 때만 등록합니다. 등록하지 않으면 `/api/bot-query`는 `503`으로 닫혀 있고 앱의 다른 기능에는 영향이 없습니다. 세 토큰은 서로 달라야 하며, 봇 호스트에는 해당 봇의 토큰 1개만 둡니다([`docs/bots/README.md` 4절](../bots/README.md#4-orca-bot--openclaw-세팅-체크리스트-m15)).
> - **M3 발주·매입:** `DISCORD_WEBHOOK_ORDERS`, `BOT_QUERY_TOKEN_ORDERS` *(선택: `DISCORD_BOT_*_TOKEN`, `DISCORD_BOT_*_PUBLIC_KEY`)*
> - **M4 경영·세무:** `DISCORD_WEBHOOK_TAX`, `GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`

### 4.2 GitHub Actions Secrets (7종)

GitHub Repository Settings에 등록합니다. 5종은 저장소 시크릿(**Secrets and variables → Actions**)이고, prod DB에 닿는 2종은 `prod` Environment 시크릿(**Environments → prod**)입니다.

| Secret 키 | 위치 | 사용 워크플로우 | 용도 |
| :--- | :--- | :--- | :--- |
| `SUPABASE_ACCESS_TOKEN` | 저장소 | `deploy-dev.yml`, `deploy-prod.yml` | Supabase CLI 인증용 Personal Access Token |
| `SUPABASE_PROJECT_ID_DEV` | 저장소 | `deploy-dev.yml` | Supabase `dev` 프로젝트 Ref |
| `SUPABASE_DB_PASSWORD_DEV` | 저장소 | `deploy-dev.yml` | Supabase `dev` DB 비밀번호 (`link` / `db push`) |
| `SUPABASE_PROJECT_ID_PROD` | **`prod` Environment** | `deploy-prod.yml` | Supabase `prod` 프로젝트 Ref |
| `SUPABASE_DB_PASSWORD_PROD` | **`prod` Environment** | `deploy-prod.yml` | Supabase `prod` DB 비밀번호 (`link` / `db push`) |
| `CRON_SECRET` | 저장소 | `daily-maintenance-sync.yml` | `POST /api/cron/daily-sync` 호출용 `X-Cron-Secret` 헤더 (`prod` Worker와 동일 값) |
| `PROD_APP_URL` | 저장소 | `daily-maintenance-sync.yml` | 운영 앱 베이스 URL (후행 슬래시 유무 무관, 워크플로우에서 정규화) |

#### `prod` Environment (prod DB 배포 보호)

`deploy-prod.yml`의 `db-push-prod` 잡은 `environment: prod`로 실행됩니다. 잡 조건 `if: github.ref == 'refs/heads/main'`은 수동 실행 때 고른 브랜치의 워크플로우 파일을 쓰므로, 이 조건이 없는 예전 브랜치를 고르면 막지 못합니다. `main`만 허용하는 `prod` Environment에 prod 시크릿 2종을 두고 저장소 시크릿에서 지우면, 다른 브랜치에서는 prod DB 비밀번호를 읽을 수 없습니다. 승인자는 지정하지 않으므로 `main` 머지 뒤 배포는 지금처럼 바로 실행됩니다.

**현재 상태 (2026-12-10 이관 완료, GitHub Issue #64).** `prod` Environment는 `main`만 허용하며 승인자는 없습니다. `SUPABASE_PROJECT_ID_PROD`와 `SUPABASE_DB_PASSWORD_PROD`는 이 Environment에만 있고, 저장소 시크릿의 같은 이름 2개는 지웠습니다. 지운 뒤 `main`에서 `Deploy Prod DB Migrations (Supabase)`를 수동 실행해 성공을 확인했습니다(실행 48474941189). prod DB 비밀번호는 이때 재발급했고, 값은 저장소·이슈·로그에 남기지 않았습니다.

아래는 Environment를 다시 만들어야 할 때(저장소 이전, Environment 삭제 등) 쓰는 절차입니다. 저장소 소유자가 직접 합니다. `prod`라는 Environment가 없을 때 잡이 실행되면 GitHub가 규칙 없는 `prod`를 자동으로 만들고, 이 경우 1단계에서 새로 만들지 않고 목록의 `prod`를 엽니다. 5단계와 6단계의 순서를 바꾸면 prod DB 배포가 실패합니다.

1. GitHub 저장소 → **Settings → Environments → New environment**에서 이름을 `prod`로 입력하고 **Configure environment**를 누릅니다.
2. **Deployment protection rules**의 `Required reviewers`와 `Wait timer`는 체크하지 않습니다.
3. **Deployment branches and tags**를 `No restriction`에서 `Selected branches and tags`로 바꾸고, **Add deployment branch or tag rule**에서 Ref type `Branch`, Name pattern `main`을 입력해 **Add rule**을 누릅니다.
4. **Environment secrets → Add environment secret**으로 `SUPABASE_PROJECT_ID_PROD`와 `SUPABASE_DB_PASSWORD_PROD`를 등록합니다. 등록된 시크릿 값은 다시 볼 수 없으므로 Project Ref는 Supabase `prod` 프로젝트 → Project Settings → General에서 확인합니다. DB 비밀번호를 모르면 Project Settings → Database에서 재설정하고 새 값을 넣습니다. 이 비밀번호는 이 워크플로우와 로컬 Supabase CLI에서만 씁니다.
5. **Actions → Deploy Prod DB Migrations (Supabase) → Run workflow**에서 `main`을 골라 실행하고, 잡이 `prod` Environment로 성공하는지 확인합니다.
6. **Settings → Secrets and variables → Actions → Repository secrets**에 같은 이름의 시크릿이 있으면 삭제합니다. 5단계가 성공한 뒤에 지웁니다. `SUPABASE_ACCESS_TOKEN`은 `deploy-dev.yml`도 쓰므로 저장소 시크릿에 둡니다.

저장소 시크릿에 `*_PROD` 2종을 다시 넣지 않습니다. 넣으면 `main`이 아닌 브랜치의 워크플로우도 prod DB 비밀번호를 읽을 수 있게 됩니다.

### 4.3 로컬 개발 환경 (`frontend/.env.local`)

1. [`frontend/.env.example`](../../frontend/.env.example)을 `frontend/.env.local`로 복사합니다(`.gitignore` 대상, 커밋 금지).
2. **`dev` 환경 값만** 기입합니다(`prod`의 `SUPABASE_SERVICE_ROLE_KEY`나 운영 Discord Webhook을 로컬에 넣지 않습니다).
3. `npm --prefix frontend run dev` 실행 시 `next.config.ts`의 `initOpenNextCloudflareForDev()`가 Cloudflare 로컬 바인딩을 초기화하고, Supabase는 클라우드 `dev` 프로젝트에 직접 연결됩니다.
4. 로컬에서 `prod` 긴급 배포(`cf:deploy`)를 실행해야 할 때는 `.env.local`의 `dev` 공개 변수가 운영 번들에 인라인되지 않도록 반드시 [`cloudflare.md` 3절](cloudflare.md#3-로컬-검증-및-수동-cli-배포-명령어)의 `prod` 공개 변수 명시 주입 절차를 따릅니다.
