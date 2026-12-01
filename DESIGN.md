# Design System: Bulkuk (벌컥) M1 — 송리단길 타치노미 매장 운영 PWA

송리단길 타치노미(스탠딩) 생맥주집 **‘벌컥(Bulkuk)’** (`서울 송파구 백제고분로41길 36 101호`)의 실제 매장 인테리어·조명·메뉴판 감성을 그대로 디지털로 옮긴 M1 내부 매장 운영 PWA 디자인 시스템 단일 원본(Source of Truth)입니다.

---

## 1. Visual Theme & Atmosphere (비주얼 테마 및 실제 매장 인테리어 컨셉)

**Warm Tachinomi Charcoal & Vintage Menu Paper (따뜻한 타치노미 올리브 차콜 + 빈티지 메뉴판 크림지).** 일반적인 차가운 블루-슬레이트 다크 SaaS 톤을 완전히 배제하고, 실제 송리단길 벌컥 매장의 4가지 물리적 질감을 UI 계층으로 번역합니다.

- **외관 벽돌 & 저녁 조명 (`#151715` → `#20221f`):** 해 질 녘 송리단길 회색 벽돌 외관과 어두운 스탠딩 바의 따뜻한 올리브·차콜 블랙 톤을 루트 캔버스와 카드 표면으로 사용합니다. 눈부심 없는 저조도 현장 가독성을 확보하면서도 차갑지 않습니다.
- **삿포로 별 조명 & 생맥주 골드 (`#f7ba55`):** 케그 냉장고 위 노란 별 조명과 4가지 푸어(Perfect / Classic / Pure / Milko)의 황금빛을 메인 액션 포인트 컬러로 사용합니다.
- **매장 메뉴판 크림지 카드 (`#e8dfc5` + 맥주잔 손그림):** 실제 벌컥 매장 메뉴판의 빈티지 크림 종이 질감(미세 도트 패턴, 짙은 에스프레소 잉크 `#383325`, 점선 푸터 `#b6a98a`, `menu-glass.webp` 손그림)을 **마감 노트 · 전일 전달사항** 카드에 적용해 매일 오픈·마감 시 매장의 아날로그 온기를 전달합니다.
- **실제 매장 사진 & 공식 벌컥 SVG 로고:** 외관 사진(`storefront.webp`)을 홈 히어로 배너에, 생맥주 푸어 사진(`pour.webp`)을 `/auth` 온보딩에, 그리고 공식 벡터 워드마크(`frontend/public/brand/`)를 브랜드 헤더·스플래시에 정식 적용합니다.
- **절제된 어스(Earth) 톤 상태 컬러:** 쨍한 네온 원색 대신 세이지 그린(`#a0c9a5`), 테라코타 로즈(`#e9a78e`), 웜 골드(`#f0c47d`), 더스티 바이올렛(`#bab0df`)으로 장시간 매장 사용 시 시각 피로를 줄입니다.

---

## 2. Color Palette & Roles (컬러 팔레트 및 역할)

### Primary Foundation (따뜻한 올리브-차콜 다크 베이스)
- **Taproom Olive Black (`#151715`)**: `--page` 루트 배경, PWA `background_color` / `theme_color`.
- **Counter Bar Charcoal (`#191b18` / `#1b1d19`)**: `--bar` 상단 헤더 및 데스크톱 좌측 사이드바 배경.
- **Brick Panel (`#20221f`)**: `--panel` 기본 카드, 메트릭 타일, 근무자 리스트 패널 배경.
- **Keg Surface (`#292b27`)**: `--surface` 보조 컨테이너, 입력창 배경(`#1a1d19`), 주간 캘린더 셀, 눌림/호버 상태.
- **Mortar Hairline (`#353832`)**: `--line` `1px` 카드 테두리, 리스트 구분선, 사이드바 보더.

### Signature Paper & Warm Cream (메뉴판 크림지 & 포스터 톤)
- **Menu Cream Paper (`#e8dfc5`)**: `.paper` 마감 노트 / 전일 전달사항 전용 빈티지 종이 표면(미세 그레인 도트 + 상단 인셋 하이라이트 `#f3ecd9` + 점선 푸터 `#b6a98a`).
- **Warm Foam Button (`#ede8d7`)**: 매장 사진 히어로 배너 위 보조 CTA 버튼 배경(호버 `#fff6d9`, 텍스트 `#302d22`).
- **Toast Cream (`#f1e8d1`)**: 하단 플로팅 토스트 알림 배경(텍스트 `#28251e`).

### Accent & Interactive (브랜드 골드 & 인터랙션)
- **Sapporo Star Amber (`#f7ba55`)**: `--amber` 핵심 CTA(`내 출퇴근`, `출근 체크`, `매장 오픈`, `보정 저장`, `마감 완료`, `급여 확정`), 활성 모바일 하단 탭, 선택된 캘린더 날짜(버튼 인셋 하이라이트 `#ffcf81`, 텍스트 `#242014`).
- **Amber Active Nav (`#393426` / text `#ffd283`)**: 데스크톱 사이드바 활성 메뉴 배경 및 선택된 보정 사유 칩(`#3c3324` / 보더 `#a98247`).
- **Kakao Brand Yellow (`#fae100`)**: `/auth` 화면 `[카카오로 3초 시작하기]` 버튼 전용(텍스트 `#251e0e`).

### Typography & Text Hierarchy (텍스트 위계)
- **Beer Foam Ink (`#f3f2e9`)**: `--ink` 다크 표면 위 주요 제목·직원명·숫자(순백 `#ffffff` 대신 눈이 편한 거품 크림 화이트).
- **Sage Muted (`#a7aba0`)**: `--muted` 보조 라벨, 근무 시간대, 직급 표기, 안내 문구.
- **Espresso Paper Ink (`#383325` / `#494330`)**: 크림지 마감 노트(`.paper`) 위 제목·본문(메타 라벨 `#6a5e42`).
- **Amber Button Ink (`#242014`)**: `#f7ba55` 메인 CTA 위 고대비 다크 브라운 잉크.

### Functional Status States (어스 톤 상태 배지 & 아바타)
- **On-Duty / Open Sage (`#a0c9a5` on `#2e4033`)**: `영업 중`, `근무 중`, `출근 완료`, `확인 완료`, `승인`, `해결됨(RESOLVED)`.
- **Alert / Missing Terracotta (`#e9a78e` on `#46332f`)**: `퇴근 미체크`, `근태 확인 필요`, `미근무 처리`, `반려`, `BUG` 문의.
- **Pending / Open Duty Gold (`#f0c47d` on `#473b25`)**: `오픈 담당`, `미출근 예정자`, `보정 완료`, `결재 대기`, `예상 급여`, `FEATURE` 문의.
- **Review / Closed Violet (`#bab0df` on `#383542`)**: 결재 대기 메트릭 아이콘, `마감 완료`, `급여 확정`, `URGENT`(긴급 장애) 문의.
- **Neutral Ash (`#c0c3b7` on `#33362f`)**: `출근 예정`, `퇴근 완료`, `일반 근무`, `HOWTO` 문의.
- **Staff Avatars (4 Warm Tones):** Ochre(`#514431`/`#e8cea0`), Sage(`#3a4837`/`#c7d7b9`), Slate Blue(`#36454c`/`#c4d3dd`), Plum(`#493b4a`/`#d8c4dc`).

---

## 3. Typography Rules (타이포그래피 규칙)

- **Primary Sans-Serif — Pretendard / Inter:** 한글(`Pretendard`, fallback `"Apple SD Gothic Neo"`, `"Noto Sans KR"`, `"Malgun Gothic"`)과 숫자·영문(`Inter`) 조합. `word-break: keep-all`을 기본 적용해 한국어 줄바꿈 품질을 유지합니다.
- **Tabular Figures:** 근무 시간대(`16:00 – 01:10`), 오픈 시각(`16:30 오픈`), 메트릭 카운트(`4명`), 급여 금액(`1,420,000원`), 6자리 초대 코드(`246810`, monospace `letter-spacing: 0.16em`)에 `font-variant-numeric: tabular-nums`를 적용합니다.
- **Official Brand Wordmark:** 사이드바·모바일 상단 바·`/auth` 스플래시에서는 텍스트 폰트 대신 공식 벡터 자산(`frontend/public/brand/bulkuk-wordmark-en-white.svg`, `bulkuk-wordmark-ko-amber.svg`, `bulkuk-logo-stacked-duotone.svg`)을 사용합니다.

| 역할 (Role) | 크기 / 행간 | 굵기 (Weight) | 자간 (Tracking) | 주요 용도 |
| :--- | :--- | :--- | :--- | :--- |
| **Hero Display** | `clamp(30px, 3.2vw, 46px) / 1.25` | `800` | `-0.07em` | 매장 외관 히어로 배너 타이틀(`송리단길 벌컥`) |
| **Big Metric / Payroll** | `clamp(26px, 4vw, 48px) / 1.1` | `750` | `-0.05em` | 당월 예상·확정 급여, 운영 현황 카운트(`32px`/`26px`) |
| **H1 — Page Head** | `clamp(28px, 2.7vw, 38px) / 1.25` | `800` | `-0.065em` | 화면 최상단 타이틀(`운영 홈`, `오픈·마감`, `근무표`, `내 급여`, `매장 관리`, `개발자 문의`) |
| **H2 — Panel / Paper Title** | `19px–24px / 1.25` | `750` | `-0.05em` | 패널 제목(`오늘의 근무자`), 마감 노트(`전일 전달사항`) |
| **Body / Memo** | `14px–15px / 1.65–1.8` | `400` / `500` | `0em` | 전달사항 본문, 힌트 문구, 문의 내용 |
| **Label / Pill Badge** | `12px / 1.4` | `650` | `0em` | 상태 필(`근무 중`, `퇴근 미체크`, `오픈 담당`), 세그먼트 라벨 |
| **Caption / Nav Micro** | `11px–13px / 1.4` | `500`–`600` | `0em` | 하단 탭 라벨, 브레드크럼, 감사 로그, 주소 캡션 |

---

## 4. Component Stylings (컴포넌트 스타일)

- **Storefront Hero Banner (`.hero`):** 모서리 `15px`(`13px` 모바일), 보더 `1px solid #464033`, 우측에 실제 송리단길 벌컥 매장 외관 사진(`frontend/public/images/storefront.webp`)을 깔고 좌측에서 올리브-차콜 그라데이션(`#29291e` → transparent)으로 부드럽게 블렌딩합니다. 영업 상태 배지(`● 영업 중 · 16:30 오픈`), 매장명, 주소(`송파구 백제고분로41길 36`), 크림색 CTA(`#ede8d7`)를 배치합니다.
- **Vintage Menu-Paper Handover Card (`.paper`):** 모서리 `15px`, 크림지 배경(`#e8dfc5`) + 미세 도트 텍스처 + 우측 상단에 실제 메뉴판 맥주잔 일러스트(`frontend/public/images/menu-glass.webp`, `mix-blend-mode: multiply`, `rotate(8deg)`)를 배치합니다. 상단 `마감 노트` 바, 본문, 점선 푸터(작성자·영업일)로 구성됩니다.
- **Metric Tiles (`.metrics`):** 데스크톱 4열 / 모바일 2×2 그리드. 배경 `#20221f`, 보더 `1px solid #353832`, 모서리 `13px`, 우측 상단 31px 틴트 아이콘 배지 + 하단 큰 숫자(`tabular-nums`). 클릭 시 해당 상세 뷰/시트로 즉시 이동합니다.
- **Primary & Secondary Buttons:** 높이 `44px` 이상, 모서리 `9px`. 메인 버튼(`.btn.amber`)은 `#f7ba55` 배경 + `#242014` 텍스트 + 상단 `1px` 인셋 하이라이트(`#ffcf81`). 보조 버튼(`.secondary`)은 `#2a2e27` 배경 + `1px solid #454a40` 보더.
- **Status Pills (`.pill`):** 모서리 `6px`, `4px 8px` 패딩, `12px` SemiBold. 상태에 따라 6px 도트(`<i>`)와 차분한 어스 톤 틴트를 조합합니다.
- **Bottom Sheet / Modal (`<dialog>`):** 데스크톱 중앙 모달(`max-width: 480px`, `17px` 라운드), 모바일 하단 도킹 바텀시트(`18px 18px 0 0` 라운드, `safe-area` 대응). 배경 `#22251f`, 보더 `#42473d`. GPS 출퇴근 체크, 근태 보정, 미근무 처리, 대타·근무 변경 요청, 직원 등록/퇴사 처리에 공통 사용합니다.
- **Responsive Navigation Shell:**
  - 데스크톱(`>760px`): 좌측 고정 `218px` 사이드바(`#1b1d19`, 공식 벌컥 로고 + 역할별 메뉴 + 긴급 필요 물품·대타 결재 카운트 배지 + 하단 데모/문의 링크) + 상단 `69px` 브레드크럼 바(우측 `[문의]` · `[알림]` · 프로필).
  - 모바일(`<=760px`): 상단 `61px` 앱 바(좌측 벌컥 SVG 워드마크, 우측 `[문의]` · `[알림]` · 프로필) + 하단 고정 탭 바(`#20231ff5`, `backdrop-blur(12px)`, `1px solid #3a3e34`, `flex: 1; min-width: 0;` 5탭 균등 배치). 역할별 4~5탭 엄격 분기:
    - `CREW` (4탭): `홈` · `매장` · `근무표` · `내 급여`
    - `MANAGER` (5탭): `홈` · `오픈·마감` · `매장` · `근무표` · `내 급여`
    - `OWNER` (5탭): `홈` · `오픈·마감` · `매장` · `근무표` · `관리`
- **Store Hub & 2-Step Closing Stepper (`.hub-nav`, `.stepper`):** `[매장]` 허브(`/store/*`)는 상단 3분할 세그먼트(`레시피` · `매뉴얼` · `필요 물품`)와 탭 확대 라이트박스를 공통 사용하며, 관리자 일일 마감(`/operations/close`)은 모바일 스크롤 부담을 줄이기 위해 상단 2단계 스텝 바(`STEP 1 · 출퇴근 확인` → `STEP 2 · 매뉴얼 · 전달`)와 하단 `[이전 단계]` / `[다음 단계]` 위저드 패턴을 적용합니다.
- **Auth Onboarding Split Card (`.authwrap`):** 좌측 생맥주 푸어 사진(`frontend/public/images/pour.webp`) + 우측 벌컥 공식 스택 로고, 카카오 로그인(`#fae100`), 6자리 초대 코드 검증 시트. 퇴사자 접근 차단 화면(`/auth/inactive`)도 동일 카드 규격을 따릅니다.

---

## 5. Layout Principles (레이아웃 및 현장 용어 원칙)

- **Dual-Viewport Mobile-First PWA:** 모바일 세로(`390×844px`, 패딩 `17px`, 하단 `88px` safe space) 현장 원터치 조작을 최우선으로 설계하되, 사장님·매니저가 매장 태블릿/PC에서 월말 급여 확정과 근무표를 편하게 볼 수 있도록 데스크톱 사이드바(`1580px` max)까지 일관된 토큰으로 반응형 확장합니다.
- **Spacing Rhythm:** `4px` / `8px` 기반. 메트릭 간격 `12px`(모바일 `8px`), 그리드·스택 간격 `16px`(모바일 `13px`), 패널 패딩 `20px 22px`(모바일 `16px 17px`), 터치 타깃 최소 `44–48px`.
- **도메인 표준 용어 (Ubiquitous Language — 필수 준수):**
  - 근태: `출퇴근 체크`, `출근 체크`, `퇴근 체크`, `퇴근 미체크` (`타각`·`퇴근 누락` 지양)
  - 근무 일정: `근무표`, `근무 일정`, `오픈 담당`, `근무 예정자`, `대타·근무 변경` (`시프트` 금지)

---

## 6. Design System Notes for Stitch Generation

- **Atmosphere keywords:** Warm Songridan-gil standing beer pub (tachinomi) interior palette, deep olive-charcoal dark surfaces (`#151715`, `#20221f`, `#292b27`, `#353832`), beer-foam cream text (`#f3f2e9`), Sapporo star gold amber (`#f7ba55`) primary accents, vintage cream menu-paper handover card (`#e8dfc5` with espresso `#383325` ink and hand-drawn beer glass accent), muted earthy status pills (sage `#a0c9a5`, terracotta `#e9a78e`, warm gold `#f0c47d`, dusty violet `#bab0df`), storefront photo hero banner, zero neon glare.
- **Canonical color anchors:** Taproom Olive Black `#151715`, Counter Bar `#191b18`, Brick Panel `#20221f`, Keg Surface `#292b27`, Mortar Hairline `#353832`, Beer Foam Ink `#f3f2e9`, Sage Muted `#a7aba0`, Sapporo Star Amber `#f7ba55`, Menu Cream Paper `#e8dfc5`, Espresso Ink `#383325`, Sage Green `#a0c9a5`, Terracotta Rose `#e9a78e`, Warm Gold `#f0c47d`, Dusty Violet `#bab0df`, Kakao Yellow `#fae100`.
- **Reusable component prompts:**
  1. **Storefront Hero Banner:** A `15px` rounded banner with the real Songridan-gil Bulkuk brick storefront photo blended smoothly into a warm olive-black left gradient, showing a sage-green `영업 중` pill, open timestamp, bold cream title `송리단길 벌컥`, address line, and a warm cream `#ede8d7` action button.
  2. **Vintage Menu-Paper Handover Card:** A warm `#e8dfc5` cream-paper note card with subtle dot grain texture, espresso `#383325` typography, a hand-drawn beer glass illustration tucked on the top-right (`multiply` blend), and a dashed `#b6a98a` footer with manager name and business date.
  3. **Warm Dark Operations Grid & Bottom Sheet:** `20px`-padded `#20221f` panels with `1px solid #353832` borders, 2×2 mobile / 4-column desktop metric tiles, earthy status pills (`근무 중`, `퇴근 미체크`, `미출근 예정자`), and a `#22251f` bottom-docked dialog sheet with `#f7ba55` primary actions.
