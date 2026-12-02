# 벌컥 (Bulkuk) M1 디자인 · 페이지별 HTML & 와이어프레임 보드

송리단길 벌컥 매장 인테리어와 빈티지 메뉴판 컨셉([`DESIGN.md`](../DESIGN.md))을 반영한 **M1 디자인 단일 원본(Design Source of Truth)** 디렉터리입니다.
별도 빌드 도구 없이 로컬 브라우저(`file://` 또는 정적 HTTP 서버)에서 바로 열어 모든 화면과 실제 인터랙션을 확인할 수 있습니다.

---

## 시나리오 와이어프레임 & 목업 뷰어

> 🌐 **[M1 시나리오 와이어프레임 & 전체 페이지 보드 열기 ↗](https://bulkuk.pages.dev/design/)**  
> 📑 **[M1 화면 정의서 · 25장 스크린샷 & 예외 명세 SSOT (`screen-spec.md`)](../docs/milestones/m1/screen-spec.md)** · **[디자인 시스템 (`DESIGN.md`)](../DESIGN.md)**

<table>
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

> **역할 분리 원칙 (중복 0%):** 전체 25개 분기별 정적 스크린샷과 상세 예외 규칙은 [`docs/milestones/m1/screen-spec.md`](../docs/milestones/m1/screen-spec.md) 단일 문서에서 관리하고, 이 폴더의 [`index.html`](index.html)은 **시나리오별 시각적 와이어프레임 + 전체 페이지 탐색**, [`mockup.html`](mockup.html)은 **모바일·데스크톱 전환이 가능한 인터랙티브 목업 실행** 역할에 집중합니다.

---

## 1. 바로 열어보기

### 방법 A: 파일 직접 열기 (`file://`)
- 저장소 루트에서 **`design/index.html`** 을 브라우저로 열면 **시나리오별 와이어프레임(6개 흐름)** 과 **전체 페이지(14종 · 선행·종속 그룹핑)** 보드가 로드됩니다.
- 특정 페이지를 클릭하면 특이사항 모달이 열리고, **`목업 페이지 바로가기`** 버튼으로 `design/mockup.html`에서 모바일/데스크톱을 토글하며 직접 조작할 수 있습니다.
- 개별 화면은 `design/pages/*.html` 파일을 직접 열어도 독립 실행됩니다.

### 방법 B: 로컬 정적 서버 실행 (권장)
```bash
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080/design/ 열기
```

### 방법 C: Cloudflare Pages 배포 페이지
- 시나리오 와이어프레임 보드: https://bulkuk.pages.dev/design/
- 전체 페이지 보기: https://bulkuk.pages.dev/design/?view=all
- 목업 페이지 직접 열기: `https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok`

---

## 2. 디렉터리 구조

```text
design/
├── index.html                    # 시나리오별 시각적 와이어프레임(6개) + 전체 페이지(14종 · 선행·종속 그룹핑) + 특이사항 모달
├── mockup.html                   # 인터랙티브 목업 셸 (상단 [← 와이어프레임] · [모바일 | 데스크톱] 반응형 뷰포트 토글)
├── README.md                     # 이 문서
├── captures/                     # 25개 주요 분기·엣지 케이스 2x 고해상도 PNG (STEP 2·문의 작성 포함, screen-spec.md 공용)
├── previews/                     # README 문서용 정적 화면 캡처 (home-desktop.png, home-mobile.png)
├── shared/
│   ├── tokens.css                # DESIGN.md v2 CSS 토큰 (올리브-차콜 다크, 앰버 #F7BA55, 메뉴판 크림지 #E8DFC5)
│   ├── base.css                  # 공용 반응형 셸, 5탭 하단 바, 히어로, [매장] 허브, 바텀시트, 9:16 온보딩 스타일
│   ├── data.js                   # M1 v3 샘플 데이터 (레시피/매뉴얼/필요 물품/월급제·시급제/예외 시나리오)
│   └── shell.js                  # 공용 사이드바/하단 4·5탭, 공식 SVG 로고 참조, GPS/필요 물품 3초 등록/라이트박스 시트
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
| `M1-S10` | `/support/[id]` | [`pages/support-detail.html`](pages/support-detail.html) | 작성자 본인 · 사장 | `?id=inq-1&role=owner\|crew` |
| `M1-S11` | `/store/recipes` | [`pages/store-recipes.html`](pages/store-recipes.html) | 전 직원 (`OWNER` 편집) | `?role=crew\|owner&modal=new-recipe` |
| `M1-S12` | `/store/recipes/[id]` | [`pages/store-recipe-detail.html`](pages/store-recipe-detail.html) | 전 직원 (`OWNER` 편집) | `?id=rec-perfect&role=crew\|owner` |
| `M1-S13` | `/store/manuals` | [`pages/store-manuals.html`](pages/store-manuals.html) | 전 직원 (`OWNER` 편집) | `?tab=open\|close&role=crew\|owner&modal=new-manual` |
| `M1-S14` | `/store/supplies` | [`pages/store-supplies.html`](pages/store-supplies.html) | 전 직원 (관리자 처리) | `?role=crew\|manager\|owner&sheet=quick-supply` |

---

## 4. 와이어프레임 보드 & 목업 페이지 특징

1. **역할별 시나리오 분기 와이어프레임 (`index.html` 탭 1):** `사장 (OWNER)` · `매니저 (MANAGER)` · `크루 (CREW)` 3개 역할 탭으로 나누어 각 역할이 실제로 겪는 화면 분기·합류를 유향 그래프(SVG 베지어 곡선 · 정상 실선 / 예외 점선)로 보여줍니다.
2. **호출 시점 특이사항 하이라이팅 모달:** 시나리오 와이어프레임에서 페이지를 클릭하면 해당 시나리오의 특이사항이 모달 최상단(`★ 현재 시나리오 특이사항`)에 하이라이팅되어 배치되고, 같은 페이지의 나머지 하위 상태·특이사항은 하단에 이어서 표시됩니다.
3. **전체 페이지 보기 (`index.html?view=all` 탭 2):** 실제 Next.js App Router 기준 **14개 고유 라우트**를 선행-종속 묶음(4쌍)과 독립 페이지(6개)로 정리합니다. `useState`로 상태를 공유하는 하위 스텝·탭·시트(예: 일일 마감 `STEP 1↔STEP 2`, 초대 코드 시트, 매장 관리 3탭 등)는 상위 페이지 1장으로 통합되며, 클릭 시 하이라이팅 없이 모달 안에서 모든 하위 상태 스크린샷을 전환 확인할 수 있습니다.
4. **목업 페이지 내부 모바일/데스크톱 전환 (`mockup.html`):** 모든 `목업 페이지 바로가기` 버튼은 `mockup.html`로 연결되며, 상단 컨트롤 바의 **`[모바일 | 데스크톱]`** 토글로 실제 반응형 뷰포트(`390px` PWA 하단 탭 ↔ 데스크톱 좌측 사이드바)를 즉시 전환할 수 있습니다.
5. **Stitch Canvas & 디자인 시스템 동기화:** 디자인 시스템 기준 문서([`DESIGN.md`](../DESIGN.md)) 및 업로드 매니페스트([`.stitch/manifest.json`](../.stitch/manifest.json))와 동기화되어 관리됩니다.
