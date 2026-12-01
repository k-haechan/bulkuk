# M1 화면 정의서 (Screen Specification)

* **마일스톤:** M1 (1차 선물 버전)
* **연관 문서:** [M1 PRD](prd.md) · [M1 TRD](trd.md) · [`DESIGN.md`](../../../DESIGN.md) · [`design/README.md`](../../../design/README.md)
* **목적:** `frontend/src/app/` Next.js App Router 구현 시 사람과 AI 코딩 에이전트가 모호함 없이 개발할 수 있도록 **화면별 상태(Default/Empty/Loading/Error/Disabled), 입력 검증, 서버 액션·API 매핑, 모바일 PWA 엣지 케이스**를 단일 원본으로 정의한다.

> **표준 용어 원칙 ([`AGENTS.md`](../../../AGENTS.md)):** 모든 UI 문구·토스트·안내는 `출퇴근 체크`(`출근 체크`/`퇴근 체크`/`퇴근 미체크`), `근무표`, `근무 일정`, `오픈 담당`, `근무 예정자`, `대타·근무 변경`을 사용한다. (`타각`, `시프트`, `퇴근 누락` 금지)

---

## 1. 화면 및 바텀시트 인벤토리

### 1.1 페이지 화면 (10개 · `M1-S01` ~ `M1-S10`)

| 화면 ID | Next.js 라우트 (`frontend/src/app/`) | 화면명 | 접근 권한 (RBAC) | 디자인 원본 (`design/pages/`) |
| :--- | :--- | :--- | :--- | :--- |
| `M1-S01` | `/auth` | 카카오 로그인 · 6자리 초대 코드 온보딩 | 비로그인 / 미연결 계정 | [`auth.html`](../../../design/pages/auth.html) |
| `M1-S02` | `/auth/inactive` | 퇴사자 접근 차단 안내 | `is_active = false` 계정 | [`auth-inactive.html`](../../../design/pages/auth-inactive.html) |
| `M1-S03` | `/` | 운영 홈 (현황 · 근무자 · 마감 노트 · 출퇴근) | 전 재직자 (`OWNER`/`MANAGER`/`CREW`) | [`home.html`](../../../design/pages/home.html) |
| `M1-S04` | `/operations` | 매장 오픈·마감 현황 | `OWNER` · `MANAGER` · 당일 오픈 담당 `CREW` | [`operations.html`](../../../design/pages/operations.html) |
| `M1-S05` | `/operations/close` | 관리자 2단계 일일 마감 | `OWNER` · `MANAGER` | [`operations-close.html`](../../../design/pages/operations-close.html) |
| `M1-S06` | `/shifts` | 주간 근무표 · 대타/근무 변경 결재 | 전 재직자 | [`shifts.html`](../../../design/pages/shifts.html) |
| `M1-S07` | `/payroll` | 내 급여 (당월 예상 · 확정 불변 스냅샷) | `CREW` · `MANAGER` | [`payroll.html`](../../../design/pages/payroll.html) |
| `M1-S08` | `/admin` | 매장 관리 (급여 확정 · 직원/초대 · GPS 설정) | `OWNER` 전용 | [`admin.html`](../../../design/pages/admin.html) |
| `M1-S09` | `/support` | 개발자 문의 작성 · 내 문의 내역 | 전 재직자 | [`support.html`](../../../design/pages/support.html) |
| `M1-S10` | `/support/[id]` | 개발자 문의 상세 · 스크린샷 열람 · 상태 갱신 | 작성자 본인 · `OWNER` | [`support-detail.html`](../../../design/pages/support-detail.html) |

### 1.2 바텀시트 / 모달 (7개 · `M1-B01` ~ `M1-B07`)

| 시트 ID | 명칭 | 호출 위치 | 연결 서버 인터페이스 |
| :--- | :--- | :--- | :--- |
| `M1-B01` | GPS 출퇴근 체크 시트 | `M1-S03` `[내 출퇴근]` · `M1-S04` `[출근 체크 먼저 하기]` | `POST /api/attendance/verify-gps` |
| `M1-B02` | 6자리 초대 코드 입력 & 본인 확인 | `M1-S01` 카카오 OAuth 복귀 직후 | `redeemInviteCode` |
| `M1-B03` | 출퇴근 시간 직접 기입 보정 | `M1-S05` `[퇴근 시간 직접 기입]` / `[출·퇴근 직접 기입]` / `[시각 수정]` | `adjustAttendance` |
| `M1-B04` | 미출근 예정자 미근무 처리 | `M1-S05` `[미근무(결근/취소) 처리]` | `markShiftAbsent` |
| `M1-B05` | 근무 일정 등록·수정 시트 | `M1-S06` `[근무 일정 등록]` (`OWNER`/`MANAGER`) | `shifts` INSERT / UPDATE Server Action |
| `M1-B06` | 대타·근무 변경 요청 시트 | `M1-S06` `[대타·변경 요청]` | `requestShiftChange` |
| `M1-B07` | 직원 등록·급여 규칙(`pay_rules`)·초대·퇴사 | `M1-S08` `[직원 등록]` · 직원 행 클릭 | `createStaffProfile` / 직원 수정·비활성화 Server Action |

---

## 2. 전역 규칙 · 세션 가드 · 모바일 PWA 예외

### 2.1 전역 인증 및 RBAC 라우트 가드 (`middleware.ts` + Server Component)
1. **비로그인 (`auth.getUser() === null`):** `/auth` 외 모든 경로 → `/auth` 리다이렉트.
2. **로그인됨 · 프로필 미연결 (`profiles` 없음):** `/auth` 초대 코드 입력 시트(`M1-B02`)로 강제 이동.
3. **퇴사 처리 (`profiles.is_active === false`):** 모든 페이지 접근 시 `/auth/inactive` 강제 리다이렉트, 모든 API/Server Action `403 INACTIVE_PROFILE` 차단.
4. **권한 초과 접근:**
   - `CREW`가 `/operations/close`, `/admin` 접근 → `/` 리다이렉트 + 토스트 `"접근 권한이 없습니다."`
   - `CREW`(당일 오픈 담당 아님)가 `/operations` 접근 → `/` 리다이렉트.
   - `OWNER`가 `/payroll` 접근 → `/admin?tab=pay` 리다이렉트.
   - 타인의 `/support/[id]` 접근(`CREW`/`MANAGER`) → `404` 또는 `/support` 리다이렉트.

### 2.2 모바일 PWA & 인터랙션 공통 규칙
- **Safe Area:** 모바일 하단 탭 바는 `padding-bottom: max(6px, env(safe-area-inset-bottom))`, 메인 콘텐츠 하단은 `88px` 여백 확보.
- **중복 제출 방지 (Double-Submit Guard):** 모든 쓰기 버튼(`출근 체크`, `매장 오픈`, `일일 마감`, `급여 확정`, `문의 접수` 등)은 요청 진행 중 `disabled` + 로딩 텍스트(`저장 중…` / `위치 검증 중…`)로 전환.
- **오프라인 / 네트워크 단절:** `navigator.onLine === false` 또는 fetch 네트워크 실패 시 상단 경고 배너 `"네트워크 연결이 불안정합니다. 연결 확인 후 다시 시도해 주세요."` 노출 (오프라인 출퇴근 체크 불가 — 서버 시각·GPS 검증 필수).
- **가상 키보드 대응:** 바텀시트(`<dialog>`) 내부 `.sheetbody`는 `max-height: 88dvh; overflow-y: auto;`로 스크롤 보장하여 iOS Safari 키보드 노출 시 제출 버튼 가림 방지.
- **디스코드 알림 실패 격리:** 모든 저장 액션은 DB 커밋 성공 시 즉시 `200` 응답 + 성공 토스트를 표시하며, 백그라운드 `after(() => notifyDiscord(...))` 실패는 사용자 오류로 노출하지 않는다.

---

## 3. 화면별 상세 정의 (`M1-S01` ~ `M1-S10`)

### `M1-S01` 온보딩 · 계정 연결 (`/auth`)
* **권한:** 비로그인 / 프로필 미연결 사용자 (사이드바·하단 탭 미노출 `authShell`)
* **진입/이탈:** 앱 최초 실행 → 카카오 OAuth 성공 → 기연결 재직자는 `/`, 퇴사자는 `/auth/inactive`, 최초 접속자는 `M1-B02` 초대 코드 시트 오픈.

| 상태 | UI 표현 및 동작 |
| :--- | :--- |
| **Default** | 9:16 생맥주 푸어 사진 + 공식 스택 로고 + `[카카오로 3초 시작하기]` (`#FAE100`) |
| **Loading** | OAuth 리다이렉트 중 버튼 비활성화 + `"카카오 로그인 연결 중…"` |
| **Error (OAuth 취소/실패)** | 상단 인라인 경고 `"카카오 로그인을 완료하지 못했습니다. 다시 시도해 주세요."` |
| **Error (중복 매핑 시도)** | `"이미 매장 계정에 연결된 카카오 계정입니다."` 안내 후 홈 이동 버튼 제공 |

---

### `M1-S02` 퇴사자 접근 차단 (`/auth/inactive`)
* **권한:** `is_active = false` 계정 (`authShell`, 하단 탭 미노출)
* **구성:** `접근 제한 · 퇴사 처리` 로즈 배지 + `"비활성화된 계정입니다"` + 데이터 접근 불가 안내 + `[로그아웃]` 버튼.
* **보안 규칙:** 뒤로가기·직접 URL 입력(`/payroll` 등) 시도 시에도 서버 가드가 즉시 `/auth/inactive`로 재차단.

---

### `M1-S03` 운영 홈 (`/`)
* **권한:** 전 재직자 (`OWNER` / `MANAGER` / `CREW`)
* **동적 우선순위 규칙:** 당일 `daily_operations`가 없고(`오픈 전`) 현재 사용자가 오픈 가능(`OWNER`, `MANAGER`, 또는 당일 `is_open_shift = true` `CREW`)한 경우, 최상단에 **크림지 `전일 전달사항` 카드 + 오픈 실행 블록**을 히어로보다 먼저 노출한다.

| 상태 | UI 표현 및 동작 |
| :--- | :--- |
| **Default (영업 중)** | 헤더 `[내 출퇴근]` → 매장 외관 히어로(`영업 중 · HH:MM 오픈`) → 4대 운영 지표(`근무 예정자`, `출근 체크`, `근태 확인`, `결재 대기/내 변경 요청`) → `오늘의 근무자` 리스트 + `전일 전달사항` 크림지 카드 |
| **Empty (Day-0 첫 영업일)** | `전일 전달사항` 카드: `"전일 특이사항이 없습니다."` / `오늘의 근무자`: `"이 영업일에 배정된 근무 일정이 없어요."` + (`OWNER`/`MANAGER`는 `[근무 일정 등록하기]` 링크) |
| **Warning (전일 미마감)** | 직전 영업일이 `OPENED` 상태이면 최상단에 빨간 경고 배너 `"MM월 DD일 마감이 완료되지 않았습니다."` + (`OWNER`/`MANAGER`는 `[관리자 마감 바로가기]`, `CREW`는 관리자 요청 안내) |
| **Loading** | 히어로·4대 지표·근무자 행 스켈레톤 카드 |

| UI 액션 | 조건 / 검증 | 서버 인터페이스 | 성공/실패 피드백 |
| :--- | :--- | :--- | :--- |
| `[내 출퇴근]` | 전 직원 (`OWNER` 선택) | `M1-B01` 시트 오픈 | — |
| `[매장 오픈 시작하기]` | `전일 전달사항 확인 완료` 체크 + (`MANAGER`/`CREW`는 당일 출근 체크 완료 필수, `OWNER`는 GPS `VERIFY_OPEN` 통과) | `openStore` | 성공: `"매장을 오픈했어요."` · `409`: `"전일 마감을 먼저 완료해 주세요."` |
| 4대 지표 카드 클릭 | 권한별 분기 | `/shifts`, 출근 현황 시트, 근태 확인 시트(`/operations/close` 연결) | — |

---

### `M1-S04` 오픈·마감 (`/operations`)
* **권한:** `OWNER` · `MANAGER` · 당일 오픈 담당 `CREW`

| 상태 | UI 표현 및 동작 |
| :--- | :--- |
| **오픈 전 (`!record`)** | 좌측: `전일 전달사항` 크림지 카드 + `[전일 전달사항 확인 완료]` 체크박스 + `[출근 체크 먼저 하기]`(미출근 시) 또는 `[매장 오픈 시작하기]` / 우측: `당일 오픈 담당` 목록 |
| **영업 중 (`OPENED`)** | 타임라인(`매장 오픈 완료` · `전일 전달사항 확인` · `일일 마감 대기 · 새벽 마감 동일 영업일 귀속 안내`) + (`OWNER`/`MANAGER` 전용) `[관리자 일일 마감 시작]` → `/operations/close` |
| **마감 완료 (`CLOSED`)** | `마감 완료 기록`(오픈 시각·담당자, 마감 시각·담당자, 내일 오픈 전달사항) + `마감 완료` 바이올렛 배지 |
| **전일 미마감 차단** | 직전 영업일 `OPENED` 잔류 시 신규 오픈 버튼 숨김 + 경고 배너 + `[관리자 마감 바로가기]` |

---

### `M1-S05` 관리자 일일 마감 (`/operations/close`)
* **권한:** `OWNER` · `MANAGER` 전용 (`CREW` 차단)
* **정렬 규칙:** STEP 1 목록은 **미해결 건(`퇴근 미체크`, `미출근 예정자`)을 항상 최상단**으로 정렬한다. `OWNER` 프로필은 시급제 검증 대상에서 자동 제외한다.

| 단계 / 요소 | 검증 및 활성화 조건 | 서버 인터페이스 |
| :--- | :--- | :--- |
| **STEP 1 · 퇴근 미체크 행** (`clock_in_at != null && clock_out_at == null`) | 로즈 배지 `퇴근 미체크` + `[퇴근 시간 직접 기입]` → `M1-B03` | `adjustAttendance` |
| **STEP 1 · 미출근 예정자 행** (`shifts` 있음 · `attendance_logs` 없음 · `!is_absent`) | 골드 배지 `미출근 예정자` + `[출·퇴근 직접 기입]`(`M1-B03`) 또는 `[미근무(결근/취소) 처리]`(`M1-B04`) | `adjustAttendance` / `markShiftAbsent` |
| **STEP 1 · 확인 체크박스** | 미해결 건수 `0건`일 때만 체크박스 활성화 (`disabled` 시 안내 문구 유지) | 로컬 상태 → `closeStore` 시 `attendance_confirmed_at` 기록 |
| **STEP 2 · 전달사항 입력** | `textarea` 최대 `1,000자` OR `[전달할 특이사항 없음]` 체크 시 `textarea` 비활성화 | `closeStore` (`closing_handover_memo`, `no_handover_issue`) |
| **`[일일 마감 완료하기]` 버튼** | `STEP 1 미해결 === 0` AND `STEP 1 체크 완료` AND (`전달사항 trim().length > 0` OR `특이사항 없음 체크`) | `closeStore` → 성공 시 `/operations` 이동 + `"일일 마감을 완료했어요."` |

---

### `M1-S06` 주간 근무표 · 대타/근무 변경 결재 (`/shifts`)
* **권한:** 전 재직자 (일정 등록·결재 액션은 `OWNER`/`MANAGER` 전용)
* **탭 구성:** `주간 근무표` (`?tab=schedule`) · `변경 결재 · N` / `내 요청 · N` (`?tab=requests`)

| 상태 / 액션 | 권한 및 동작 | 서버 인터페이스 |
| :--- | :--- | :--- |
| **주간 캘린더 탐색** | `← 이전 주` / `다음 주 →` / `[오늘]` · 일자 선택 시 해당 영업일 `근무 예정자` 목록 표시 (`오픈 담당` 골드 배지 / `일반 근무` 배지) | `shifts` SELECT |
| **Empty (일정 0건)** | `"배정된 근무 일정이 없습니다."` | — |
| **`[근무 일정 등록]`** | `OWNER`/`MANAGER`만 노출 → `M1-B05` 시트 오픈 | `shifts` INSERT |
| **`[대타·변경 요청]`** | `CREW`/`MANAGER` (본인 예정 근무 존재 시) → `M1-B06` 시트 오픈 | `requestShiftChange` |
| **`[승인]` / `[반려]`** | `OWNER`/`MANAGER`만 노출, `PENDING` 상태 요청 최상단 정렬 · `[승인]` 시 대타 직원(`profile_id`) 또는 예정 시각 즉시 반영 | `reviewShift` (`APPROVED` / `REJECTED`) |

---

### `M1-S07` 내 급여 (`/payroll`)
* **권한:** `CREW` · `MANAGER` (본인 행만 RLS 조회, `OWNER`는 `/admin?tab=pay`로 이동)

| 상태 | UI 표현 및 동작 |
| :--- | :--- |
| **실시간 예상 (미확정 월)** | 골드 배지 `실시간 예상` · `CLOSED` 마감 확정 근무 + 잔여 예정 근무 합산 예상 금액 · 확정 근무 시간 / 적용 시급 / 근태 보정 건수 / 급여 규칙 요약(`pay_rules`) + 출퇴근 상세 내역(`보정됨` 배지 포함) |
| **확정 완료 (불변 스냅샷)** | 바이올렛 배지 `확정 완료` · `payroll_snapshots` 불변 데이터 표시 + `"월말 확정 시점의 불변 스냅샷입니다."` 안내 |
| **Empty (근무 기록 없음)** | 총액 `0원` + 출퇴근 상세 `"조회할 출퇴근 기록이 없습니다."` |

---

### `M1-S08` 매장 관리 (`/admin`)
* **권한:** `OWNER` 전용
* **서브 탭 3종 (`?tab=pay|staff|settings`):**
  1. **`월말 급여 확정` (`pay`):** 월 선택 셀렉터, 전 직원 예상/확정 인건비 합계 및 직원별 확정 근무 시간·보정 건수, `[이번 달 급여 확정]` → 확인 다이얼로그 → `confirmPayroll` (확정 후 버튼 숨김, `확정일 YYYY-MM-DD · 불변 스냅샷 보관 중` 표시).
  2. **`직원·초대 코드` (`staff`):** 직원 목록(이름·직급·시급·상태 배지 `연결됨`/`초대 대기`/`퇴사 · 차단`), `[직원 등록]` 및 행 클릭 시 `M1-B07` 오픈.
  3. **`매장 GPS 설정` (`settings`):** 매장 기준 좌표 표시, `[현재 내 위치로 매장 좌표 설정]`(Geolocation 측정 후 확인 저장), `GPS 허용 반경` 슬라이더(`30m ~ 50m`, 정수 `step=1`, 기본 `40m`) → `[허용 반경 저장]` (`stores` UPDATE).

---

### `M1-S09` 개발자 문의 목록 · 작성 (`/support`)
* **권한:** 전 재직자
* **탭 구성:** `문의 작성` (`?tab=new`) · `내 문의 내역 · N건 진행 중` / `전체 문의 · N건 진행 중` (`?tab=list`)

| 필드 / 액션 | 유효성 및 규칙 | 서버 인터페이스 |
| :--- | :--- | :--- |
| **문의 유형** (`category`) | 필수 라디오 칩 4종: `BUG`(버그·오류) / `FEATURE`(기능 제안) / `HOWTO`(사용법 문의) / `URGENT`(긴급 장애 — 개발자 멘션) | `createSupportInquiry` |
| **제목** (`title`) | 필수, `1 ~ 80자` | `createSupportInquiry` |
| **상세 내용** (`description`) | 필수, `1 ~ 1,000자` | `createSupportInquiry` |
| **스크린샷 첨부** | 선택, 허용 MIME(`image/jpeg`, `image/png`, `image/webp`), 최대 `5MB` · 업로드 전 클라이언트 `1280px` 리사이즈 후 Supabase Storage `inquiry-screenshots` 직접 업로드 (업로드 실패 시 경고 후 텍스트만 접수 가능) | Supabase Storage Direct Upload → `screenshot_path` |
| **자동 진단 정보** (`device_context`) | 읽기 전용 비식별 카드 자동 첨부 (`route`, `user_agent`, `is_pwa`, `app_version`, `last_gps_accuracy` — PII·토큰 제외) | `createSupportInquiry` |
| **문의 카드 클릭** | 상세 화면 `M1-S10` (`/support/[id]`) 이동 | — |

---

### `M1-S10` 개발자 문의 상세 (`/support/[id]`)
* **권한:** 작성자 본인(`CREW`/`MANAGER`) · 소속 매장 `OWNER` (디스코드 `#개발자-문의` Embed 링크의 직접 랜딩 페이지)
* **구성:**
  1. 상단 `[← 문의 목록]` + 문의 유형·처리 상태 배지 (`접수됨` / `확인 중` / `해결됨`)
  2. 작성자·역할·접수 시각 + 본문 상세 내용
  3. **첨부 스크린샷 섹션:** `screenshot_path`가 존재하면 서버 컴포넌트에서 **단기 Signed URL(예: 5분)** 발급 후 이미지 렌더링 (`비공개 버킷 · 단기 Signed URL` 배지 표시)
  4. **비식별 진단 정보(`device_context`):** 발생 화면 경로, OS/브라우저, PWA 여부, 앱 버전, 최근 GPS 정확도
  5. **처리 답변 메모(`resolution_note`):** 답변 등록 시 초록 강조 카드로 표시
  6. **`OWNER` 전용 관리 액션:** 상태 전환(`[확인 중으로 변경]` / `[해결 완료 처리]`) + 답변 메모 입력 폼 → `support_inquiries` UPDATE

---

## 4. 바텀시트 상세 검증 및 예외 명세 (`M1-B01` ~ `M1-B07`)

| 시트 ID | 입력 / 검증 규칙 | 주요 에러 · 엣지 케이스 대응 |
| :--- | :--- | :--- |
| **`M1-B01` GPS 출퇴근 체크** | `enableHighAccuracy: true`, `maximumAge: 0`, `timeout: 8000ms` 측정 → `POST /api/attendance/verify-gps` | • 브라우저 위치 권한 거부: `"브라우저 설정에서 위치 권한을 허용해 주세요."`<br>• `accuracy > 50m`: `"GPS 정확도가 낮습니다(±Xm). 창가·입구 쪽에서 [위치 다시 측정하기]를 눌러 주세요."`<br>• `403 OUT_OF_RADIUS`: 빨간 박스 `"허용 반경 초과 (현재 Xm · 허용 40m)"` + `[위치 다시 측정하기]`<br>• `409 PREV_OPERATION_UNCLOSED`: `"전일 마감이 18시간 이상 완료되지 않아 출근 체크가 차단되었습니다."`<br>• `409 ALREADY_CLOCKED_IN` / `NOT_CLOCKED_IN`: 최신 상태 재조회 후 안내 |
| **`M1-B02` 초대 코드 연결** | 6자리 코드(`minlength=6, maxlength=6`, 대문자/숫자 자동 정리) → 매핑 대상 이름·직급 확인 카드 노출 → `[내 정보 맞아요 · 시작하기]` | • 만료/사용 완료/오류 코드: `"유효하지 않거나 만료된 6자리 코드입니다. 사장님께 재발급을 요청해 주세요."` |
| **`M1-B03` 출퇴근 직접 기입** | 실제 출근·퇴근 시각(기본값: 근무표 예정 시각 자동 프리필), `자정 경과(익일 새벽 퇴근)` 체크박스, 보정 사유 칩 필수 선택 | • `퇴근 시각 <= 출근 시각`: 제출 차단 + `"퇴근 시각이 출근 시각보다 늦어야 해요."`<br>• 저장 시 `status = 'ADJUSTED'`, `adjusted_by`, `adjusted_at`, `adjustment_reason` 영구 기록 |
| **`M1-B04` 미근무 처리** | 미근무 사유 칩 필수 (`개인 사정 결근`, `휴무·일정 취소`, `조기 취소`, `대타 교체 미반영`) | • 저장 시 `shifts.is_absent = true`, 급여 집계 제외, STEP 1 미해결 카운트 즉시 감소 (`[미근무 취소]`로 마감 전 원복 가능) |
| **`M1-B05` 근무 일정 등록** | 대상 직원(`OWNER` 제외 재직자), 영업일(`YYYY-MM-DD`), 출근·퇴근 시각, `자정 경과` 체크, `당일 오픈 담당 지정(is_open_shift)` 체크 | • `퇴근 <= 출근` 검증 차단<br>• 저장 즉시 `shifts` 반영 + 해당 일자 오픈 담당 `CREW` 홈에 오픈 카드 동적 활성화 |
| **`M1-B06` 대타·변경 요청** | 본인 미래 미출근 근무 일정만 선택 가능 · 유형(`근무 시간 변경` 시 희망 출/퇴근 시각 + 자정 경과, `대타 요청` 시 본인·사장·퇴사자 제외 대타 직원 선택), 사유 최대 `240자` | • 변경 가능한 예정 근무 0건 시 `"변경할 본인 예정 근무 일정이 없습니다."` Empty 표시<br>• 이미 `PENDING` 요청이 걸린 근무 일정은 중복 요청 목록에서 제외 |
| **`M1-B07` 직원·급여·초대·퇴사** | 이름(`1~20자`), 직급(`CREW`/`MANAGER`), 기본 시급(`>= 0`), **`pay_rules` 구조화 설정**(휴게시간 공제 `STATUTORY`/`NONE`, 야간수당 토글, 주휴수당 토글, 원 단위 절사 `10원`/`1원`), 연락처·계좌번호(선택, PII 격리) | • 미연결 직원: `[6자리 초대 코드 발급]` + `[카톡 공유용 복사]` 노출<br>• `[퇴사 처리]` 확인 후 `is_active = false` 즉시 차단 (재직 복구 가능)<br>• 시급·`pay_rules` 변경은 **과거 `payroll_snapshots` 불변 금액에 영향을 주지 않음** |
