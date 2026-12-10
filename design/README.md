# 벌컥 (Bulkuk) M1 디자인 · 와이어프레임 & 인터랙티브 목업 가이드

송리단길 벌컥 매장 인테리어와 빈티지 메뉴판 컨셉([`DESIGN.md`](../DESIGN.md))을 반영한 **M1 디자인 단일 원본(Design Source of Truth)** 디렉터리입니다. 대표 화면 미리보기는 루트 [`README.md`](../README.md)에서, 전체 31장 정적 스크린샷과 상태·예외·API 명세는 [`docs/milestones/m1/screen-spec.md`](../docs/milestones/m1/screen-spec.md)에서 단일 관리합니다.

---

## 1. 라이브 뷰어 바로가기 (Cloudflare Pages)

- **역할별 시나리오 와이어프레임 보드:** https://bulkuk.pages.dev/design/  
  *(쿼리 파라미터: `?role=owner|manager|crew&scenario=o1|o2|o3|m1|m2|m3|c1|c2|c3&device=mobile|desktop`)*
- **인터랙티브 목업 딥링크 예시:** https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok&view=mobile

---

## 2. 디렉터리 구조

```text
design/
├── index.html                    # 역할별(사장·매니저·크루) 시나리오 카테고리 와이어프레임 + 모바일/데스크톱 아이콘 토글 + 확대 모달/라이트박스
├── mockup.html                   # 인터랙티브 목업 셸 (상단 [← 와이어프레임] · [모바일 | 데스크톱] 반응형 뷰포트 토글)
├── README.md                     # 이 문서
├── captures/                     # 31개 주요 분기·역할·엣지 케이스 2x 모바일 PNG (screen-spec.md 공용)
├── captures-desktop/             # 31개 동일 분기 1.5x 데스크톱 WebP (1920×1200)
├── previews/                     # 루트 README.md용 정적 화면 캡처 (wireframe-board.png, home-desktop.png, home-mobile.png)
├── shared/
│   ├── tokens.css                # DESIGN.md CSS 토큰 (올리브-차콜 다크, 앰버 #F7BA55, 메뉴판 크림지 #E8DFC5)
│   ├── base.css                  # 공용 반응형 셸, 5탭 하단 바, 히어로, [매장] 허브, 바텀시트, 9:16 온보딩 스타일
│   ├── data.js                   # M1 샘플 데이터 (레시피/매뉴얼/필요 물품/월급제·시급제/예외 시나리오)
│   └── shell.js                  # 공용 사이드바/하단 4·5탭, RBAC 라우트 가드, 공식 SVG 로고 참조, 역할별 시나리오 전환 시트
└── pages/                        # Next.js frontend/src/app/ 라우트와 1:1 매핑되는 독립 HTML 페이지 (14종)
    ├── auth.html                 # /auth
    ├── auth-inactive.html        # /auth/inactive
    ├── home.html                 # /
    ├── operations.html           # /operations
    ├── operations-close.html     # /operations/close (2단계 위저드: STEP 1 ↔ STEP 2)
    ├── store-recipes.html        # /store/recipes
    ├── store-recipe-detail.html  # /store/recipes/[id]
    ├── store-manuals.html        # /store/manuals
    ├── store-supplies.html       # /store/supplies
    ├── shifts.html               # /shifts
    ├── payroll.html              # /payroll
    ├── admin.html                # /admin
    ├── support.html              # /support
    └── support-detail.html       # /support/[id]
```

> **중복 에셋 0바이트 원칙:** 모든 로고 SVG와 매장 실사 WebP는 [`frontend/public/brand/`](../frontend/public/brand/) 및 [`frontend/public/images/`](../frontend/public/images/)를 상대 경로로 직접 참조합니다.

---

## 3. M1 라우트 ↔ `design/pages/` 매핑표

| 화면 ID | M1 라우트 (`frontend/src/app/`) | 디자인 원본 파일 | 접근 권한 (RBAC) | 지원 프리뷰 쿼리 파라미터 |
| :--- | :--- | :--- | :--- | :--- |
| `M1-S01` | `/auth` | [`pages/auth.html`](pages/auth.html) | 비로그인 / 신규 직원 | `?modal=invite\|invite-error` |
| `M1-S02` | `/auth/inactive` | [`pages/auth-inactive.html`](pages/auth-inactive.html) | 퇴사자(`is_active = false`) | — |
| `M1-S03` | `/` | [`pages/home.html`](pages/home.html) | 전 직원 | `?role=...&state=before-open\|open\|closed\|prev-unclosed\|day0-empty&offline=1&sheet=gps-fail\|gps-accuracy` |
| `M1-S04` | `/operations` | [`pages/operations.html`](pages/operations.html) | 사장 · 매니저 · 당일 오픈 담당 크루 | `?role=...&state=before-open\|open\|closed` |
| `M1-S05` | `/operations/close` | [`pages/operations-close.html`](pages/operations-close.html) | 사장 · 매니저 | `?role=manager\|owner&state=open\|manager-solo-close\|payroll-locked&step=1\|2&modal=fix\|absent\|solo-gps-ok` |
| `M1-S06` | `/shifts` | [`pages/shifts.html`](pages/shifts.html) | 전 직원 | `?role=...&tab=schedule\|requests&modal=new-shift\|request&state=no-open` |
| `M1-S07` | `/payroll` | [`pages/payroll.html`](pages/payroll.html) | 크루 · 매니저 | `?role=crew\|manager` |
| `M1-S08` | `/admin` | [`pages/admin.html`](pages/admin.html) | 사장 전용 (`OWNER`) | `?role=owner&tab=pay\|staff\|settings&modal=employee\|adjust` |
| `M1-S09` | `/support` | [`pages/support.html`](pages/support.html) | 전 직원 | `?role=...&tab=new\|list&offline=1` |
| `M1-S10` | `/support/[id]` | [`pages/support-detail.html`](pages/support-detail.html) | 작성자 본인 · 사장 | `?id=inq-1\|inq-2&role=owner\|manager\|crew` |
| `M1-S11` | `/store/recipes` | [`pages/store-recipes.html`](pages/store-recipes.html) | 전 직원 (`OWNER` 편집) | `?role=crew\|owner&modal=new-recipe` |
| `M1-S12` | `/store/recipes/[id]` | [`pages/store-recipe-detail.html`](pages/store-recipe-detail.html) | 전 직원 (`OWNER` 편집) | `?id=rec-perfect&role=crew\|owner` |
| `M1-S13` | `/store/manuals` | [`pages/store-manuals.html`](pages/store-manuals.html) | 전 직원 (`OWNER` 편집) | `?tab=open\|close&role=crew\|owner&modal=new-manual` |
| `M1-S14` | `/store/supplies` | [`pages/store-supplies.html`](pages/store-supplies.html) | 전 직원 (관리자 처리) | `?role=crew\|manager\|owner&sheet=quick-supply` |

---

## 4. 와이어프레임 보드 & 목업 페이지 특징

1. **역할별 시나리오 카테고리 와이어프레임 (`index.html`):** 상단 헤더의 `사장 (OWNER)` · `매니저 (MANAGER)` · `크루 (CREW)` 탭 아래 3개 시나리오 카테고리 탭(`01`·`02`·`03` + `이전/다음`)으로 한 번에 1개 흐름을 가로 균등 배치(2·3·4열 반응형)로 한눈에 확인합니다.
2. **모바일 ↔ 데스크톱 원클릭 아이콘 토글:** 상단 기기 아이콘(`모바일` ↔ `데스크톱`)을 누르면 31종 썸네일·모달 미리보기와 역할 배너 좌상단 내비게이션 배지(`하단 탭` ↔ `좌측 사이드바`)가 즉시 전환되고 `mockup.html`과 양방향 동기화됩니다.
3. **확대 모달 & 클릭 원본 라이트박스:** 그래프 노드를 클릭하면 호출한 시나리오의 분기 요약이 최상단에 하이라이팅되고, 대형 미리보기 이미지(클릭 시 전체화면 원본 라이트박스), **`화면 정의서 상세 (M1-SXX)`** 링크, 현재 역할이 유지되는 **`목업 페이지 바로가기`** 버튼을 제공합니다.
4. **목업 페이지 내부 전환 & RBAC 가드 (`mockup.html`, `shell.js`):** 목업 상단 `[모바일 | 데스크톱]` 토글과 내부 `[역할·시나리오]` 시트로 모든 흐름을 실체험할 수 있으며, 권한 초과 경로 접근 시 실제 M1 RBAC 가드 안내가 동작합니다.

## 5. 목업을 읽을 때 알아 둘 점

- **기준:** 화면 문구·수치·권한은 명세([`screen-spec.md`](../docs/milestones/m1/screen-spec.md))와 구현이 기준이다. 목업을 바꾸면 `captures/`와 `captures-desktop/`도 다시 찍는다(모바일 390×844 2배율 PNG, 데스크톱 1280×800 1.5배율 WebP).
- **데모용 장치:** GPS 출퇴근 체크 시트의 `[현재 위치 측정]` 단계와 `데모:` 버튼은 실제 위치 없이 분기를 보여 주기 위한 목업 전용 장치다. 구현은 체크 버튼 하나로 측정과 기록을 함께 하고, 정확도가 낮을 때만 `[다시 측정]`을 보여 준다.
- **샘플 데이터 저장:** 목업은 브라우저 `localStorage`(`bulkuk.m1.v5.design`)에 상태를 저장한다. 샘플 데이터 구성을 바꾸면 키의 버전을 올려 이전 저장분을 버린다.
