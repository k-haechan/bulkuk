# M1 화면 정의서 (Screen Specification)

* **마일스톤:** M1 (1차 선물 버전)
* **연관 문서:** [M1 BRD](brd.md) · [M1 PRD](prd.md) · [M1 TRD](trd.md) · [`DESIGN.md`](../../../DESIGN.md) · [`design/README.md`](../../../design/README.md)
* **목적:** `frontend/src/app/` Next.js App Router 구현 시 사람과 AI 코딩 에이전트가 모호함 없이 개발할 수 있도록 **화면별 상태(Default/Empty/Loading/Error/Disabled), 입력 검증, 서버 액션·API 매핑, 모바일 PWA 엣지 케이스**를 단일 원본으로 정의한다.

> **캡처와 본문이 다를 때:** `design/captures/`의 정적 캡처는 화면 배치 참고용이다. 문구·수치·샘플 데이터가 캡처와 다르면 이 문서의 본문과 현재 목업(`design/pages/*.html`)을 기준으로 한다.

> **표준 용어 원칙 ([`AGENTS.md`](../../../AGENTS.md)):** 모든 UI 문구·토스트·안내는 `출퇴근 체크`(`출근 체크`/`퇴근 체크`/`퇴근 미체크`), `근무표`, `근무 일정`, `근무 예정자`, `대타·근무 변경`을 사용한다. (`타각`, `시프트`, `퇴근 누락` 금지) `오픈 권한`은 크루에게 그 영업일 오픈을 허용하는 권한(`is_open_shift`), `오픈 담당`은 그 영업일에 실제로 오픈한 사람을 가리키며 섞어 쓰지 않는다.

---

## 1. 화면 및 바텀시트 인벤토리

### 1.1 페이지 화면 (14개 · `M1-S01` ~ `M1-S14`)

> **역할별 하단 탭 IA:** `CREW` **4탭** (`홈` · `매장` · `근무표` · `내 급여`), `MANAGER` **5탭** (`홈` · `오픈·마감` · `매장` · `근무표` · `내 급여`), `OWNER` **5탭** (`홈` · `오픈·마감` · `매장` · `근무표` · `관리`).

| 화면 ID | Next.js 라우트 (`frontend/src/app/`) | 화면명 | 접근 권한 (RBAC) | 디자인 원본 (`design/pages/`) |
| :--- | :--- | :--- | :--- | :--- |
| `M1-S01` | `/auth` | 카카오 로그인 · 6자리 초대 코드 온보딩 | 비로그인 / 미연결 계정 | [`auth.html`](../../../design/pages/auth.html) |
| `M1-S02` | `/auth/inactive` | 퇴사자 접근 차단 안내 | `is_active = false` 계정 | [`auth-inactive.html`](../../../design/pages/auth-inactive.html) |
| `M1-S03` | `/` | 운영 홈 (현황 · 필요 물품 퀵 카드 · 근무자 · 마감 노트) | 전 재직자 (`OWNER`/`MANAGER`/`CREW`) | [`home.html`](../../../design/pages/home.html) |
| `M1-S04` | `/operations` | 매장 오픈·마감 현황 (매뉴얼 체크 스냅샷) | `OWNER` · `MANAGER` · 당일 오픈 권한 `CREW` | [`operations.html`](../../../design/pages/operations.html) |
| `M1-S05` | `/operations/close` | 관리자 2단계 일일 마감 (동시 퇴근 · 마감 체크리스트) | `OWNER` · `MANAGER` | [`operations-close.html`](../../../design/pages/operations-close.html) |
| `M1-S06` | `/shifts` | 주간 근무표 CRUD · 대타/근무 변경 결재 | 전 재직자 | [`shifts.html`](../../../design/pages/shifts.html) |
| `M1-S07` | `/payroll` | 내 급여 (월급제/시급제 · 조정 내역 · 불변 스냅샷) | `CREW` · `MANAGER` | [`payroll.html`](../../../design/pages/payroll.html) |
| `M1-S08` | `/admin` | 매장 관리 (급여 조정/확정 · 직원/초대 · 매장 설정) | `OWNER` 전용 | [`admin.html`](../../../design/pages/admin.html) |
| `M1-S09` | `/support` | 개발자 문의 작성 · 내 문의 내역 | 전 재직자 | [`support.html`](../../../design/pages/support.html) |
| `M1-S10` | `/support/[id]` | 개발자 문의 상세 · 스크린샷 열람 · 상태 갱신 | 작성자 본인 · `OWNER` | [`support-detail.html`](../../../design/pages/support-detail.html) |
| `M1-S11` | `/store/recipes` | 매장 레시피북 목록 (`M1-F8`) | 전 재직자 (`OWNER` 편집) | [`store-recipes.html`](../../../design/pages/store-recipes.html) |
| `M1-S12` | `/store/recipes/[id]` | 매장 레시피 상세 (확대 라이트박스 · 재료표) | 전 재직자 (`OWNER` 편집) | [`store-recipe-detail.html`](../../../design/pages/store-recipe-detail.html) |
| `M1-S13` | `/store/manuals` | 오픈·마감 매뉴얼 관리 (`M1-F9`) | 전 재직자 (`OWNER` 편집) | [`store-manuals.html`](../../../design/pages/store-manuals.html) |
| `M1-S14` | `/store/supplies` | 매장 필요 물품 목록·처리 (`M1-F10`) | 전 재직자 (`OWNER`/`MANAGER` 처리) | [`store-supplies.html`](../../../design/pages/store-supplies.html) |

### 1.2 바텀시트 / 모달 (11개 · `M1-B01` ~ `M1-B11`)

> 이 문서와 [TRD](trd.md)의 Server Action 이름은 접미사 `Action`을 생략한 표기다. 실제 export는 `openStoreAction`, `createManualAction`처럼 `…Action`이며, `redeemInviteCode`·`previewInviteCode`만 접미사가 없다.

| 시트 ID | 명칭 | 호출 위치 | 연결 서버 인터페이스 |
| :--- | :--- | :--- | :--- |
| `M1-B01` | GPS 출퇴근 체크 시트 | `M1-S03` `[내 출퇴근]` · `M1-S04` `[출근 체크 먼저 하기]` | `POST /api/attendance/verify-gps` (`lib/gps/verify.ts`) |
| `M1-B02` | 6자리 초대 코드 입력 & 본인 확인 | `M1-S01` 카카오 OAuth 복귀 직후 | `redeemInviteCode` |
| `M1-B03` | 출퇴근 시간 직접 기입 보정 | `M1-S05` `[퇴근 시간 직접 기입]` / `[출·퇴근 직접 기입]` / `[시각 수정]` | `adjustAttendance` (`409 PAYROLL_LOCKED` 가드) |
| `M1-B04` | 미출근 예정자 미근무 처리 | `M1-S05` `[미근무(결근/취소) 처리]` | `markShiftAbsent` (`409 PAYROLL_LOCKED` 가드) |
| `M1-B05` | 근무 일정 등록·수정 시트 | `M1-S06` `[일정 등록]` / `[수정]` (`OWNER`/`MANAGER`) | `createShift` / `updateShift` / `deleteShift` (`shifts`, `CLOSED`일 차단) |
| `M1-B06` | 대타·근무 변경 요청 시트 | `M1-S06` `[대타·변경 요청]` | `requestShiftChange` (본인/퇴사자/과거/마감일 차단) |
| `M1-B07` | 직원 등록·급여 형태(`HOURLY`/`MONTHLY`)·초대·퇴사 | `M1-S08` `[직원 등록]` · 직원 행 클릭 | `createStaffProfile` / `updateStaffPayProfile` / `updateStaffName` / `reissueInviteCode` / `deactivateStaff` |
| `M1-B08` | 레시피 등록·수정 시트 | `M1-S11` `[레시피 등록]` · `M1-S12` `[수정]` (`OWNER`) | `createRecipe` / `updateRecipe` / `deleteRecipe` (`recipes` + `recipe-images`) |
| `M1-B09` | 오픈·마감 매뉴얼 등록·수정 시트 | `M1-S13` `[매뉴얼 추가]` / `[수정]` (`OWNER`) | `createManual` / `updateManual` / `deleteManual` (`operation_manuals` + `manual-images`) |
| `M1-B10` | 필요 물품 3초 등록 시트 | `M1-S03`/`M1-S05`/`M1-S14` `[바로 등록]` / `[물품 등록]` | `createSupplyRequest` (`supply_requests`, `URGENT`만 디스코드 알림) |
| `M1-B11` | 월말 급여 조정(`±`) 시트 | `M1-S08` 급여 탭 직원별 `[조정 (+/-)]` (`OWNER`) | `confirmPayroll` 입력 파라미터 (`adjustment_amount`, `adjustment_note`) |

---

## 2. 전역 규칙 · 세션 가드 · 모바일 PWA 예외

### 2.1 전역 인증 및 RBAC 라우트 가드 (`frontend/src/proxy.ts` + Server Component)
1. **비로그인 (`auth.getUser() === null`):** `/auth` 외 모든 경로 → `/auth` 리다이렉트.
2. **로그인됨 · 프로필 미연결 (`profiles` 없음):** `/auth` 초대 코드 입력 시트(`M1-B02`)로 강제 이동.
3. **퇴사 처리 (`profiles.is_active === false`):** 모든 페이지 접근 시 `/auth/inactive` 강제 리다이렉트, 모든 API/Server Action `403 INACTIVE_PROFILE` 차단.
4. **권한 초과 접근:**
   - `CREW`가 `/operations/close`에, `OWNER`가 아닌 역할(`MANAGER`·`CREW`)이 `/admin`에 접근 → `/` 리다이렉트 + 토스트 `"접근 권한이 없습니다."`
   - `CREW`(당일 오픈 권한 없음)가 `/operations` 접근 → `/` 리다이렉트.
   - `OWNER`가 `/payroll` 접근 → `/admin?tab=pay` 리다이렉트.
   - 타인의 `/support/[id]` 접근(`CREW`/`MANAGER`) → `404` 또는 `/support` 리다이렉트.
   - `/store/recipes`, `/store/recipes/[id]`, `/store/manuals`, `/store/supplies`는 전 재직자 열람 가능하되, 레시피/매뉴얼 쓰기는 `OWNER`만, 필요 물품 구매 완료 토글은 `OWNER`/`MANAGER`만 허용한다.

### 2.2 모바일 PWA & 인터랙션 공통 규칙
- **영업일 표시.** 신규 출근·오픈은 한국시간 오전 6시 기준 영업일을 사용한다. 퇴근과 마감 화면에는 현재 날짜와 달라도 연결된 기록의 영업일을 표시한다.
- **Safe Area & 5탭 fit:** 모바일 하단 탭 바는 `padding-bottom: max(6px, env(safe-area-inset-bottom))`, 최대 5탭(`MANAGER`/`OWNER`)이 `390px` 폭에서 텍스트 줄바꿈 없이 균등 분배(`flex: 1; min-width: 0;`)되도록 배치하고, 메인 콘텐츠 하단은 `88px` 여백을 확보한다. 하단 플로팅 토스트는 모바일에서 `bottom: calc(76px + env(safe-area-inset-bottom))`으로 탭 바 위에 띄운다(홈 인디케이터가 있는 iOS PWA에서 탭 바를 덮지 않도록).
- **중복 제출 방지 (Double-Submit Guard):** 모든 쓰기 버튼(`출근 체크`, `매장 오픈`, `일일 마감`, `급여 확정`, `문의 접수`, `필요 물품 등록` 등)은 요청 진행 중 `disabled` + 로딩 텍스트로 전환.
- **오프라인 / 네트워크 단절:** `navigator.onLine === false`이면 앱 셸 헤더에 상단 경고 배너를 노출하고(`online` 이벤트로 자동 해제), 오프라인 출퇴근 체크·오픈/마감 저장을 차단한다 (서버 시각·GPS 검증 필수).
- **저장 요청 실패 시 입력 보존:** 모든 Server Action 호출은 클라이언트 공용 래퍼(`lib/actions/run-action.ts`의 `runAction`)를 경유한다. 오프라인이면 요청을 보내지 않고, 요청 도중 연결이 끊기거나 서버가 예외로 응답하면 라우트 오류 화면(`error.tsx`)으로 전환하지 않고 해당 화면의 인라인 오류·토스트로 안내한다. 마감 위저드·폼의 입력값과 진행 단계는 그대로 유지되어 재시도할 수 있어야 한다.
- **앱 복귀 시 최신 상태 갱신:** 매장 상태(전일 미마감·오늘 마감 여부 등)는 다른 직원의 행동으로 바뀌고 iOS 홈 화면 PWA에는 새로고침 UI가 없다. 앱 셸은 백그라운드 복귀(`visibilitychange`)·bfcache 복원(`pageshow`)·네트워크 복구(`online`) 시 현재 화면의 서버 데이터를 다시 받아 온다(`router.refresh()`, 연속 이벤트는 10초 간격으로 묶고 오프라인에서는 생략, 입력 중인 클라이언트 상태는 유지). 출퇴근 체크 시트는 열 때마다 갱신하며, 매장 마감 상태 때문에 출근이 막힌 경우 `마감 여부 다시 확인` 버튼을 제공한다. 갱신 요청이 네트워크 오류로 실패하면 화면 전체가 브라우저 오류 페이지로 바뀌므로, 이 갱신들은 정적 자산(`/manifest.json`) `HEAD` 요청으로 서버 도달을 먼저 확인한 뒤에만 실행하고(실패 시 화면 유지 · 다음 복귀 때 재시도 · 버튼은 인라인 오류 안내), 입력량이 많은 마감 위저드(`/operations/close`)는 자동 갱신 대상에서 제외한다.
- **가상 키보드 대응:** 바텀시트는 화면 키보드를 뺀 보이는 영역 안에만 놓고(`.sheet-overlay`, 높이는 보이는 영역의 88%까지), 제출 버튼은 시트 스크롤 영역의 아래쪽에 붙여 둔다(`.sheet-actions`). 입력 중에도 제출 버튼이 키보드 위에 보인다. 키보드로 보이는 영역이 줄면 초점이 간 입력칸을 제출 버튼 위로 옮긴다(`.sheet-scroll`). iOS Safari는 키보드가 올라와도 레이아웃 높이를 줄이지 않으므로 보이는 영역의 높이·위치(`visualViewport`)를 CSS 변수로 읽는다. Android Chrome은 `interactive-widget=resizes-content`로 레이아웃 높이가 줄어든다. ([#92](https://github.com/k-haechan/bulkuk/issues/92) `D-03`)
- **디스코드 알림 실패 격리:** 모든 저장 액션은 DB 커밋 성공 시 즉시 `200` 응답 + 성공 토스트를 표시하며, 백그라운드 `after(() => notifyDiscord(...))` 실패는 사용자 오류로 노출하지 않는다. (레시피·매뉴얼 편집 및 `NORMAL` 필요 물품 등록은 디스코드 알림을 발송하지 않음)

---

## 3. 화면별 상세 정의 (`M1-S01` ~ `M1-S14`)

> 🌐 **역할별 시나리오 분기 한눈에 보기:** [벌컥 M1 역할별 시나리오 와이어프레임 보드 ↗](https://bulkuk.pages.dev/design/)  
> 각 섹션의 **스크린샷 또는 `▶ 목업 보기 ↗` 링크를 클릭하면** 모바일·데스크톱 전환이 가능한 인터랙티브 목업 페이지(`mockup.html`)로 바로 이동합니다.

<a id="m1-s01"></a>
### `M1-S01` 온보딩 · 계정 연결 (`/auth`)
* **권한:** 비로그인 / 프로필 미연결 사용자 (사이드바·하단 탭 미노출 `authShell`)
* **진입/이탈:** 앱 최초 실행 → 카카오 OAuth 성공 → 기연결 재직자는 `/`, 퇴사자는 `/auth/inactive`, 최초 접속자는 `M1-B02` 초대 코드 시트 오픈.

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fauth.html"><img src="../../../design/captures/01_auth_default.png" width="190" alt="온보딩 기본 화면" /></a><br/>
      <b>Default · 9:16 온보딩</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fauth.html">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fauth.html%3Fmodal%3Dinvite-error"><img src="../../../design/captures/02_auth_invite_error.png" width="190" alt="초대 코드 만료 오류" /></a><br/>
      <b>Edge · 초대 코드 만료/중복 차단 (<code>M1-B02</code>)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fauth.html%3Fmodal%3Dinvite-error">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

| 상태 | UI 표현 및 동작 |
| :--- | :--- |
| **Default** | 9:16 생맥주 푸어 사진 + 공식 스택 로고 + `[카카오로 3초 시작하기]` (`#FAE100`) |
| **Loading** | OAuth 리다이렉트 중 버튼 비활성화 + `"카카오 로그인 연결 중…"` |
| **Error (OAuth 취소/실패)** | 상단 인라인 경고 `"카카오 로그인을 완료하지 못했습니다. 다시 시도해 주세요."` |
| **Error (중복 매핑 시도)** | `"이미 매장 계정에 연결된 카카오 계정입니다."` 안내 후 홈 이동 버튼 제공 |
| **Error (코드 입력 횟수 초과)** | 15분 안에 5번 틀리면 `"초대 코드를 여러 번 잘못 입력했습니다. 약 N분 뒤에 다시 시도해 주세요."` 인라인 안내. 그 시간 동안 조회·연결 모두 차단 |
| **Error (코드 조회 실패)** | 서버 조회(`lookup_invite_code`)가 실패하면 확인 카드 없이 `"초대 코드를 조회하지 못했습니다. 잠시 후 다시 시도해 주세요."` 인라인 안내 |

---

<a id="m1-s02"></a>
### `M1-S02` 퇴사자 접근 차단 (`/auth/inactive`)
* **권한:** `is_active = false` 계정 (`authShell`, 하단 탭 미노출)
* **구성:** `접근 제한 · 퇴사 처리` 로즈 배지 + `"비활성화된 계정입니다"` + 데이터 접근 불가 안내 + `[로그아웃]` 버튼.
* **보안 규칙:** 뒤로가기·직접 URL 입력(`/payroll` 등) 시도 시에도 서버 가드가 즉시 `/auth/inactive`로 재차단.

<table>
  <tr>
    <td align="center" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fauth-inactive.html"><img src="../../../design/captures/03_auth_inactive.png" width="190" alt="퇴사자 접근 차단" /></a><br/>
      <b>Edge · 퇴사 계정 즉시 차단</b> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fauth-inactive.html">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

---

<a id="m1-s03"></a>
### `M1-S03` 운영 홈 (`/`)
* **권한:** 전 재직자 (`OWNER` / `MANAGER` / `CREW`)
* **동적 우선순위 규칙:** 당일 `daily_operations`가 없고(`오픈 전`) 현재 사용자가 오픈 가능(`OWNER`, `MANAGER`, 또는 당일 `is_open_shift = true` `CREW`)한 경우, 최상단에 **오픈 안내 카드**(`[출근 체크 먼저 하기]` · `[오픈·마감으로 이동]`)를 히어로보다 먼저 노출한다. 오픈 매뉴얼 체크리스트(`M1-F9`)와 오픈 실행(`[매장 오픈 시작하기]`)은 홈이 아니라 `/operations`(`M1-S04`)에서 수행하며, 홈의 `전일 전달사항` 카드는 화면 하단에 둔다.

<table>
  <tr>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Downer%26state%3Dopen"><img src="../../../design/captures/04b_home_owner_open.png" width="165" alt="사장 운영 홈 영업 중" /></a><br/>
      <b>영업 중 (사장 5탭)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Downer%26state%3Dopen">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen"><img src="../../../design/captures/04_home_manager_open.png" width="165" alt="매니저 운영 홈 영업 중" /></a><br/>
      <b>영업 중 (매니저 5탭)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen"><img src="../../../design/captures/04c_home_crew_open.png" width="165" alt="크루 운영 홈 영업 중" /></a><br/>
      <b>영업 중 (크루 4탭)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Downer%26state%3Dbefore-open"><img src="../../../design/captures/05b_home_owner_before_open.png" width="165" alt="사장 오픈 전 홈" /></a><br/>
      <b>오픈 전 (사장 · GPS 오픈)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Downer%26state%3Dbefore-open">▶ 목업 보기 ↗</a>
    </td>
  </tr>
  <tr>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dbefore-open"><img src="../../../design/captures/05c_home_manager_before_open.png" width="165" alt="매니저 오픈 전 홈" /></a><br/>
      <b>오픈 전 (매니저 5탭)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dbefore-open">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dbefore-open"><img src="../../../design/captures/05_home_crew_before_open.png" width="165" alt="오픈 권한이 있는 크루 홈" /></a><br/>
      <b>오픈 전 (오픈 권한 크루)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dbefore-open">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dday0-empty"><img src="../../../design/captures/06_home_day0_empty.png" width="165" alt="Day-0 빈 상태" /></a><br/>
      <b>Edge · Day-0 빈 상태</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dday0-empty">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen%26offline%3D1"><img src="../../../design/captures/07_home_offline.png" width="165" alt="오프라인 단절" /></a><br/>
      <b>Edge · 오프라인 차단</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen%26offline%3D1">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

| 상태 | UI 표현 및 동작 |
| :--- | :--- |
| **Default (영업 중)** | 헤더 `[내 출퇴근]` → 매장 외관 히어로(`영업 중 · HH:MM 오픈`) → 4대 운영 지표(`내 출퇴근` · `현재 근무 중`(`CREW`는 `오늘 예정 근무`) · `필요 물품` · `대타·변경 결재`(`CREW`는 `내 급여`)) → **매장 필요 물품 퀵 카드**(`미처리 N건 · 긴급 M건` + `[바로 등록]` / `[목록]`) → `오늘의 근무자` 리스트 + `전일 전달사항` 크림지 카드 |
| **전달사항 카드 노출 범위** | `전일 전달사항` 카드는 전달사항을 읽을 수 있는 `OWNER`·`MANAGER`·당일 오픈 권한 `CREW`에게만 표시한다. 그 외 `CREW`에게는 카드를 숨긴다(읽을 수 없는 메모를 `"특이사항 없음"`으로 오인하지 않도록). |
| **Empty (Day-0 첫 영업일)** | `전일 전달사항` 카드: `"전일 특이사항이 없습니다."` / `오늘의 근무자`: `"이 영업일에 배정된 근무 일정이 없어요."` / `필요 물품`: `"부족한 소모품·재료를 3초 만에 등록해 주세요."` |
| **Warning (이전 영업일 미마감)** | 오전 6시 경계를 지나 이전 영업일이 열려 있으면 경고 배너와 관리자 마감 안내를 표시한다. 새 출근·오픈은 비활성화하고 미퇴근 직원에게는 기존 영업일의 `[퇴근하기]`를 제공한다. |
| **Loading** | 히어로·4대 지표·근무자 행 스켈레톤 카드 |

| UI 액션 | 조건 / 검증 | 서버 인터페이스 | 성공/실패 피드백 |
| :--- | :--- | :--- | :--- |
| `[내 출퇴근]` | 전 직원 (`OWNER` 선택) | `M1-B01` 시트 오픈 | — |
| `[매장 오픈 시작하기]` (`/operations`에서 실행) | `오픈 필수 매뉴얼(is_required) 전체 체크` + `전일 전달사항 확인 완료` 체크 + (`MANAGER`/`CREW`는 당일 출근 체크 완료 필수, `OWNER`는 `lib/gps/verify.ts` 공통 GPS 검증 통과) | `openStore` (`open_checklist_snapshot` 저장) | 성공 `"매장을 오픈했어요."` · 이전 영업일 미마감 `"이전 영업일 마감을 먼저 완료해 주세요."` · 같은 영업일 마감 완료 `"이미 마감한 영업일입니다."` |
| `[바로 등록]` (필요 물품) | 전 재직자 (온라인 상태) | `M1-B10` 시트 오픈 | `URGENT` 등록 시 `#오픈-마감` 알림 |

---

<a id="m1-s04"></a>
### `M1-S04` 오픈·마감 (`/operations`)
* **권한:** `OWNER` · `MANAGER` · 당일 오픈 권한 `CREW`

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations.html%3Frole%3Dmanager%26state%3Dbefore-open"><img src="../../../design/captures/11_ops_before_open_checklist.png" width="190" alt="오픈 전 필수 매뉴얼 체크" /></a><br/>
      <b>오픈 전 · 필수 매뉴얼 체크리스트</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations.html%3Frole%3Dmanager%26state%3Dbefore-open">▶ 오픈 전 목업 ↗</a> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations.html%3Frole%3Dmanager%26state%3Dopen">▶ 영업 중 목업 ↗</a>
    </td>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations.html%3Frole%3Dmanager%26state%3Dclosed"><img src="../../../design/captures/14b_ops_closed_record.png" width="190" alt="마감 완료 기록 및 새벽 마감 귀속" /></a><br/>
      <b>마감 완료 · 익일 01:15 단일 영업일 귀속 &amp; 체크 스냅샷</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations.html%3Frole%3Dmanager%26state%3Dclosed">▶ 마감 완료 목업 ↗</a>
    </td>
  </tr>
</table>

| 상태 | UI 표현 및 동작 |
| :--- | :--- |
| **오픈 전 (`!record`)** | 좌측: `전일 전달사항` 크림지 카드 + **오픈 매뉴얼 체크리스트(`필수 N건 남음` 배지)** + `[전일 전달사항 확인 완료]` 체크박스 + `[출근 체크 먼저 하기]`(미출근 시) 또는 `[매장 오픈 시작하기]` / 우측: `당일 근무 예정자` 목록(크루 `오픈 권한` 배지) |
| **영업 중 (`OPENED`)** | 타임라인(`매장 오픈 완료` · `오픈 매뉴얼 체크 스냅샷 N/M건` · `일일 마감 대기 · 새벽 마감 동일 영업일 귀속 안내`) + (`OWNER`/`MANAGER` 전용) `[관리자 일일 마감 시작]` → `/operations/close` |
| **마감 완료 (`CLOSED`)** | `마감 완료 기록`(오픈 시각·담당자, 마감 시각·담당자, **오픈/마감 체크 스냅샷 건수**, 내일 오픈 전달사항) + `마감 완료` 바이올렛 배지 |
| **이전 영업일 미마감 차단** | 이전 영업일이 `OPENED`면 새 오픈 버튼을 숨기고 관리자 마감 바로가기를 표시한다. |

---

<a id="m1-s05"></a>
### `M1-S05` 관리자 일일 마감 (`/operations/close`)
* **권한:** `OWNER` · `MANAGER` 전용 (`CREW` 차단)
* **정렬 규칙:** STEP 1 목록은 **미해결 건(`퇴근 미체크`, `미출근 예정자`)을 항상 최상단**으로 정렬한다. `OWNER` 프로필은 검증 대상에서 자동 제외한다.
* **2단계 위저드 스텝 전환 UX:** 모바일 세로 스크롤 부담을 줄이기 위해 상단 2단계 스텝 바(`STEP 1 · 출퇴근 확인` → `STEP 2 · 매뉴얼 · 전달`)와 하단 `[다음 단계 (STEP 2)]` / `[← 이전 단계 (STEP 1)]` 버튼으로 단계를 분리 전환한다. `STEP 1` 확인 완료 전에는 `STEP 2` 진입이 잠기며, `STEP 2`에서 `STEP 1`으로 되돌아가도 입력 중인 전달사항·체크 상태가 보존된다.
* **입력 초안 보존:** 위저드의 입력(진행 단계, 출퇴근 확인 체크, 동시 퇴근 선택, 직접 고친 휴게시간, 매뉴얼 체크, 전달사항)은 진행자·영업일 단위 초안으로 브라우저 탭 세션(`sessionStorage`)에 보관한다. `STEP 2`의 `[목록]`이나 하단 탭으로 화면을 벗어났다 돌아오거나 새로고침해도 그대로 복원되고, 마감이 완료되면 초안을 지운다. 영업일이나 계정이 바뀌면 이전 초안은 버리고 빈 화면에서 시작한다. 휴게시간은 사용자가 직접 고친 값만 보관·전송하므로 프리필 값이 서버의 기록·기본 휴게를 덮어쓰지 않는다. 복원한 `STEP 2`는 `STEP 1` 조건(미해결 0건 · 확인 체크)이 유지될 때만 표시한다.
* **오류 표시 위치와 제출 값:** 마감 제출 오류(GPS 측정 실패, 서버 거절, 네트워크 실패)는 화면 최상단이 아니라 `STEP 2` 제출 버튼 바로 위에 표시한다. 휴게시간 입력 오류처럼 `STEP 1`에서 고쳐야 하는 오류는 `STEP 1`으로 전환한 뒤 오류 위치로 스크롤한다. 동시 퇴근 GPS를 측정하는 동안 고친 입력도 제출에 포함한다(측정이 끝난 시점의 화면 값으로 마감 조건을 다시 검증하고, 조건이 깨졌으면 제출하지 않고 안내). 측정 중에는 `STEP 1`으로 돌아가는 상단 스텝 바와 `[← 이전 단계]`를 잠그고, 저장 요청이 진행되는 동안에는 `STEP 2` 입력을 잠근다.
* **화면을 벗어난 뒤의 마감 진행:** 마지막 마감 버튼을 누른 것이 마감 의사 표시이므로, GPS 측정이나 저장 요청이 끝나기 전에 화면을 벗어나도 그 마감 시도를 취소하지 않고 끝까지 진행한다. 제출 값은 측정이 끝난 시점의 초안에서 읽는다. 성공하면 초안을 지우고 `/operations`로 이동한다. 실패도 성공과 같은 무게로 알린다: 화면을 벗어난 사이 실패하면(GPS 측정 실패, GPS 정확도 낮음, 마감 조건 재검증 실패, 서버 거절·네트워크 실패) 사유를 같은 진행자·영업일 초안에 남긴 뒤 마감 화면(`/operations/close`)으로 자동 이동하고, 도착한 위저드가 복원된 `STEP 2`의 제출 버튼 위(휴게시간 입력 오류는 `STEP 1`)에 "화면을 벗어난 사이 마감이 완료되지 않았습니다. 다시 마감해 주세요. 사유: …"로 표시한다. 이동은 실패한 시도마다 한 번이고 기록을 쌓는 이동(`push`)이라 뒤로 가기는 있던 화면으로 돌아간다. 그때 이미 마감 화면에 돌아와 있으면 이동하지 않고 그 화면에 바로 표시한다. 이 안내는 한 번 표시한 뒤 초안에서 지우고, 다음 제출을 시작하거나 마감이 성공해도 지운다. 정확도가 낮은 좌표는 사용자 확인이 필요하므로 화면 밖에서 자동 제출하지 않고 실패로 남긴다. 시도가 끝나기 전에 위저드로 돌아오면 진행 상태(GPS 확인 중 · 저장 중)를 그대로 보여 주고 두 번째 제출을 받지 않는다.
* **매니저 본인 단독 마감 동시 퇴근 (`close_store` 원자적 RPC):** 마감 진행자가 `MANAGER`이고 본인의 당일 출근 기록이 `clock_out_at IS NULL` 상태인 경우, 강제 보정(`ADJUSTED`) 대신 **`[마감 완료 시 내 퇴근 동시 체크 (GPS 40m 검증 · NORMAL)]`** 옵션을 최상단 카드로 제공한다. 해당 옵션 체크 + `lib/gps/verify.ts` GPS 검증 통과 시 매니저 본인은 미해결 차단에서 제외되고, 최종 버튼이 **`[일일 마감 + 내 퇴근 완료하기]`**로 전환되어 마감과 `NORMAL` 퇴근을 원자적으로 동시 커밋한다.
* 대상 영업일의 정산월이 확정 상태(`payroll_runs`)면 근태 보정·미근무 처리를 비활성화한다. 서버는 `409 PAYROLL_LOCKED`를 반환한다. 잠금 표시는 사장과 매니저 모두 서버 전용 조회(`get_confirmed_payroll_months`)로 읽은 확정 월을 따른다([ADR-0027](../../adr/0027-매니저-급여-확정-월-잠금-표시-서버-전용-조회.md)). 오픈·마감 탭의 관리자 확인 항목에서 오픈 없이 지난 영업일의 미연결 근태를 보여준다. 이 목록의 조회가 실패하거나 매장 프로필·급여 확정 월 조회가 실패해 사장 제외와 `급여 확정 잠금` 표시를 보장할 수 없으면 보정 버튼이 있는 목록 대신 `확인이 필요한 출근 기록을 불러오지 못했어요` 안내와 `[다시 불러오기]`를 보여 준다(복구 목록과 함께 실패하면 안내는 하나로 합친다). 기존 `M1-B03`에서 실제 근무 시각과 휴게 또는 미근무 사유를 기록한다.
* **미근무로 확인한 출근 기록 (사장·매니저):** 미근무(`VOID`)로 확인한 기록이 있으면 관리자 확인 항목 아래에 접힌 목록 `미근무로 확인한 출근 기록 · N건`을 둔다. `N`은 전체 건수다. 지난 영업일 기록을 기간 제한 없이 최신순(영업일이 같으면 기록 ID 내림차순)으로 30건씩 보여 주며 사장 본인 기록은 뺀다. 30건을 넘으면 목록 아래에 `현재 / 전체 페이지`와 `[더 최근 기록]` · `[더 오래된 기록]`을 두고 `/operations?voidPage=N`으로 옮긴다. 페이지를 옮겨 온 화면은 목록을 펼쳐서 보여 준다. 복구로 건수가 줄어 요청한 페이지가 비면 마지막 페이지를 보여 준다. 이 목록은 사장·매니저 세션에서만 조회하고 크루 세션에서는 조회하지 않는다. 이 목록 조회가 실패하거나, 함께 쓰는 매장 프로필·급여 확정 월 조회가 실패해 사장 제외와 `급여 확정 잠금` 표시를 보장할 수 없으면(이때는 목록을 읽지 않는다) 빈 목록처럼 숨기지 않고 `미근무로 확인한 출근 기록을 불러오지 못했어요` 안내와 `[다시 불러오기]`를 보여 준다. 행마다 직원 이름, 영업일, `미근무` 배지, 남아 있는 출근·퇴근 시각, 확인한 사람과 사유를 보여 준다. `[실제 근무로 복구]`는 `M1-B03`을 복구 모드로 연다: `실제 근무 확정`/`미근무 · 무효 처리` 선택 없이 실제 근무로 고정하고, 안내 문구와 미근무 확인 사유를 보여 주며, 남아 있는 출퇴근 시각과 휴게(없으면 급여 조건의 기본 휴게)를 채우고, 사유 칩 `미근무 처리 착오` · `실제 근무 확인` · `현장 확인 후 보정`과 `[실제 근무로 복구하기]`를 둔다. 저장하면 `OO님의 미근무 기록을 실제 근무로 복구했어요.` 토스트를 띄운다. 급여를 확정한 달의 행은 버튼 대신 `급여 확정 잠금`을 표시한다. 목업(`design/pages/operations.html`)에는 이 목록과 미연결 근태 확인 항목이 없다. ([ADR-0021](../../adr/0021-미근무-확인-근태-복구와-근태-보정-기본-시각.md))

<table>
  <tr>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dopen"><img src="../../../design/captures/12_close_step1_unresolved.png" width="165" alt="STEP 1 미해결 차단" /></a><br/>
      <b>STEP 1 · 미해결 차단</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dopen">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok"><img src="../../../design/captures/13_close_manager_solo_clockout.png" width="165" alt="STEP 1 매니저 단독 마감 동시 퇴근" /></a><br/>
      <b>STEP 1 · 단독 동시 퇴근</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok%26step%3D2"><img src="../../../design/captures/13b_close_step2_checklist.png" width="165" alt="STEP 2 마감 매뉴얼 체크 및 전달사항" /></a><br/>
      <b>STEP 2 · 매뉴얼 · 전달</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok%26step%3D2">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dpayroll-locked"><img src="../../../design/captures/14_close_payroll_locked_409.png" width="165" alt="급여 확정 월 잠금" /></a><br/>
      <b>Edge · 급여 확정 잠금 (409)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dpayroll-locked">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

| 단계 / 요소 | 검증 및 활성화 조건 | 서버 인터페이스 |
| :--- | :--- | :--- |
| **STEP 1 · 매니저 동시 퇴근 카드** | `MANAGER` 본인 `clock_in != null && clock_out == null` 시 노출 · 체크 시 GPS 검증 필수 | `close_store` RPC (원자적 `CLOCK_OUT` + `CLOSED`) |
| **STEP 1 · 퇴근 미체크 행** (`clock_in != null && clock_out == null`) | 로즈 배지 `퇴근 미체크` + `[퇴근 시간 직접 기입]` → `M1-B03` (확정 월 잠금 시 비활성) | `adjustAttendance` |
| **STEP 1 · 미출근 예정자 행** (`shifts` 있음 · 출근 없음 · `!is_absent`) | 골드 배지 `미출근 예정자` + `[출·퇴근 직접 기입]`(`M1-B03`) 또는 `[미근무(결근/취소) 처리]`(`M1-B04`) | `adjustAttendance` / `markShiftAbsent` |
| **STEP 1 · 실제 휴게시간** | 시급제 근무 행에 직원별 `default_break_minutes`(기본 `0분 · 휴게 없음`)를 인라인 자동 프리필한다. 휴게가 없는 날은 별도 조작 없이 통과하며, 휴게 부여 시에만 인라인(`0분`/`30분`/`60분` 칩 또는 직접 입력)으로 수정한다. | `close_store` RPC (마감 시 일괄 확정. 마감 전 완료 근태의 `[시각 보정]`(`M1-B03`)에서 휴게만 고치면 `adjustAttendance`의 휴게 단독 보정) |
| **STEP 1 · 확인 체크박스** | 미해결 근태 0건, 시급제 휴게 값(기본 `0분` 프리필) 확인 완료. 동시 퇴근을 선택한 경우 최종 제출에서 GPS 검증 | `closeStore` 시 `attendance_confirmed_at` 기록 |
| **STEP 2 · 마감 매뉴얼 체크리스트 (`M1-F9`)** | `CLOSE` 페이즈 매뉴얼 목록 노출 · **`is_required = true` 전체 체크 필수** (필수 0건이면 통과) | `closeStore` (`close_checklist_snapshot` jsonb 영구 보존) |
| **STEP 2 · 미처리 필요 물품 요약 배너 (`M1-F10`)** | 현재 `NEEDED` 물품 건수·긴급 건수 노출 + `[물품 등록]`(`M1-B10`) / `[목록]` 이동 | — |
| **STEP 2 · 전달사항 입력** | `textarea` 최대 `1,000자` OR `[전달할 특이사항 없음]` 체크 시 `textarea` 비활성화 | `closeStore` (`closing_handover_memo`, `no_handover_issue`) |
| **`[일일 마감 완료하기]` / `[일일 마감 + 내 퇴근 완료하기]`** | `STEP 1 완료` AND `마감 필수 매뉴얼 전체 체크` AND (`전달사항` OR `특이사항 없음`) | `close_store` RPC → `/operations` 이동 |

---

<a id="m1-s06"></a>
### `M1-S06` 주간 근무표 · 대타/근무 변경 결재 (`/shifts`)
* **권한:** 전 재직자 (일정 등록·수정·삭제·결재 액션은 `OWNER`/`MANAGER` 전용)
* **탭 구성:** `주간 근무표` (`?tab=schedule`) · `변경 결재 · N` / `내 요청 · N` (`?tab=requests`)

<table>
  <tr>
    <td align="center" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fshifts.html%3Frole%3Dmanager"><img src="../../../design/captures/19_shifts_weekly.png" width="190" alt="주간 근무표" /></a><br/>
      <b>주간 근무표 CRUD &amp; 결재</b> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fshifts.html%3Frole%3Dmanager">▶ 주간 근무표 목업 ↗</a> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fshifts.html%3Frole%3Dmanager%26modal%3Dnew-shift">▶ 일정 등록 목업 ↗</a> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fshifts.html%3Frole%3Dmanager%26state%3Dno-open">▶ 오픈 없는 날 목업 ↗</a> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fshifts.html%3Frole%3Dmanager%26tab%3Drequests">▶ 변경 결재 목업 ↗</a>
    </td>
  </tr>
</table>

| 상태 / 액션 | 권한 및 동작 | 서버 인터페이스 |
| :--- | :--- | :--- |
| **주간 캘린더 탐색** | `← 이전 주` / `다음 주 →` / `[오늘]` · 모바일은 하루 한 줄(프로필 + 근무 시간), 데스크탑(`md` 이상)은 7칸(프로필 + 이름 + 근무 시간) · 영업일 상태 표시: `마감`(자물쇠) / `미마감` / `오픈 없음` / `영업 중` / `오늘` / `예정`(근무 일정이 없는 앞날은 상태 없이 `근무 일정 없음`만 표시). 영업일 상태를 불러오지 못하면(서버 전용 조회가 실패해 `CREW`가 마감한 영업일을 읽지 못하는 경우 포함) 오늘·지난 날의 상태를 비워 두고 상세에 `"영업일 상태를 불러오지 못했습니다."` 표시 · `오늘`은 서버 영업일(06:00 KST 경계) 기준 | `shifts` SELECT · `attendance_logs` SELECT · 영업일 상태 조회(`get_store_operation_states`) |
| **일자 칸의 근무 시간** | 지난 영업일·마감한 영업일: 실제 출퇴근 `xx:xx~xx:xx` / `xx:xx~퇴근 미체크` / `미근무` / `출근 기록 없음`(근무 일정은 있으나 출근 기록 없음) · 마감 전인 오늘: 출근한 사람은 `xx:xx~근무 중`, 아직 출근하지 않은 사람은 `예정 xx:xx~xx:xx`(오늘을 마감하면 마감한 영업일 표기를 따름) · 앞날: 근무 일정 `xx:xx~xx:xx` · 근무 일정 없이 출근한 사람도 표시 · 비어 있으면 지난 날 `근무 기록 없음`, 오늘·앞날 `근무 일정 없음` · 출퇴근 기록을 불러오지 못하면 `출근 기록 없음`·`근무 기록 없음`이라고 단정하지 않고 `예정 xx:xx~xx:xx`만 표시하며 상세에 `"출퇴근 기록을 불러오지 못했습니다."` 안내 · `CREW`는 본인 일정·기록만(RLS) | 위와 같음 |
| **일자 선택 → 타임라인 상세** | 선택한 일자 바로 아래(데스크탑은 7칸 아래 전체 폭)에 상세가 열림 · 제목: 지난 날·마감한 날 `M월 D일 (요일) 근무 기록`, 오늘·앞날 `근무 예정자` · `매장 영업` 줄(`오픈 hh:mm · 마감 hh:mm` / `· 미마감` / `· 영업 중`)과 사람별 줄(예정 = 점선, 실제 출퇴근 = 채운 막대) · 사람별 설명: 실제 시간 · `예정 xx:xx~xx:xx` · `휴게 N분`, 배지 `오픈 권한` / `일반 근무` / `보정` / `변경 결재 대기` · 안내: 오픈 기록 없는 지난 날 `"이 영업일은 매장 오픈 기록이 없습니다."`, 마감하지 않은 지난 날 `"이 영업일은 아직 마감하지 않았습니다."` · 일정별 `[대타·변경]` / `[수정]` / `[삭제]` 버튼은 이 상세 안에 노출(조건은 아래 행과 같음) | 위와 같음 |
| **`[일정 등록]` / `[수정]` / `[삭제]`** | `OWNER`/`MANAGER`만 노출 · **마감 완료(`CLOSED`)된 영업일은 등록·수정·삭제 전부 비활성화 + 서버 차단** · 이미 출근 기록(`attendance_logs`)이 존재하는 일정은 삭제 차단 · `[수정]`에서 담당자를 바꿀 때 결재 대기 요청이 있거나 출근 기록이 있으면 서버가 거부하고 안내 문구를 표시(시간만 고치는 수정은 허용) | `createShift` / `updateShift` / `deleteShift` |
| **`[대타·변경 요청]`** | `CREW`/`MANAGER` (본인 미래·미마감·미출근 예정 근무 존재 시) → `M1-B06` 시트 오픈 | `requestShiftChange` |
| **`[승인]` / `[반려]`** | `OWNER`/`MANAGER`만 노출, `PENDING` 최상단 정렬 · 마감 완료일·퇴사자/본인 대상 대타는 승인 차단 · 대타 직원에게 같은 영업일 일정이 이미 있으면 승인 차단 후 `"대타 직원에게 같은 영업일 근무 일정이 이미 있어 승인할 수 없습니다. …"` 안내 | `reviewShift` (`APPROVED` / `REJECTED`) |

---

<a id="m1-s07"></a>
### `M1-S07` 내 급여 (`/payroll`)
* **권한:** `CREW` · `MANAGER` (본인 행만 RLS 조회, `OWNER`는 `/admin?tab=pay`로 이동)

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fpayroll.html%3Frole%3Dmanager"><img src="../../../design/captures/20_payroll_monthly_manager.png" width="190" alt="월급제 매니저 급여" /></a><br/>
      <b>매니저 · 고정 월급제 (<code>MONTHLY</code>)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fpayroll.html%3Frole%3Dmanager">▶ 매니저(월급제) 목업 ↗</a>
    </td>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fpayroll.html%3Frole%3Dcrew"><img src="../../../design/captures/20b_payroll_hourly_crew.png" width="190" alt="시급제 크루 급여" /></a><br/>
      <b>크루 · 시급제 확정 전 집계 (<code>HOURLY</code>)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fpayroll.html%3Frole%3Dcrew">▶ 크루(시급제) 목업 ↗</a>
    </td>
  </tr>
</table>

| 상태 / 급여 형태 | UI 표현 및 동작 |
| :--- | :--- |
| **`MONTHLY` (고정 월급제 · 예: 매니저)** | 블루 배지 `고정 월급제 · MONTHLY` · `월 기본급` + `총 근무시간` + `월말 조정 금액/메모(±)`(확정 후 표시, 확정 전에는 `확정 시 반영`) + `근태 보정 건수` + 출퇴근 상세 내역 (출근 0건이어도 월 기본급 기준 표시) |
| **`HOURLY` (시급제 · 예: 크루)** | 완료 근태의 출퇴근 시각, 실제 휴게 분, 근무일별 적용 시급과 마감된 근무까지 합산한 금액을 표시한다. |
| **확정 전 (스냅샷 없음)** | 골드 배지 `확정 전 집계`. 금액 라벨은 급여 형태로 나눈다. `HOURLY`: `마감된 근무까지의 급여 (확정 전)` + 안내 `마감하지 않은 오늘 근무와 남은 근무 일정은 아직 포함되지 않아요.` / `MONTHLY`: `이번 달 월급 (확정 전)` + 안내 `근무 일수와 관계없이 월급 전액 기준이에요.` 예상 금액은 월말 예측치가 아니라 급여 인정 근태(마감된 영업일 또는 `no_open_resolution = 'WORKED'`)까지의 합계이며, `월말 조정 (±)`은 `확정 시 반영`으로 표시한다. |
| **확정 완료 (불변 스냅샷)** | 바이올렛 배지 `확정 완료 · 불변 스냅샷`, 금액 라벨 `최종 확정 정산 금액 (내부 정산 기준)`과 확정 일시. `payroll_snapshots`의 근무·계산 근거와 조정 내역을 내부 정산 내역으로 표시한다. |
| **지급 대상 아님 (스냅샷 없음)** | 관리자 정산과 같은 지급 대상 판정에서 빠지는 달(입사 전·퇴사 후)은 금액·배지·지표 대신 정산월과 `선택한 달은 근무 기간(입사일~퇴사일) 밖이라 급여 지급 대상이 아니에요. 입사일·퇴사일이 다르다면 사장님께 문의해 주세요.` 안내만 표시한다. |
| **Error (기록 조회 실패)** | 영업일 마감 상태·출퇴근 기록·급여 조건·입퇴사일·확정 급여 중 하나라도 불러오지 못하면(서버 전용 영업일 조회가 실패해 `CREW`가 마감한 영업일을 모두 읽지 못하는 경우 포함. `MANAGER`는 세션 조회로도 모두 읽으므로 해당하지 않음) 0원 등 금액·배지·지표 대신 `급여 계산에 필요한 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.` 경고와 `[다시 불러오기]`를 표시한다. 확정 스냅샷이 있으면 금액은 그대로 표시하고, 실시간 출퇴근 기록으로 채우는 출퇴근 상세(월급제)만 `출퇴근 상세 내역을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.` 경고로 바꾼다. |

---

<a id="m1-s08"></a>
### `M1-S08` 매장 관리 (`/admin`)

급여 화면은 아래 정산월 선택과 확정 조건을 기준으로 구현한다. 기존 캡처는 화면 배치를 보여준다.
* **권한:** `OWNER` 전용
* **서브 탭 3종 (`?tab=staff|pay|settings`, 화면 표시 순서는 `직원·초대 코드` → `월말 급여 확정` → `매장 설정`, 기본 탭 `staff`):**
  1. **`월말 급여 확정` (`pay`):**
     - 정산월 선택 후 지급 대상과 시급제·월급제 배지를 표시한다. 월중 퇴사자와 해당 월 지급 대상인 근태 0건 월급제 직원도 목록에 표시한다.
     - 미확정 월은 배지 `확정 전 집계`와 합계 라벨 `확정 전 합계 (N명)`, 안내 `시급제는 마감된 근무까지, 월급제는 월급 전액 기준`을 표시한다. 확정 월은 배지 `확정 완료 (잠금)`과 `총 확정 정산액 (N명)`을 표시한다.
     - 미확정 월에서는 직원별 `[조정 (+/-)]` 버튼(`M1-B11`)으로 보너스(+)·가불/공제(-) 및 사유 메모를 입력할 수 있으며, `total_pay = GREATEST(0, base_pay + adjustment_amount)` 하한을 보장한다.
     - 미확정 조정 입력은 입력한 사장 계정·정산월별로 브라우저 탭 세션(`sessionStorage`)에 임시 보관해(같은 탭에서 다른 계정으로 로그인해도 이어받지 않음), 관리자 탭 전환이나 미해결 근태 보정을 위해 화면을 떠났다 돌아와도 유지한다(서버 미전송 · 탭 종료, 확정 성공 또는 로그아웃 시 삭제 · 해당 월 지급 대상이 아닌 직원의 조정은 제외). 확정 버튼 옆과 확정 확인창에 `조정 N명 · 합계 ±X원`(없으면 `조정 없음`)을 표시해, 조정이 반영되지 않은 채 불변 스냅샷이 만들어지는 것을 막는다.
     - **입사월·퇴사월 월급제 안내:** 월급제는 일할 계산이 없어 입사월·퇴사월에도 월급 전액이 기본급으로 잡힌다([ADR-0008](../../adr/0008-시급제-월급제-혼합-정산-및-불변-급여-스냅샷.md)). 미확정 월에서 입사일이 정산월 1일보다 뒤인 월급제 직원은 행에 골드 배지 `입사월 · 월급 전액`을, 퇴사일(마지막 근무 영업일)이 정산월 말일보다 앞선 월급제 직원은 `퇴사월 · 월급 전액`을 표시하고, 조정 금액을 입력하면 `입사월 · 조정 반영` / `퇴사월 · 조정 반영`으로 바꾼다(같은 달에 입사하고 퇴사했으면 배지 두 개). 조정이 비어 있는 대상이 있으면 확정 버튼 위에 `입사월 월급제 N명(이름)은 일할 계산 없이 월급 전액이 잡혀 있습니다 …` / `퇴사월 월급제 N명(이름)은 …` 안내를 각각 띄우고, 확정 확인창에도 같은 대상을 `⚠`로 적는다. 1일에 입사한 직원, 말일에 퇴사한 직원, 시급제 직원은 해당하지 않으며, 확정을 막지는 않는다(일할 여부는 사장이 정한다).
     - **Error (기록 조회 실패):** 직원 목록·입퇴사일·급여 조건·출퇴근 기록·마감한 영업일·확정 기록(`payroll_runs`)·확정 급여 중 하나라도 불러오지 못하면 정산월 선택만 남기고, 배지·합계·지급 대상 목록·확정 버튼 대신 `급여 정산에 필요한 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.` 경고와 `[다시 불러오기]`를 표시한다. 읽지 못한 값을 `0원`·`0명`·미확정으로 읽지 않으며, 입력해 둔 조정 초안은 지우지 않는다.
     - `[선택한 월 급여 확정]`으로 `confirmPayroll`을 호출한다. 종료된 정산월을 대상으로 하며, 정산월 마지막 영업일 종료(익월 1일 오전 6시 KST) 이전에는 `"정산월 마지막 영업일 종료(익월 1일 오전 6시 KST) 이후 확정할 수 있습니다."` 안내를 표시하고 확정 버튼을 비활성화한다. `PAYROLL_UNRESOLVED` 응답은 확인이 필요한 날짜·직원·사유를 보여준다(사장 본인의 퇴근 미체크도 `퇴근 미체크 근태 존재`로 표시된다. 홈 헤더의 `퇴근 체크`가 날짜와 관계없이 남은 미퇴근 기록을 닫으므로, 매장 반경에서 퇴근 체크한 뒤 확정한다). 확정 후 불변 스냅샷을 표시하고 확정 월 보정을 잠근다.
  2. **`직원·초대 코드` (`staff`):** 직원 목록(이름·직급·월급/시급·상태 배지 `연결됨`/`초대 대기`/`퇴사 · 차단`), `[직원 등록]` 및 행 클릭 시 `M1-B07` 오픈. (`OWNER` 본인 계정은 비활성화/퇴사 차단)
  3. **`매장 설정` (`settings`):** 매장 기준 좌표 표시, `[현재 내 위치로 매장 좌표 설정]`, `GPS 허용 반경` 슬라이더(`30m ~ 50m`, 정수 `step=1`, 기본 `40m`) → `[허용 반경 및 매장 좌표 저장]`. 현재 위치 버튼은 좌표 입력만 채우며, 저장 버튼을 눌러야 반영된다. 매장 행을 읽지 못하면(조회 오류 또는 행 없음) 입력 폼과 저장 버튼 대신 `매장 좌표와 허용 반경을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.`와 `[다시 불러오기]`를 표시한다. 대체 좌표로 채우지 않는다.
     - **기본 근무 시간:** GPS 설정 아래에 `평일 (월~금)`·`주말 (토·일)` 슬라이더 두 개(`M1-B05`와 같은 30분 단위 슬라이더)와 `[기본 근무 시간 저장]`을 둔다. 근무 일정 등록 화면과 근태 보정 창(`M1-B03`)의 빈 시각 칸에 미리 놓이는 시간이며 이미 등록한 일정과 기록은 바뀌지 않는다. 처음 값은 평일 `17:00 ~ 23:00`, 주말 `17:00 ~ 익일 01:00`. GPS 설정과 따로 읽고 따로 저장한다. 이 값을 읽지 못하면 슬라이더와 저장 버튼 대신 `기본 근무 시간을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.`와 `[다시 불러오기]`를 표시하고, GPS 설정은 그대로 쓸 수 있다.

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fadmin.html%3Frole%3Downer%26tab%3Dpay%26modal%3Dadjust"><img src="../../../design/captures/21_admin_payroll_adjust.png" width="190" alt="사장 월말 급여 조정" /></a><br/>
      <b>월말 급여 조정 시트 (<code>M1-B11</code>)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fadmin.html%3Frole%3Downer%26tab%3Dpay%26modal%3Dadjust">▶ 조정 시트 목업 ↗</a> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fadmin.html%3Frole%3Downer%26tab%3Dsettings">▶ 매장 설정 목업 ↗</a>
    </td>
    <td align="center" width="50%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fadmin.html%3Frole%3Downer%26tab%3Dstaff"><img src="../../../design/captures/21b_admin_staff.png" width="190" alt="사장 직원 및 초대 코드 관리" /></a><br/>
      <b>직원 · 초대 코드 관리 (<code>M1-B07</code>)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fadmin.html%3Frole%3Downer%26tab%3Dstaff">▶ 직원·초대 목업 ↗</a>
    </td>
  </tr>
</table>

---

<a id="m1-s09"></a>
### `M1-S09` 개발자 문의 목록 · 작성 (`/support`)
* **권한:** 전 재직자
* **탭 구성:** `문의 작성` (`?tab=new`) · `내 문의 내역 · N건 진행 중` / `전체 문의 · N건 진행 중` (`?tab=list`)
* **입력 규칙:** 4유형(`BUG`/`FEATURE`/`HOWTO`/`URGENT`), 제목(`1~80자`), 내용(`1~1,000자`), 스크린샷 선택(`JPEG/PNG/WebP`, `1280px` 리사이즈 결과 `<= 5MB`, `inquiry-screenshots` 직접 업로드 · 접수하지 않은 첨부는 교체·`첨부 제거`·화면 이탈 시 Best-Effort 삭제), 비식별 `device_context` 자동 첨부.

<table>
  <tr>
    <td align="center" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fsupport.html%3Frole%3Dmanager"><img src="../../../design/captures/22a_support_form.png" width="190" alt="개발자 문의 작성 및 목록" /></a><br/>
      <b>4유형 선택 · 스크린샷 · 비식별 진단 자동 첨부</b> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fsupport.html%3Frole%3Dmanager">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

---

<a id="m1-s10"></a>
### `M1-S10` 개발자 문의 상세 (`/support/[id]`)
* **권한:** 작성자 본인(`CREW`/`MANAGER`) · 소속 매장 `OWNER` (디스코드 `#개발자-문의` Embed 링크 직접 랜딩)
* **구성:** 상태 배지(`접수됨`/`확인 중`/`해결됨`) + 본문 + 비공개 버킷 단기 Signed URL(5분) 스크린샷(만료 시 자리표시 + `[다시 불러오기]`) + 비식별 진단 정보 + 답변 메모 + (`OWNER` 전용) 상태 전환 및 답변 등록 폼.

<table>
  <tr>
    <td align="center" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fsupport-detail.html%3Fid%3Dinq-1%26role%3Downer"><img src="../../../design/captures/22_support_detail_signed_url.png" width="190" alt="개발자 문의 상세" /></a><br/>
      <b>단기 Signed URL · 진단 메타 · 답변 관리</b> · <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fsupport-detail.html%3Fid%3Dinq-1%26role%3Downer">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

---

### `M1-S11` ~ `M1-S14` `[매장]` 허브 (`M1-F8` ~ `M1-F10`)

<table>
  <tr>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-recipes.html%3Frole%3Downer"><img src="../../../design/captures/15_store_recipes_grid.png" width="165" alt="매장 레시피북" /></a><br/>
      <b><code>M1-S11</code> 레시피북</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-recipes.html%3Frole%3Downer">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-recipe-detail.html%3Fid%3Drec-perfect%26role%3Dcrew"><img src="../../../design/captures/16_store_recipe_detail_perfect.png" width="165" alt="레시피 상세" /></a><br/>
      <b><code>M1-S12</code> 레시피 상세</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-recipe-detail.html%3Fid%3Drec-perfect%26role%3Dcrew">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-manuals.html%3Frole%3Downer%26tab%3Dclose"><img src="../../../design/captures/17_store_manuals_close.png" width="165" alt="오픈 마감 매뉴얼" /></a><br/>
      <b><code>M1-S13</code> 오픈·마감 매뉴얼</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-manuals.html%3Frole%3Downer%26tab%3Dclose">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-supplies.html%3Frole%3Dmanager"><img src="../../../design/captures/18_store_supplies_urgent.png" width="165" alt="매장 필요 물품" /></a><br/>
      <b><code>M1-S14</code> 필요 물품</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-supplies.html%3Frole%3Dmanager">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

<a id="m1-s11"></a>
#### `M1-S11` 매장 레시피북 (`/store/recipes` · `M1-F8`)
* **권한:** 전 재직자 열람 · `OWNER`만 등록/수정/삭제
* **구성:** `[매장]` 허브 3분할 서브 네비(`레시피` | `매뉴얼` | `필요 물품 (N)`) + 카테고리 필터(`전체` / `주류` / `음식`) + 실시간 검색바(메뉴명·재료·설명) + 2열 썸네일 카드 그리드(사진 없는 항목은 카테고리 기본 아이콘 표시).
* **알림 정책:** 레시피 등록·수정·삭제 시 디스코드 알림을 발송하지 않는다.

<a id="m1-s12"></a>
#### `M1-S12` 매장 레시피 상세 (`/store/recipes/[id]` · `M1-F8`)
* **권한:** 전 재직자 열람 · `OWNER`만 `[수정]`/`[삭제]` 노출
* **구성:**
  1. 대표 사진 영역 (탭 시 전체 화면 확대 라이트박스, 사진 없으면 생략 · Signed URL 만료 등으로 불러오지 못하면 자리표시 + `[다시 불러오기]`)
  2. 재료 · 준비물 2열 테이블 (`ingredients jsonb`, 빈 배열 `[]`이면 섹션 생략)
  3. 따르는 방법 · 조리 가이드 (어두운 타치노미 바·주방 환경을 고려한 `15.5px` 이상 고대비 본문, 줄바꿈 유지)
  4. `OWNER` 삭제 시 확인 다이얼로그 + 연결된 `recipe-images` 스토리지 파일 Best-Effort 정리.

<a id="m1-s13"></a>
#### `M1-S13` 오픈·마감 매뉴얼 (`/store/manuals` · `M1-F9`)
* **권한:** 전 재직자 열람 · `OWNER`만 등록/수정/삭제
* **구성:** `[매장]` 허브 3분할 서브 네비 + `오픈 매뉴얼 (OPEN)` / `마감 매뉴얼 (CLOSE)` 세그먼트 탭 + `display_order` 순 아코디언 카드(`필수`/`참고` 배지, 상세 설명, 탭 확대 사진(불러오지 못하면 자리표시 + `[다시 불러오기]`), `OWNER` 수정/삭제 버튼).
* **운영 연동 규칙:** `is_required = true` 항목은 오픈(`/operations`) 및 일일 마감(`/operations/close` STEP 2)에서 모두 체크해야 진행 가능하며, 완료 시점의 체크 결과는 `daily_operations.open_checklist_snapshot` / `close_checklist_snapshot`에 영구 보존되어 추후 매뉴얼 수정·삭제가 과거 기록을 훼손하지 않는다.

<a id="m1-s14"></a>
#### `M1-S14` 매장 필요 물품 (`/store/supplies` · `M1-F10`)
* **권한:** 전 재직자 등록·열람 · `OWNER`/`MANAGER` 구매 완료/재오픈 토글 · `OWNER` 전체 수정·삭제 · `MANAGER`는 미완료(`NEEDED`) 항목 전체 수정·본인 등록 미완료 건만 삭제 · `CREW`는 본인 등록 미완료 항목만 수정·삭제 (`PURCHASED` 완료 이력 삭제는 `OWNER` 단독)
* **구성:**
  1. `[매장]` 허브 3분할 서브 네비 + `[물품 등록]` 버튼 (`M1-B10`)
  2. **구매 필요 (`NEEDED`) 목록:** `URGENT`(긴급) 최상단 우선 정렬 → 최신순. 항목명, 수량/규격 메모, 요청자·시각, `긴급` 로즈 배지, `[구매 완료]` 토글(`OWNER`/`MANAGER`), `[수정]`/`[삭제]`(권한자).
  3. **구매 완료 (`PURCHASED`) 아코디언:** 기본 접힘(`<details>`), 최근 30일/최대 30건 표시, 관리자 `[다시 필요로 되돌리기]` 재오픈 지원. `OWNER`만 완료 건의 `[수정]`(물품명·수량 메모·긴급 여부, 상태는 유지)과 `[삭제]`를 볼 수 있다.
* **알림 정책:** `URGENT`로 등록할 때만 `#오픈-마감` 채널에 `SUPPLY_URGENT_REQUESTED` 알림을 비동기 발송한다(`NORMAL` 및 구매 완료 처리는 미발송).

---

## 4. 바텀시트 상세 검증 및 예외 명세 (`M1-B01` ~ `M1-B11`)

### 핵심 GPS · 근태 예외 3종 미리보기 (`M1-B01`)

예시 캡처에는 과거 미마감 조건이 표시되어 있다. 구현에는 아래의 오전 6시 기준을 적용한다.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen%26sheet%3Dgps-fail"><img src="../../../design/captures/08_gps_radius_fail_78m.png" width="180" alt="GPS 반경 초과 78m" /></a><br/>
      <b>403 · 반경 초과 (78m)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen%26sheet%3Dgps-fail">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="33%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen%26sheet%3Dgps-accuracy"><img src="../../../design/captures/09_gps_accuracy_warn_65m.png" width="180" alt="GPS 정확도 불량 65m" /></a><br/>
      <b>Warn · 실내 정확도 (±65m)</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen%26sheet%3Dgps-accuracy">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="33%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dprev-unclosed%26sheet%3Dattendance"><img src="../../../design/captures/10_gps_prev_unclosed_409.png" width="180" alt="이전 영업일 미마감 차단" /></a><br/>
      <b>409 · 이전 영업일 미마감 차단</b><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dprev-unclosed%26sheet%3Dattendance">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

| 시트 ID | 입력 / 검증 규칙 | 주요 에러 · 엣지 케이스 대응 |
| :--- | :--- | :--- |
| **`M1-B01` GPS 출퇴근 체크** | `enableHighAccuracy: true`, `maximumAge: 0`, `timeout: 8000ms` 측정 → `POST /api/attendance/verify-gps` (`lib/gps/verify.ts` 공통 검증) | • 브라우저 위치 권한 거부 안내<br>• `accuracy > 50m`: 창가·입구 재측정 유도<br>• `403 OUT_OF_RADIUS`: 빨간 박스 `"허용 반경 초과"`<br>• `409 PREV_OPERATION_UNCLOSED`: 이전 영업일이 열린 경우 새 출근 차단<br>• `409 OPERATION_CLOSED`: 해당 영업일이 마감된 경우 신규 출근 차단<br>• `409 ALREADY_CLOCKED_IN` / `NOT_CLOCKED_IN` |
| **`M1-B02` 초대 코드 연결** | 6자리 코드(`minlength=6, maxlength=6`) → 본인 확인 카드 → `[내 정보 맞아요 · 시작하기]` | • 만료/사용 완료/오류 코드: `"유효하지 않거나 만료된 6자리 코드입니다."` 뒤에 `(남은 시도 N회)` 표시<br>• 계정당 15분에 5회 실패 시 조회·연결 차단 및 남은 대기 시간 안내<br>• 이미 연결된 카카오 계정 중복 매핑 차단 |
| **`M1-B03` 출퇴근 직접 기입** | 실제 출퇴근 시각(채워 두는 값의 우선순위: 실제 출퇴근 기록 > 근무 예정 시각 > 그 영업일(평일·주말)의 매장 기본 근무 시간. 매장 기본 퇴근 시각이 기록된 출근 시각보다 늦지 않으면 다음 날 01:00을 채움. 채울 퇴근 시각이 아직 오지 않았으면 현재 시각으로 채움), 시급제의 실제 휴게 분(기본 `default_break_minutes` · `0분` 프리필), 보정 사유. 지난 미연결 근태는 실제 근무(`WORKED`) 또는 미근무(`VOID`)를 선택. 미근무로 확인한 기록의 복구는 실제 근무로 고정 | • `퇴근 <= 출근` 차단<br>• 미래 영업일, 영업일(당일 06:00 ~ 다음 날 06:00) 밖의 출근 시각, 현재보다 늦은 퇴근 시각, 출근 후 24시간을 넘는 퇴근 시각 서버 차단(자정을 넘긴 새벽 퇴근은 허용)<br>• 확정 완료 월 수정 시도 시 **`409 PAYROLL_LOCKED`** 차단<br>• 저장 시 `ADJUSTED` 감사 로그(`adjusted_by`, `adjusted_at`, `adjustment_reason`) 영구 기록<br>• 완료 근태의 `[시각 보정]`에서 출근·퇴근 입력(시각·익일 여부)을 처음 값 그대로 두고 휴게만 바꾸면 휴게 단독 보정(`breakOnly`): 출퇴근 시각과 상태는 그대로 두고 보정자·보정 시각·사유를 기록하며 같은 알림을 보냄. 시각을 하나라도 바꾸면 위와 같은 전체 보정<br>• 매니저 본인 기록도 보정 가능(보정자에 본인 기록 · 알림 발송)<br>• 실제 근무 확인·복구의 휴게가 `0` 미만이거나 근무 시간을 넘으면 서버가 `INVALID_BREAK_MINUTES`로 차단 |
| **`M1-B04` 미근무 처리** | 미근무 사유 텍스트 필수 (칩 `개인 사정 결근`, `휴무·일정 취소` 등은 입력 보조) | • 확정 완료 월 변경 시 **`409 PAYROLL_LOCKED`** 차단<br>• 저장 시 `shifts.is_absent = true`, 급여 집계 제외 (단, 마감 전 실제 출근 또는 비-`VOID` 보정 시 `is_absent` 자동 해제) |
| **`M1-B05` 근무 일정 등록·수정** | 대상 직원(`OWNER` 제외 재직자), 영업일, `근무 시간` 슬라이더(손잡이 2개 = 출근·퇴근 예정 시각, 낮 12:00 ~ 익일 06:00 한 줄, 30분 단위, 위에 `17:00 ~ 익일 01:00` · `8시간` 표시), `오픈 권한 지정(is_open_shift)` 체크(대상이 크루일 때만 노출) | • 슬라이더가 출근·퇴근 사이를 최소 30분 띄움(`퇴근 <= 출근` 불가)<br>• 등록 화면을 열면 영업일이 평일(월~금)이면 평일, 주말(토·일)이면 주말 기본 근무 시간(`M1-S08` 매장 설정)이 놓임. 손잡이를 건드리기 전에 영업일을 바꾸면 그 요일의 기본 시간으로 다시 놓이고, 한 번이라도 옮긴 뒤에는 그대로 둠<br>• 수정 화면은 저장된 시각 그대로 엶. 30분 단위가 아닌 기존 시각(예: `23:10`)은 그대로 보이고, 손잡이를 옮긴 쪽만 30분 단위로 맞춤. 손대지 않고 저장하면 시각이 바뀌지 않음. 기본 축을 벗어난 기존 시각은 축을 정시 단위로 넓혀 표시<br>• 대상이 매니저면 `오픈 권한 지정` 체크를 숨기고 `false`로 저장(매니저는 출근 체크 후 항상 오픈 가능). 퇴사한 직원의 일정은 체크를 그대로 보여 줌<br>• 키보드: 손잡이에서 `←`/`→` 30분, `PageUp`/`PageDown` 1시간<br>• **마감 완료(`CLOSED`) 영업일 등록·수정·삭제 차단**<br>• 같은 직원·같은 영업일 일정이 이미 있으면 `"해당 직원은 이 영업일에 이미 근무 일정이 있습니다. 나눠 근무하는 날은 일정 한 건의 시간을 수정해 주세요."` 안내 후 차단<br>• 퇴사한 직원의 일정을 수정하면 대상 직원 칸에 `이름 (퇴사)`를 선택된 채로 표시하고, 그 이름이 선택된 동안 `"퇴사한 직원의 일정이에요. 담당자를 그대로 두면 시간을 고쳐 저장할 수 있어요."`를 안내. 담당자를 그대로 둔 수정은 저장되고, 다른 직원에게 넘길 때는 재직 중인 직원만 고를 수 있음(서버는 담당자를 바꾸지 않는 수정에서 재직 여부를 보지 않고, 퇴사자에게 새로 배정하면 `INVALID_SHIFT_PROFILE`로 거부) |
| **`M1-B06` 대타·변경 요청** | 본인 당일(미마감·미출근·미결근) 및 미래 영업일 일정만 선택 · 시간 변경(`근무 시간 변경 함께 요청` 체크 시 `희망 근무 시간` 슬라이더, `M1-B05`와 같은 방식 · 고른 일정의 현재 시각에서 시작) 또는 대타 직원 선택(본인·사장·퇴사자 제외), 사유 최대 `240자` | • 변경 가능 일정 0건 시 Empty 안내<br>• 본인/퇴사자/과거/마감일·기출근 요청 및 중복 `PENDING` 요청 서버 차단 (승인 시 원 담당자 출근·미근무 여부 재검사) |
| **`M1-B07` 직원·급여·초대·퇴사** | 이름(`1~20자`), 직급(`CREW`/`MANAGER`), **`pay_type` (`HOURLY`/`MONTHLY`)** 동적 분기 (시급·절사 단위·선택 기본 휴게 분(`default_break_minutes`, `0~480`분 정수, 기본 `0분`) 또는 월급, 급여 조건 적용일; 주휴·야간수당 M1 제외 — [ADR-0010](../../adr/0010-m1-영업일-급여-쓰기-권한.md)), 입사일·퇴사일, 연락처·계좌(PII 격리). 수정 모달의 연락처·계좌는 저장된 값을 화면에 내려받지 않는 쓰기 전용 입력이다(등록 여부도 표시하지 않음): 빈 칸은 유지, 새 값을 적으면 교체, `저장된 연락처 지우기` / `저장된 계좌번호 지우기`를 켜면 그 입력 칸을 비우고 잠근다(지우기와 새 값을 함께 보내지 않음). 수정 모달 맨 위 `이름` 칸에는 지금 이름을 채워 두며, 고쳐 저장하면 앞뒤 공백을 뺀 이름으로 바뀐다(재직·퇴사 직원 모두, 직급은 고칠 수 없음). 등록 창의 시급·월급 칸은 빈칸으로 시작하고, 수정 모달의 새 급여 조건은 지금 적용 중인 금액만 채운다(조건이 없거나 다른 급여 형태로 바꾸면 빈칸). 금액 칸에는 금액 예시 문구를 넣지 않는다 | • **`OWNER` 본인 비활성화(자폭) 영구 차단**<br>• 이름이 비었거나 공백뿐이거나 20자를 넘으면 이름 칸 아래 `직원 이름은 1~20자로 입력해 주세요.`를 띄우고 아무것도 저장하지 않음<br>• 시급·월급을 비운 채 저장하면 그 칸 아래 `시급을 입력해 주세요.` / `월급을 입력해 주세요.`를 띄우고 저장하지 않음<br>• 수정 모달은 급여·재직 정보를 먼저 저장하고, 이름이 바뀐 경우에만 이어서 이름을 바꾼다. 급여 쪽이 거부되면 이름도 바꾸지 않고, 이름만 실패하면 `이름은 바꾸지 못했어요. …`를 띄우고 창을 닫지 않음. 완료 안내는 새 이름으로 표시<br>• 이름을 고쳐도 확정 급여 금액은 그대로이며, 확정한 달의 명세도 새 이름으로 보임<br>• **초대 코드 재발급 시 기존 미사용 코드 자동 만료**<br>• 급여 설정 변경은 과거 `payroll_snapshots` 불변 금액에 무영향<br>• 퇴사일은 마지막 근무 영업일로 입력하며 급여를 이미 확정한 달의 날짜는 지정할 수 없음을 안내<br>• 월급제 직원의 퇴사일이 그 달 말일보다 앞서면 퇴사 처리 영역과 확인창에 `YYYY년 M월 급여에 월급 전액이 잡힙니다 … [조정 (+/-)]으로 차감` 안내 표시<br>• 연락처·계좌 지우기를 켠 채 저장하면 `OO님의 저장된 연락처·계좌번호를 지웁니다. 지운 값은 되돌릴 수 없어요. 계속할까요?` 확인창을 먼저 띄우고(취소하면 저장하지 않고 입력 유지), 완료 안내 끝에 `연락처·계좌번호는 비워 두었어요.`를 덧붙임. 퇴사 처리된 직원의 연락처·계좌도 같은 방법으로 지울 수 있음<br>• 퇴사일은 `[퇴사 처리]`로만 기록하며, 수정 모달에 퇴사일을 고치거나 지우는 조작부는 없음(재직 중인 직원에게 퇴사일이 있는 상태가 화면에서 생기지 않음) |
| **`M1-B08` 레시피 등록·수정** | 카테고리(`DRINK`/`FOOD`), 정렬 순서, 메뉴명(`1~60자`), 대표 사진(선택 · `recipe-images` UUID 경로), 재료 행 동적 추가/삭제(`[]` 허용), 설명(`1~1,500자`) | • 사진·재료 없이도 메뉴명+설명만으로 저장 가능<br>• 사진 교체/삭제 시 이전 스토리지 객체 Best-Effort 정리<br>• 5MB 제한은 `1280px` 리사이즈 결과에 적용(폰 카메라 원본 허용)<br>• 저장하지 않고 닫거나 교체·제거한 새 사진은 Best-Effort 삭제, 기존 저장 사진은 저장 전까지 유지 |
| **`M1-B09` 매뉴얼 등록·수정** | 구분(`OPEN`/`CLOSE`), 정렬 순서, 제목(`1~80자`), `필수 체크(is_required)` 토글, 참고 사진(선택 · `manual-images`), 상세 설명(선택) | • 수정·삭제 시 과거 영업일의 `open_checklist_snapshot` / `close_checklist_snapshot`은 불변 유지<br>• 참고 사진의 크기 제한·미저장 사진 정리는 `M1-B08`과 동일 |
| **`M1-B10` 필요 물품 3초 등록** | 물품명(필수 · `1~60자`), 수량·규격 메모(선택 · `80자`), 긴급도(`NORMAL` / `URGENT`) | • `URGENT`만 `#오픈-마감` 디스코드 비동기 알림 발송<br>• 오프라인 상태 등록 차단 |
| **`M1-B11` 월말 급여 조정** | 조정 금액(`±` 정수 · 보너스 양수 / 공제 음수), 조정 사유 메모(선택 · `120자`) | • 조정한 적이 없으면 금액 칸을 빈칸으로 연다(빈칸은 `0원`)<br>• 실시간 `GREATEST(0, 기본급 + 조정 금액)` 프리뷰 및 `total_pay >= 0` DB CHECK 하한 보장<br>• 확정 완료 월에서는 조정 불가<br>• 적용한 조정은 확정 전까지 정산월별 탭 세션에 임시 보관(탭 전환·화면 이탈 후 복귀 시 유지) |
