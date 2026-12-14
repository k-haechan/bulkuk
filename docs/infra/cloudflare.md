# Cloudflare Workers 설정·배포 가이드

**‘벌컥(Bulkuk)’**의 Next.js App Router 풀스택 앱(`frontend/`)은 상업 매장 운영이 무료 플랜 약관상 허용되는 **Cloudflare Workers + `@opennextjs/cloudflare`**로 호스팅합니다([ADR-0001](../adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md)).

---

## 1. Workers 구성 및 설정 파일

### 1.1 환경별 Worker 매핑

| 환경 | Worker 이름 | 연결 Git 브랜치 | `wrangler.jsonc` 환경 | PR Preview Builds |
| :--- | :--- | :--- | :--- | :--- |
| **운영 (`prod`)** | `bulkuk-prod` | `main` | 기본(Top-level) | **비활성화** (PR 체크 중복·혼선 방지) |
| **개발 (`dev`)** | `bulkuk-dev` | `dev` | `env.dev` | 필요 시 `dev` 측만 사용 |

### 1.2 핵심 설정 파일 해설

#### [`frontend/wrangler.jsonc`](../../frontend/wrangler.jsonc)
```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "main": ".open-next/worker.js",
  "name": "bulkuk-prod",
  "keep_vars": true,
  "compatibility_date": "2026-11-01",
  "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
  "observability": {
    "redact_query_string": true,
    "logs": {
      "enabled": true
    }
  },
  "assets": {
    "directory": ".open-next/assets",
    "binding": "ASSETS"
  },
  "services": [
    {
      "binding": "WORKER_SELF_REFERENCE",
      "service": "bulkuk-prod"
    }
  ],
  "env": {
    "dev": {
      "name": "bulkuk-dev",
      "services": [
        {
          "binding": "WORKER_SELF_REFERENCE",
          "service": "bulkuk-dev"
        }
      ]
    }
  }
}
```

- **`main` / `assets`:** `@opennextjs/cloudflare`가 생성하는 `.open-next/worker.js`와 정적 자산 `.open-next/assets`를 Workers에 바인딩합니다.
- **`keep_vars: true` (필수):** Cloudflare 대시보드에 등록해 둔 Plaintext 변수와 Secrets가 Wrangler 재배포 시 삭제·덮어쓰기되지 않도록 보존합니다.
- **`compatibility_flags`:**
  - `nodejs_compat`: Next.js 서버 코드 및 `@supabase/ssr` 실행에 필수.
  - `global_fetch_strictly_public`: Cloudflare OpenNext 권장 보안 플래그.
- **`observability`:** 호출별 로그(Workers Logs)를 켭니다. 요청마다 주소, 응답 상태, CPU 시간, 종료 사유가 남아 `Error 1102` 같은 한도 초과를 추적할 수 있습니다([4.6](#46-요청당-cpu-시간-10ms-제한과-error-1102)).
  - 최상단에만 두며 `env.dev`도 이 값을 물려받습니다.
  - 대시보드에서만 켜면 다음 Wrangler 배포가 설정 파일 값으로 덮어써 꺼질 수 있습니다. 켜고 끄는 것은 이 파일에서 합니다.
  - `redact_query_string: true`: 로그에 남는 요청 주소에서 쿼리 문자열을 지웁니다. 카카오 로그인 콜백의 인가 코드처럼 주소에 실리는 값이 로그에 남지 않게 합니다.
  - 추적(Traces)은 켜지 않습니다.
- **`WORKER_SELF_REFERENCE`:** OpenNext 내부 라우팅·ISR/재검증 자기 호출에 필요하며, `prod`(`bulkuk-prod`)와 `env.dev`(`bulkuk-dev`) 각각 **자기 Worker 이름과 일치**해야 합니다.

#### [`frontend/open-next.config.ts`](../../frontend/open-next.config.ts) & [`frontend/next.config.ts`](../../frontend/next.config.ts)
- `open-next.config.ts`: `defineCloudflareConfig()` 기본 어댑터를 사용합니다.
- `next.config.ts`:
  - 개발 모드(`NODE_ENV === "development"`)에서 `initOpenNextCloudflareForDev()`를 호출해 로컬 개발과 Workers 런타임 차이를 줄입니다.
  - `images: { unoptimized: true }`: Cloudflare 무료 티어에서 Next.js 기본 이미지 최적화 서버 의존성을 제거합니다(클라이언트 리사이즈 후 Supabase Storage 직통 업로드 정책과 일관성 유지, [ADR-0006](../adr/0006-클라이언트-직통-storage-업로드-및-고유-uuid-경로.md)).

---

## 2. Cloudflare 대시보드 & GitHub 자동 배포 설정

Cloudflare Dashboard → **Workers & Pages**에서 `bulkuk-prod`, `bulkuk-dev` 2개 Worker를 각각 GitHub `bulkuk` 레포지토리에 연결합니다.

### 2.1 `bulkuk-prod` (`main` 브랜치)
- **Root directory:** `frontend`
- **Production branch:** `main`
- **Build command:** `npm run cf:build` *(또는 CI/빌드 단계 포함 `npm ci` 자동 실행 후 OpenNext 빌드)*
- **Deploy command:** `npx opennextjs-cloudflare deploy` *(또는 `npm run cf:deploy`)*
- **Non-production / Preview builds:** **Off (비활성화)** — 피처 브랜치 PR마다 `bulkuk-prod`가 불필요하게 프리뷰 빌드를 트리거해 PR 체크가 중복되거나 실패하는 현상을 방지합니다(커밋 `f2fe419`).

### 2.2 `bulkuk-dev` (`dev` 브랜치)
- **Root directory:** `frontend`
- **Production branch (이 Worker 기준):** `dev`
- **Build command:** `npm run cf:build`
- **Deploy command:** `npx opennextjs-cloudflare deploy --env dev` *(또는 `npm run cf:deploy:dev`)*

> [!NOTE]
> `wrangler.jsonc`의 `env.dev` 블록을 사용하므로 `bulkuk-dev` 배포 시 반드시 **`--env dev`** 플래그가 포함되어야 `bulkuk-prod`에 덮어쓰기되지 않습니다.

### 2.3 런타임 환경 변수 및 Secrets 등록

각 Worker → **Settings → Variables and Secrets**에서 [`README.md` 4.1절](README.md#41-cloudflare-workers-런타임-변수--secrets-m1-기준-10종)의 10종을 환경별로 등록합니다.

- **Plaintext 변수:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_URL`, `DISCORD_DEVELOPER_USER_ID`
- **Encrypted Secrets:** `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_FORWARD_SECRET`, `CRON_SECRET`, `DISCORD_WEBHOOK_ATTENDANCE`, `DISCORD_WEBHOOK_OPERATIONS`, `DISCORD_WEBHOOK_SUPPORT`
- **M1.5 Bot Add-on (봇 연결 시에만):** Secret `BOT_QUERY_TOKEN_ATTENDANCE`, `BOT_QUERY_TOKEN_OPERATIONS`, `BOT_QUERY_TOKEN_SUPPORT`(각각 다른 32자 이상 값)와 조회 매장 `BOT_QUERY_STORE_ID`(`stores.id`)를 같은 방식으로 등록합니다. 값은 `wrangler secret put <KEY>` 입력창에만 넣고 명령줄 인자·셸 기록·문서에 남기지 않습니다. 붙여 넣다 섞인 앞뒤 공백·줄바꿈은 서버가 무시하고, 길이(32자 이상)도 공백을 뺀 값으로 봅니다.

CLI로 시크릿을 갱신해야 할 경우 **`frontend/` 디렉터리에서 실행**하거나 저장소 루트에서 **`--config frontend/wrangler.jsonc`**를 명시해야 Wrangler가 `bulkuk-prod` / `bulkuk-dev`(`env.dev`) 설정을 정상 인식합니다.

```bash
# 방법 1: frontend/ 디렉터리에서 실행 (wrangler.jsonc 자동 탐색)
cd frontend
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env dev   # -> bulkuk-dev
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY             # -> bulkuk-prod

# 방법 2: 저장소 루트에서 --config 명시
npx --prefix frontend wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config frontend/wrangler.jsonc --env dev
npx --prefix frontend wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config frontend/wrangler.jsonc
```

`SESSION_FORWARD_SECRET`은 환경마다 새로 만든 값을 넣습니다. 값은 한 번 등록하면 다시 볼 일이 없으므로 따로 보관하지 않습니다.

```bash
cd frontend
openssl rand -base64 48 | npx wrangler secret put SESSION_FORWARD_SECRET --env dev   # -> bulkuk-dev
openssl rand -base64 48 | npx wrangler secret put SESSION_FORWARD_SECRET             # -> bulkuk-prod
```

- 등록하지 않아도 앱은 동작합니다. 그동안은 세션 포워딩이 꺼져 페이지마다 Supabase Auth 확인과 프로필 조회를 한 번씩 더 합니다.
- 값을 바꾸면(교체) 그 순간 처리 중이던 요청만 직접 확인 경로로 넘어갑니다. 서명의 유효 시간이 10초라 로그아웃이나 재로그인은 필요 없습니다.
- `SUPABASE_SERVICE_ROLE_KEY`를 교체해도 이 값은 그대로 둡니다. 두 키는 서로 독립입니다.

> **주의 (`NEXT_PUBLIC_*` 빌드 시점 인라인):** Next.js의 `NEXT_PUBLIC_*` 변수는 클라이언트 번들에 빌드 타임에 인라인됩니다. Cloudflare Workers **Build variables**에도 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`를 동일하게 설정해 두어야 클라이언트 번들이 올바른 환경의 Supabase URL/Anon Key를 참조합니다. `NEXT_PUBLIC_APP_URL`도 같은 규칙으로 **Runtime Variables와 Build variables 양쪽에 해당 환경의 Worker 도메인**(`dev`는 `bulkuk-dev`, `prod`는 `bulkuk-prod`)을 등록합니다. 빌드 시점에 값이 있으면 서버 번들에도 그 값이 고정되므로, `dev` 주소가 `prod` 빌드에 섞이지 않게 합니다.

---

## 3. 로컬 검증 및 수동 CLI 배포 명령어

[`frontend/package.json`](../../frontend/package.json)에 표준 스크립트가 정의되어 있습니다.

```bash
# 1. Next.js 기본 개발 서버 (Supabase dev 연결)
npm --prefix frontend run dev

# 2. 정적 검사 및 단위 테스트 (PR CI와 동일)
npm --prefix frontend run typecheck
npm --prefix frontend run lint
npm --prefix frontend run test
npm --prefix frontend run build

# 3. OpenNext Cloudflare 번들 빌드 검증 (업그레이드·의존성 변경 시 필수)
npm --prefix frontend run cf:build

# 4. 로컬 Cloudflare Workers 런타임(workerd) 프리뷰
npm --prefix frontend run cf:preview

# 5. 수동 CLI 배포 (평상시는 Git 자동 배포 사용)
npm --prefix frontend run cf:deploy:dev   # -> bulkuk-dev (frontend/.env.local의 dev 값 사용)
```

> [!CAUTION]
> **로컬 긴급 `prod` 배포(`cf:deploy`) 시 `dev` 공개 변수 혼입 주의:**  
> `cf:deploy`는 로컬에서 `opennextjs-cloudflare build`를 다시 실행합니다. [`README.md` 4.3절](README.md#43-로컬-개발-환경-frontendenvlocal)에 따라 `frontend/.env.local`에는 `dev` 값이 들어 있으므로, 그대로 `npm --prefix frontend run cf:deploy`를 실행하면 **`dev` Supabase URL과 Anon Key가 운영 브라우저 번들에 고정**됩니다.
>
> 운영 배포는 원칙적으로 `main` 브랜치 GitHub 자동 배포(Cloudflare Build Variables)를 사용하며, 로컬 긴급 복구가 불가피할 때는 **빌드 전에 `prod` 공개 변수 3개를 셸 환경 변수로 명시 주입**(`process.env`가 `.env.local`보다 우선)하고 대상 프로젝트 URL을 확인한 뒤 실행합니다.

```bash
# [긴급 복구 전용 · macOS/Linux bash] prod 공개 변수 명시 주입 후 배포
NEXT_PUBLIC_SUPABASE_URL="https://<prod-project-ref>.supabase.co" \
NEXT_PUBLIC_SUPABASE_ANON_KEY="<prod-anon-key>" \
NEXT_PUBLIC_APP_URL="https://<prod-app-domain>" \
npm --prefix frontend run cf:deploy
```

```powershell
# [긴급 복구 전용 · Windows PowerShell] prod 공개 변수 명시 주입 → 대상 확인 → 배포 → 변수 정리
$env:NEXT_PUBLIC_SUPABASE_URL = "https://<prod-project-ref>.supabase.co"
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = "<prod-anon-key>"
$env:NEXT_PUBLIC_APP_URL = "https://<prod-app-domain>"
Write-Output "Target Supabase URL: $env:NEXT_PUBLIC_SUPABASE_URL"
npm --prefix frontend run cf:deploy
Remove-Item Env:NEXT_PUBLIC_SUPABASE_URL, Env:NEXT_PUBLIC_SUPABASE_ANON_KEY, Env:NEXT_PUBLIC_APP_URL
```

---

## 4. 무료 티어 제약 및 실전 트러블슈팅

### 4.1 `next@16.4.6` 버전 고정 (`@opennextjs/cloudflare` 호환성)
- **현상:** `next@16.5.0` 적용 시 `@opennextjs/cloudflare` (`^1.20.19`) 빌드/런타임 호환성 문제가 발생하여 `next`와 `eslint-config-next`를 **`16.4.6`**으로 정확히 고정했습니다(커밋 `b9ec30c`).
- **원칙:** `next` 또는 `@opennextjs/cloudflare` 버전을 올릴 때는 반드시 `npm --prefix frontend run cf:build`와 `bulkuk-dev` 실배포를 먼저 통과한 뒤 `main`에 머지합니다.

### 4.2 `keep_vars: true` 누락 시 대시보드 환경 변수 소실
- **현상:** `wrangler.jsonc`에 `keep_vars: true`가 없고 `vars` 블록도 비어 있으면, Wrangler 배포가 대시보드에 수동 등록한 Plaintext 변수를 지울 수 있습니다(커밋 `b9ec30c`에서 보강).
- **원칙:** `wrangler.jsonc` 최상단의 `"keep_vars": true` 설정을 절대 제거하지 않으며, 민감 키는 모두 Cloudflare **Secret**으로 저장합니다.

### 4.3 `bulkuk-prod` PR Preview Builds 비활성화
- **현상:** `bulkuk-prod`에 Non-production preview builds가 켜져 있으면 피처 브랜치 PR 생성 시마다 운영 Worker 설정으로 프리뷰 빌드가 중복 실행되어 GitHub PR 체크에 혼선이 발생합니다(커밋 `f2fe419`).
- **원칙:** `bulkuk-prod`는 `main` 브랜치 전용 프로덕션 빌드만 활성화하고, 피처/개발 검증은 `dev` 브랜치 및 `bulkuk-dev`를 사용합니다.

### 4.4 Workers 무료 티어 3MB 압축 번들 제한 및 런타임 제약
- Cloudflare Workers 무료 티어는 **일 10만 요청**, **압축 번들 크기 3MB** 제한이 있습니다.
- Node 전용 네이티브 바이너리나 무거운 SDK(예: M4 구글 시트 연동 시 `googleapis`) 도입을 금지하고, Web Standard `fetch()` + Web Crypto(`crypto.subtle`)를 우선 사용합니다([ADR-0001](../adr/0001-nextjs-단일-런타임-및-cloudflare-채택.md)).
- Next.js `after()`를 사용하는 디스코드 비동기 알림(`lib/discord/notify.ts`)은 Cloudflare `ctx.waitUntil`로 매핑되어 실행되므로, Phase 3 구현 후 `bulkuk-dev` 실배포 환경에서 3초 타임아웃 및 장애 비차단 동작을 반드시 실검증합니다.

### 4.5 `NEXT_PUBLIC_SUPABASE_*` Build variables 누락 시 브라우저 클라이언트 실패
- **현상:** `bulkuk-dev` / `bulkuk-prod`의 **Runtime Variables and Secrets**에만 `NEXT_PUBLIC_SUPABASE_URL`과 `NEXT_PUBLIC_SUPABASE_ANON_KEY`를 등록하고 **Builds → Build variables**를 비워 두면, 서버 SSR은 정상 응답하지만 Next.js 클라이언트 번들에 `process.env.NEXT_PUBLIC_SUPABASE_*`가 빌드 타임에 인라인되지 않습니다. 그 결과 브라우저에서 카카오 로그인이나 Storage 직통 업로드 시 `Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY.` 에러로 즉시 실패합니다.
- **원칙:** `bulkuk-dev`와 `bulkuk-prod` 모두 **Runtime Variables**와 **Build variables** 양쪽에 해당 환경의 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`(Plaintext)를 동일하게 등록하고, 등록·변경 후에는 반드시 재빌드·배포해 클라이언트 번들에 올바른 Supabase 프로젝트 URL이 인라인되었는지 검증합니다.

### 4.6 요청당 CPU 시간 10ms 제한과 `Error 1102`
- **현상:** Workers 무료 티어는 요청 1건이 쓸 수 있는 CPU 시간이 **10ms**입니다. 넘긴 요청은 Cloudflare가 중간에 끊을 수 있고, 화면에는 Cloudflare 기본 오류 페이지 `Error 1102 Worker exceeded resource limits`가 뜹니다. 저장 요청이 끊기면 저장은 됐는데 화면만 오류로 바뀔 수 있습니다.
- **측정값(`bulkuk-dev`, 2026-12-13~14, [#92](https://github.com/k-haechan/bulkuk/issues/92)):**
  - 프록시가 리다이렉트로 끝내는 요청은 2~3ms입니다.
  - Next.js 서버가 요청을 받으면 404 응답도 11~12ms이고, 화면 전체는 15~28ms입니다. 새 인스턴스의 첫 요청은 100~250ms입니다.
  - 24시간 호출 약 6,300건 중 66건이 CPU 시간 초과로 끊겼습니다. 한도를 넘어도 끊기지 않는 때가 대부분이고, 끊기는 구간의 조건은 확인하지 못했습니다.
- **확인 방법:** 대시보드 **Workers & Pages → Worker → Metrics**의 `Errors by invocation status`에서 `Exceeded CPU Time Limits` 건수를, **Observability**에서 호출별 CPU 시간을 봅니다. 무료 티어의 로그 보관 기간과 하루 수집량에는 한도가 있습니다.
- **원칙:** 앱 코드로는 10ms 아래로 내릴 수 없습니다. 유료 플랜 전환이나 호스팅 변경은 제로 코스트 원칙과 관련된 결정이므로 [#92](https://github.com/k-haechan/bulkuk/issues/92)에서 정합니다.
