# Design System: Bulkuk (벌컥) M1 — 타치노미 매장 운영 PWA

송리단길 타치노미(스탠딩) 맥주집 **‘벌컥(Bulkuk)’**의 M1 내부 매장 운영 PWA를 위한 비주얼 테마, 컬러 토큰, 타이포그래피, 컴포넌트 스타일 및 모바일 레이아웃 단일 원본(Source of Truth)입니다.

---

## 1. Visual Theme & Atmosphere (비주얼 테마 및 무드)

**Modern Dark Operations with Warm Pub Accent (모던 다크 오퍼레이션 + 따뜻한 펍 포인트).** Linear·Toss 다크 모드의 정돈된 구조감과 선명한 숫자 가독성에, 동네 타치노미 생맥주집 특유의 경쾌하고 따뜻한 브랜드 감성을 결합합니다.

- **매장 환경 제약 (Dark-Mode First):** 어두운 타치노미 실내 조명과 자정 이후 새벽 마감 시간대에도 눈부심 없이 편안하게 조작할 수 있도록 깊은 다크 캔버스(`#0F1115`)를 기본으로 합니다.
- **표면 위계와 재질감 (Flat Layered Surfaces):** 과도한 드롭 섀도우나 흐릿한 글래스모피즘 대신, 표면 명도 단계(`#0F1115` → `#1A1D24` → `#242933`)와 선명한 `1px` 헤어라인 보더(`#2E3440`)로 위계를 구분합니다. 백드롭 블러(`backdrop-blur`)는 하단 고정 탭 바와 활성 바텀시트에만 절제해 사용합니다.
- **브랜드 포인트 (Bulkuk Identity):** 굵고 경쾌한 벌컥 커스텀 SVG 워드마크(`frontend/public/brand/`)와 맥주 앰버(`#F59E0B`) 포인트를 핵심 액션에 집중 배치해, 긴급 경고(퇴근 미체크·전일 미마감)와 시선이 충돌하지 않도록 설계합니다.
- **현장 원터치 동선 (One-Handed Speed):** 바쁜 오픈·마감 시간대에 한 손으로 빠르게 처리할 수 있도록 `52px–56px` 대형 CTA, 예정 시각 자동 프리필, 탭 한 번으로 고르는 사유 칩을 타이핑보다 우선합니다.

---

## 2. Color Palette & Roles (컬러 팔레트 및 역할)

### Primary Foundation (다크 베이스 & 구조 보더)
- **Midnight Taproom (`#0F1115`)**: 루트 앱 배경, PWA `background_color` / `theme_color`, 모달 백드롭 기준색.
- **Charcoal Counter (`#1A1D24`)**: 기본 카드, 리스트 컨테이너, 상태 패널, 바텀시트 본문 배경.
- **Elevated Slate (`#242933`)**: 보조 컨테이너, 입력창 내부(recessed input well), 세그먼트 컨트롤, 카드 눌림(pressed) 상태.
- **Hairline Steel (`#2E3440`)**: `1px` 카드 외곽선, 구분선, 입력창 테두리, 하단 탭 바 상단 구분선.

### Accent & Interactive (브랜드 포인트 & 인터랙션)
- **Draft Amber (`#F59E0B`)**: 핵심 브랜드 포인트 — 메인 CTA(`출근 체크하기`, `매장 오픈 시작하기`, `일일 마감 완료하기`), 활성 하단 탭, 핵심 운영 강조.
- **Amber Deep (`#D97706`)**: Draft Amber 버튼의 눌림(active/pressed) 상태.
- **Amber Tinted Surface (`#2A2112` / `rgba(245, 158, 11, 0.14)`)**: 오픈 담당 배정 안내 카드, 온보딩 본인 확인 강조 박스, 부드러운 포인트 배지 배경.
- **Kakao Brand Yellow (`#FEE500`)**: `/auth` 화면의 공식 `[카카오로 3초 시작하기]` OAuth 로그인 버튼에만 엄격히 제한 사용(텍스트 `#191919`).

### Typography & Text Hierarchy (텍스트 위계)
- **Foam White (`#F8FAFC`)**: 주요 제목, 직원명, 출퇴근 시각, 급여 합계 등 최우선 정보.
- **Mist Gray (`#94A3B8`)**: 보조 라벨, 직급 표기, 근무 예정 시간, 안내 문구.
- **Dim Ash (`#64748B`)**: 캡션, 감사 로그 보조 시각, 비활성 탭 아이콘, 입력창 placeholder.
- **Taproom Ink (`#0F1115`)**: Draft Amber(`#F59E0B`) 버튼 위의 고대비 다크 텍스트(WCAG AAA 가독성 확보).

### Functional Status States (다크 표면 최적화 상태 컬러)
- **Clocked-In / Approved Emerald (`#22C55E` on `#12261C`)**: `출근 완료`, GPS 허용 반경 이내(`≤ 40m`), 영업 중 라이브 상태, 대타·근무 변경 승인됨.
- **Clocked-Out / Info Cobalt (`#3B82F6` on `#142033`)**: `퇴근 완료`, 근무 종료 요약, `HOWTO`(사용법 문의) 배지.
- **Adjusted / Caution Orange (`#F97316` on `#2B1C12`)**: 관리자 근태 보정(`보정됨 · ADJUSTED`), 미출근 근무 예정자 경고, GPS 정확도 불량 재측정 유도.
- **Missing / Blocking Crimson (`#EF4444` on `#2B1418`)**: `퇴근 미체크`(마감 차단), GPS 허용 반경 초과 거절, 전일 마감 누락 경고 배너, 요청 반려, `BUG` 문의.
- **Closed / Immutable Violet (`#8B5CF6` on `#1F1833`)**: `마감 완료 · CLOSED`, 월말 급여 불변 스냅샷 확정, `URGENT`(긴급 매장 장애) 문의.

---

## 3. Typography Rules (타이포그래피 규칙)

- **Primary Sans-Serif — Pretendard / Inter:** 한글 가독성이 뛰어난 `Pretendard`와 영문·숫자 밸런스가 깔끔한 `Inter` 조합(fallback: `-apple-system, Apple SD Gothic Neo, Noto Sans KR, sans-serif`).
- **Tabular & Telemetry Figures — Inter Tabular / JetBrains Mono:** 실시간 서버 시각(`18:02`), GPS 측정 거리(`14m / 허용 40m`), 6자리 초대 코드(`8K4P2M`), 총 근무 시간(`6시간 30분`), 급여 금액(`₩1,420,000`)에는 반드시 `font-variant-numeric: tabular-nums` 고정폭 숫자를 적용합니다.
- **Brand Wordmark:** 스플래시, `/auth` 진입 화면, 상단 앱 바에서는 일반 텍스트 대신 `frontend/public/brand/`의 커스텀 SVG 워드마크(`bulkuk-logo-stacked-duotone.svg`, `bulkuk-wordmark-ko-amber.svg`)를 사용합니다.

| 역할 (Role) | 크기 / 행간 | 굵기 (Weight) | 자간 (Tracking) | 주요 용도 |
| :--- | :--- | :--- | :--- | :--- |
| **Display / Hero Metric** | `32px / 38px` | `700` (Bold) | `-0.03em` | 실시간 서버 시계, 당월 예상·확정 급여 합계 |
| **H1 — Screen Title** | `22px / 30px` | `700` (Bold) | `-0.02em` | 화면 최상단 타이틀 (`오픈·마감`, `근무표`, `내 급여`, `관리`) |
| **H2 — Section / Card Title** | `17px / 24px` | `600` (SemiBold) | `-0.015em` | 핵심 카드 헤더, 바텀시트 제목 |
| **H3 — Row / Item Title** | `15px / 22px` | `600` (SemiBold) | `-0.01em` | 직원명, 근무 일정 날짜, 문의 제목 |
| **Body** | `14px / 21px` | `400` / `500` | `0em` | 전일·익일 마감 전달사항, 확인 안내 문구, 문의 본문 |
| **Label / Badge** | `12px / 16px` | `600` (SemiBold) | `0.01em` | 상태 배지, 직급 필(pill), 스텝 표시 |
| **Caption / Micro** | `11px / 15px` | `500` (Medium) | `0.01em` | 하단 탭 라벨, 보정 감사 로그 시각, GPS 보조 설명 |

---

## 4. Component Stylings (컴포넌트 스타일)

- **Primary Action Button:** 전체 너비(`w-full`), 높이 `52px–56px`, 모서리 `14px`(`rounded-xl`), 배경 `#F59E0B`, 텍스트 `#0F1115` `16px` Bold. 비활성(disabled) 상태는 `#242933` 배경 + `#64748B` 텍스트로 표시하고, 바로 위/아래에 차단 사유를 명확히 안내합니다.
- **Secondary / Destructive Button:** 높이 `44px–48px`, 모서리 `12px`(`rounded-xl`). 보조 액션은 `#242933` 배경 + `1px solid #2E3440` 보더 + `#F8FAFC` SemiBold. 차단/경고 액션은 `#2B1418` 배경 + `1px solid rgba(239,68,68,0.4)` + `#EF4444` 텍스트.
- **Standard Card:** 배경 `#1A1D24`, `1px solid #2E3440` 헤어라인 보더, 모서리 `16px`(`rounded-2xl`), 내부 패딩 `16px–20px`. 무거운 그림자 대신 표면 대비와 타이포 위계로 정리합니다.
- **Status Badges & Chips:** `rounded-full` 또는 `rounded-lg`(`8px`), 높이 `24px–26px`, 좌우 패딩 `8px–10px`. 다크 틴트 배경 + 선명한 상태 텍스트(`12px` SemiBold) + 12px 아이콘 조합으로 색상 단독 의존을 피합니다.
- **Bottom Navigation Bar:** 하단 고정 높이 `64px` + iOS safe-area 여백, `#0F1115` `92%` 불투명도 + `12px` `backdrop-blur`, 상단 `1px solid #2E3440` 보더. 활성 탭 `#F59E0B`, 비활성 `#64748B`. 역할별 엄격 분기:
  - `CREW` (3탭): `홈` · `근무표` · `내 급여`
  - `MANAGER` (4탭): `홈` · `오픈·마감` · `근무표` · `내 급여`
  - `OWNER` (4탭): `홈` · `오픈·마감` · `근무표` · `관리`
- **Top App Bar:** 상단 고정 높이 `56px`, `#0F1115/92`. 좌측에 컴팩트 `벌컥` 앰버 워드마크 + 현재 영업일 상태 배지(`11.30 영업 중`), 우측에 공통 `[문의]` 아이콘 버튼(`/support`)과 역할 배지 배치.
- **Bottom Sheet (근태 보정 · 미근무 처리 · 대타 요청):** 상단 모서리 `24px`, `#1A1D24` 배경, 중앙 `36×4px` `#2E3440` 드래그 핸들, 근무표 예정 시각이 자동 프리필된 `#242933` 시간 입력창, 원터치 사유 칩(`퇴근 체크 누락`, `실내 GPS 오차`, `조기 퇴근`, `직접 입력`), 하단 고정 `#F59E0B` 저장 버튼.
- **Inputs & 6-Digit Invite Code:** 배경 `#242933`, `1px solid #2E3440`, 모서리 `12px`, 높이 `48px`, 포커스 시 `1.5px solid #F59E0B`. 6자리 초대 코드는 고정폭 6칸 셀(`48×56px`, 넉넉한 자간)로 구성합니다.
- **Domain Component — GPS 출퇴근 체크 히어로 카드:** 홈 최상단 핵심 카드. 실시간 서버 시각(`32px` tabular), 영업일 상태 배지, GPS 거리 상태 필(`매장 반경 이내 · 14m / 허용 40m` 초록 또는 `허용 반경 초과 · 78m` 빨강 + `[다시 측정하기]`), 원터치 `56px` 메인 CTA(`출근 체크하기` / `퇴근 체크하기`)를 하나의 집중된 카드로 묶습니다.
- **Domain Component — 일일 마감 2단계 체크리스트:** 상단 스텝 인디케이터(`STEP 1 출퇴근 확인·보정` → `STEP 2 내일 오픈 전달사항`). `퇴근 미체크`(빨강)와 `미출근 근무 예정자`(주황)를 최상단에 강조하고 `[퇴근 시간 직접 기입]`, `[출근·퇴근 직접 기입]`, `[미근무 처리]` 액션을 바로 배치해 미해결 건수가 0건이 될 때까지 `[일일 마감 완료하기]`를 안전하게 잠급니다.

---

## 5. Layout Principles (레이아웃 및 현장 용어 원칙)

- **모바일 퍼스트 PWA 캔버스:** `390×844px` 모바일 세로 뷰포트를 기준 설계로 하며, 데스크톱/태블릿에서는 `max-w-[430px] mx-auto` 중앙 고정 레이아웃으로 표시합니다.
- **간격 그리드 (`4px` / `8px` Baseline):**
  - 화면 좌우 안전 여백(horizontal gutter): `16px`
  - 카드 간 세로 간격: `12px`
  - 섹션 간 세로 여백: `24px`
  - 카드 내부 패딩: `16px`(리스트형) ~ `20px`(히어로·액션 카드)
- **터치 인체공학:** 모든 버튼·체크박스 행·헤더 아이콘은 최소 `48×48px` 터치 영역을 보장하며, 핵심 엄지 액션은 화면 하단 또는 카드 하단에 전체 너비로 배치합니다.
- **도메인 표준 용어 (Ubiquitous Language — 필수 준수):**
  - 근태: `출퇴근 체크`, `출근 체크`, `퇴근 체크`, `퇴근 미체크` (`타각` 금지)
  - 근무 일정: `근무표`, `근무 일정`, `오픈 담당`, `근무 예정자`, `대타·근무 변경` (`시프트` 금지)

---

## 6. Design System Notes for Stitch Generation

- **Atmosphere keywords:** Modern dark-mode mobile operations PWA, Midnight Taproom (`#0F1115`) canvas, Charcoal Counter (`#1A1D24`) hairline-bordered (`#2E3440`) cards, Draft Amber (`#F59E0B`) primary one-tap CTAs, Linear and Toss dark-mode clarity, crisp Korean Pretendard and Inter typography, tabular numeric readouts, warm neighborhood standing beer pub identity.
- **Canonical color anchors:** Midnight Taproom `#0F1115`, Charcoal Counter `#1A1D24`, Elevated Slate `#242933`, Hairline Steel `#2E3440`, Draft Amber `#F59E0B`, Foam White `#F8FAFC`, Mist Gray `#94A3B8`, Emerald `#22C55E`, Cobalt `#3B82F6`, Orange `#F97316`, Crimson `#EF4444`, Violet `#8B5CF6`, Kakao Yellow `#FEE500` (`/auth` login button only).
- **Reusable component prompts:**
  1. **GPS Attendance Hero Card:** A `16px` rounded `#1A1D24` card with a `1px solid #2E3440` hairline border displaying a `32px` tabular-nums live server clock, an Emerald proximity pill (`매장 반경 이내 · 14m / 허용 40m`), and a full-width `56px` Draft Amber (`#F59E0B`) rounded-xl button with bold `#0F1115` Korean label (`출근 체크하기`).
  2. **Closing Checklist & Adjustment Sheet:** A dark 2-step mobile closing checklist highlighting a Crimson `퇴근 미체크` employee row with an inline `[퇴근 시간 직접 기입]` trigger, paired with a `24px` top-rounded `#1A1D24` bottom sheet featuring prefilled `#242933` time inputs and pill-shaped Korean reason chips (`퇴근 체크 누락`, `실내 GPS 오차`, `조기 퇴근`).
  3. **Role-Scoped Bottom Tab Bar:** A `64px` fixed translucent `#0F1115` bottom navigation bar with a `1px solid #2E3440` top border and 4 crisp Korean icon-and-label tabs (`홈`, `오픈·마감`, `근무표`, `관리`), highlighting the active tab in Draft Amber (`#F59E0B`).
