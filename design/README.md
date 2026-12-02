# 벌컥 (Bulkuk) M1 디자인 · 페이지별 HTML & 와이어프레임 보드

송리단길 벌컥 매장 인테리어와 빈티지 메뉴판 컨셉([`DESIGN.md`](../DESIGN.md))을 반영한 **M1 디자인 단일 원본(Design Source of Truth)** 디렉터리입니다.
Cloudflare Pages 라이브 배포 페이지를 통해 별도 설치 없이 브라우저에서 모든 화면과 실제 인터랙션을 바로 확인할 수 있습니다.

---

## 역할별 시나리오 와이어프레임 & 목업 뷰어

> 🌐 **[M1 역할별 시나리오 와이어프레임 보드 열기 ↗](https://bulkuk.pages.dev/design/)**  
> 📑 **[M1 화면 정의서 · 31장 스크린샷 & 예외 명세 SSOT (`screen-spec.md`)](../docs/milestones/m1/screen-spec.md)** · **[디자인 시스템 (`DESIGN.md`)](../DESIGN.md)**

<table>
  <tr>
    <th align="center" colspan="2">역할별 시나리오 와이어프레임 보드 (사장 · 매니저 · 크루)</th>
  </tr>
  <tr>
    <td align="center" valign="middle" colspan="2">
      <a href="https://bulkuk.pages.dev/design/">
        <img src="previews/wireframe-board.png" alt="벌컥 M1 역할별 시나리오 와이어프레임 보드" width="100%" />
      </a><br/>
      <a href="https://bulkuk.pages.dev/design/"><b>▶ 역할별 시나리오 와이어프레임 보드 바로가기 ↗</b></a>
    </td>
  </tr>
  <tr>
    <th align="center" width="72%">운영 홈 · 데스크톱 (1280px)</th>
    <th align="center" width="28%">운영 홈 · 모바일 PWA (390px)</th>
  </tr>
  <tr>
    <td align="center" valign="middle">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen&view=desktop">
        <img src="previews/home-desktop.png" alt="벌컥 M1 운영 홈 데스크톱 화면" width="100%" />
      </a><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen&view=desktop"><b>▶ 데스크톱 목업 페이지 바로가기 ↗</b></a>
    </td>
    <td align="center" valign="middle">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen&view=mobile">
        <img src="previews/home-mobile.png" alt="벌컥 M1 운영 홈 모바일 PWA 화면" width="100%" />
      </a><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen&view=mobile"><b>▶ 모바일 목업 보기 ↗</b></a>
    </td>
  </tr>
</table>

> **역할 분리 원칙 (중복 0%):** 전체 31개 분기별 정적 스크린샷과 상세 예외 규칙은 [`docs/milestones/m1/screen-spec.md`](../docs/milestones/m1/screen-spec.md) 단일 문서에서 관리하고, 이 폴더의 [`index.html`](index.html)은 **역할별 시나리오 분기 와이어프레임**, [`mockup.html`](mockup.html)은 **모바일·데스크톱 전환이 가능한 인터랙티브 목업 실행** 역할에 집중합니다.

---

## 1. 바로 열어보기 (Cloudflare Pages)

- **역할별 시나리오 와이어프레임 보드:** https://bulkuk.pages.dev/design/  
  *(쿼리 파라미터 지원: `?role=owner|manager|crew&scenario=o1|o2|o3|m1|m2|m3|c1|c2|c3&device=mobile|desktop`)*
- **인터랙티브 목업 딥링크 예시:** https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok

---

## 2. 디렉터리 구조

```text
design/
├── index.html                    # 역할별(사장·매니저·크루) 시나리오 카테고리 와이어프레임 + 모바일/데스크톱 아이콘 토글 + 확대 모달/라이트박스
├── mockup.html                   # 인터랙티브 목업 셸 (상단 [← 와이어프레임] · [모바일 | 데스크톱] 반응형 뷰포트 토글)
├── README.md                     # 이 문서
├── captures/                     # 31개 주요 분기·역할·엣지 케이스 2x 모바일 PNG (screen-spec.md 공용)
├── captures-desktop/             # 31개 동일 분기 1.5x 데스크톱 WebP (1920×1200)
├── previews/                     # README 문서용 정적 화면 캡처 (wireframe-board.png, home-desktop.png, home-mobile.png)
├── shared/
│   ├── tokens.css                # DESIGN.md v2 CSS 토큰 (올리브-차콜 다크, 앰버 #F7BA55, 메뉴판 크림지 #E8DFC5)
│   ├── base.css                  # 공용 반응형 셸, 5탭 하단 바, 히어로, [매장] 허브, 바텀시트, 9:16 온보딩 스타일
│   ├── data.js                   # M1 v3 샘플 데이터 (레시피/매뉴얼/필요 물품/월급제·시급제/예외 시나리오)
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
> **상세 화면 정의서:** 각 화면의 2x 스크린샷·상태 매트릭스·입력 검증·API 매핑은 [`docs/milestones/m1/screen-spec.md`](../docs/milestones/m1/screen-spec.md)를 참고하세요.

---

## 3. M1 라우트 ↔ `design/pages/` 매핑표

| 화면 ID | M1 라우트 (`frontend/src/app/`) | 디자인 원본 파일 | 접근 권한 (RBAC) | 지원 프리뷰 쿼리 파라미터 |
| :--- | :--- | :--- | :--- | :--- |
| `M1-S01` | `/auth` | [`pages/auth.html`](pages/auth.html) | 비로그인 / 신규 직원 | `?embed=1&modal=invite\|invite-error` |
| `M1-S02` | `/auth/inactive` | [`pages/auth-inactive.html`](pages/auth-inactive.html) | 퇴사자(`is_active = false`) | `?embed=1` |
| `M1-S03` | `/` | [`pages/home.html`](pages/home.html) | 전 직원 | `?role=...&state=before-open\|open\|closed\|prev-unclosed\|day0-empty&offline=1&sheet=gps-fail\|gps-accuracy` |
| `M1-S04` | `/operations` | [`pages/operations.html`](pages/operations.html) | 사장 · 매니저 · 당일 오픈 담당 크루 | `?role=...&state=before-open\|open\|closed` |
| `M1-S05` | `/operations/close` | [`pages/operations-close.html`](pages/operations-close.html) | 사장 · 매니저 | `?role=manager\|owner&state=open\|manager-solo-close\|payroll-locked&step=1\|2&modal=fix\|absent\|solo-gps-ok` |
| `M1-S06` | `/shifts` | [`pages/shifts.html`](pages/shifts.html) | 전 직원 | `?role=...&tab=schedule\|requests&modal=new-shift\|request` |
| `M1-S07` | `/payroll` | [`pages/payroll.html`](pages/payroll.html) | 크루 · 매니저 | `?role=crew\|manager` |
| `M1-S08` | `/admin` | [`pages/admin.html`](pages/admin.html) | 사장 전용 (`OWNER`) | `?tab=pay\|staff\|settings&modal=employee\|adjust` |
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
5. **디자인 시스템 · 화면 정의서 SSOT 연동:** 컬러·타이포·컴포넌트 토큰은 [`DESIGN.md`](../DESIGN.md), 상세 상태·예외·API 명세는 [`docs/milestones/m1/screen-spec.md`](../docs/milestones/m1/screen-spec.md)를 단일 원본으로 참조합니다.
