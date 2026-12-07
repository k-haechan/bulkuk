# M1 `dev` 배포 환경 실기기 · E2E QA 검증 보고서

- **검증일:** 2026-12-07
- **검증 대상:** `bulkuk-dev` (Cloudflare Workers `@opennextjs/cloudflare` + Supabase PostgreSQL 17/Auth/Storage)
- **검증 기기:** iPhone 14 Pro 실기기 PWA + 모바일 세로 뷰포트(`393×852`) 브라우저 E2E
- **관련 이슈 / PR:** Issue `#16` · PR `#26`, `#27`, `#28`, `#29`, `#30`
- **연계 트러블슈팅 RCA:** [M1 `dev` 실기기 QA & 모바일 전환 성능 최적화 통합 RCA](../troubleshooting/2026-12-07-m1-dev-qa-and-nav-perf-rca.md)

---

## 1. M1 모바일 실배포 화면 검증 스크린샷 (`393×852`)

<table>
  <tr>
    <th align="center" width="33%">① 운영 홈 (<code>/</code>)</th>
    <th align="center" width="33%">② 일일 오픈·마감 완료 (<code>/operations</code>)</th>
    <th align="center" width="33%">③ 매장 허브 · 레시피북 (<code>/store/recipes</code>)</th>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="images/01-home-mobile.png" alt="벌컥 M1 운영 홈 모바일 화면" width="100%" /><br/>
      <sub>다크 UI · 오늘의 근무자 · 하단 5개 탭바</sub>
    </td>
    <td align="center" valign="top">
      <img src="images/02-operations-closed-mobile.png" alt="벌컥 M1 일일 마감 완료 모바일 화면" width="100%" /><br/>
      <sub>마감 완료 잠금 · 오픈/마감 체크 스냅샷 · 전달사항</sub>
    </td>
    <td align="center" valign="top">
      <img src="images/03-store-recipes-mobile.png" alt="벌컥 M1 레시피북 모바일 화면" width="100%" /><br/>
      <sub>3분할 매장 허브 · 비공개 버킷 Signed URL 이미지</sub>
    </td>
  </tr>
  <tr>
    <th align="center">④ 매장 허브 · 필요 물품 (<code>/store/supplies</code>)</th>
    <th align="center">⑤ 주간 근무표 (<code>/shifts</code>)</th>
    <th align="center">⑥ 관리자 급여 정산 (<code>/admin?tab=pay</code>)</th>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="images/04-store-supplies-mobile.png" alt="벌컥 M1 필요 물품 보드 모바일 화면" width="100%" /><br/>
      <sub>긴급/보통 분기 · 구매 완료 이력 아코디언</sub>
    </td>
    <td align="center" valign="top">
      <img src="images/05-shifts-mobile.png" alt="벌컥 M1 주간 근무표 모바일 화면" width="100%" /><br/>
      <sub>한 줄 주간 선택 바 · 7일 달력 · 대타/변경 결재</sub>
    </td>
    <td align="center" valign="top">
      <img src="images/06-admin-payroll-mobile.png" alt="벌컥 M1 관리자 급여 정산 모바일 화면" width="100%" /><br/>
      <sub>시급제 휴게 차감 자동 집계 · 익월 1일 06시 이전 확정 차단</sub>
    </td>
  </tr>
  <tr>
    <th align="center" colspan="3">⑦ 개발자 문의하기 (<code>/support</code>)</th>
  </tr>
  <tr>
    <td align="center" valign="top" colspan="3">
      <img src="images/07-support-mobile.png" alt="벌컥 M1 개발자 문의하기 모바일 화면" width="36%" /><br/>
      <sub>4유형 선택 · 비식별 진단 메타 · 비공개 스크린샷 첨부 · <code>#개발자-문의</code> 알림</sub>
    </td>
  </tr>
</table>

---

## 2. 인프라 · 배포 환경 사전 검증 (0단계)

| 항목 | 검증 결과 | 조치 / 확인 내용 |
| :--- | :---: | :--- |
| Cloudflare `bulkuk-dev` 런타임 8종 | **PASS** | 필수 변수·시크릿 8종 등록 및 `bulkuk-prod`와 별도 Supabase 프로젝트 분리 확인 |
| Cloudflare Build variables (`NEXT_PUBLIC_SUPABASE_*`) | **수정 → PASS** | 누락 발견 → `bulkuk-dev` 등록·재빌드 후 클라이언트 번들 URL 인라인 검증 완료 (`bulkuk-prod` 선세팅 완료, PR #27) |
| Supabase Auth Redirect URLs & Kakao OAuth | **수정 → PASS** | `/auth/callback` 정확 일치 항목 추가, Kakao `KOE205` 원인(기본 스코프 3종) 해결 후 실기기 로그인 통과 (PR #27) |
| 비공개 Storage 버킷 3종 | **PASS** | `inquiry-screenshots`, `recipe-images`, `manual-images` (5MB · JPEG/PNG/WebP · Private RLS) 정상 확인 |
| 자동화 테스트 & CI | **PASS** | 프론트엔드 단위 테스트 **98건**, TypeScript `typecheck`, ESLint, `next build`, PostgreSQL 17 RLS/RPC 회귀 CI 통과 |

---

## 3. 핵심 기능 시나리오 7종 검증 결과

| # | 시나리오 | 결과 | 상세 검증 내용 |
| :---: | :--- | :---: | :--- |
| **0** | PWA 설치 · 카카오 온보딩 · 매장 GPS 설정 | **PASS** | iPhone 14 Pro 홈 화면 PWA 실행, 카카오 로그인 + 6자리 무작위 초대 코드 `OWNER` 연결, `/admin?tab=settings` 실기기 GPS 기준 좌표 저장 |
| **1** | 매장 허브 (`/store/recipes`, `/store/manuals`, `/store/supplies`) | **PASS** | 레시피·매뉴얼 비공개 Storage 직통 업로드 → 5분 Signed URL(`200 OK`) 렌더링 & 라이트박스 확대, 필요 물품 보통(미발송)/긴급(알림 발송) 분기 및 `[구매 완료]` 이력 분리 |
| **2** | GPS 출퇴근 체크 (`/`, `/api/attendance/verify-gps`) | **PASS** | iPhone 실기기 GPS 반경 내 출근 체크 성공(서버 Haversine 거리 `0.1m` 기록) · 반경 초과 `403 OUT_OF_RADIUS` 서버 로직 단위 테스트 검증 *(현장 방문 시 매장 실내 GPS 재실측 예정)* |
| **3** | 일일 매장 오픈 (`/operations`) | **PASS** | 필수 오픈 매뉴얼 미체크 시 오픈 버튼 비활성화 → 필수 항목 체크 후 `OPENED` 전환 및 체크 스냅샷(1/3건)·오픈 전 근태 자동 연결 확인 |
| **4** | 주간 근무표 & 대타·변경 결재 (`/shifts`) | **PASS** | `OWNER` 일정 CRUD(`오픈 담당` 지정 포함) → `CREW` 시간 변경 요청(`18:30 → 19:00`) → `MANAGER` 결재 승인 → 주간 근무표 자동 갱신 |
| **5** | 관리자 2단계 일일 마감 (`/operations/close`) | **PASS** | 미해결 건 존재 시 Step 2 차단 → 시급제 퇴근 미체크 보정(`22:00`, 휴게 `30분`) → 미출근 크루 미근무 처리 → 매니저 단독 마감 동시 퇴근 UI & GPS 40m 검증 트리거 → `OWNER` 최종 마감(`CLOSED`) 및 마감 후 수정 잠금 |
| **6** | 급여 정산 & 역할·퇴사자 접근 차단 (`/payroll`, `/admin?tab=pay`, `/auth/inactive`) | **PASS** | `CREW`/`MANAGER` `/payroll` 본인 격리 조회 & `/admin` 차단(`/?notice=forbidden`), 마감 후 시급제 휴게 30분 차감 자동 집계(`3.5h × 12,000 = 42,000원`) & `OWNER` 제외 & 익월 1일 06:00 KST 이전 확정 차단, `OWNER` 본인 비활성화 차단, 퇴사자(`/`, `/payroll`, `/store/recipes`, `/admin`) 전체 `/auth/inactive` 차단 |
| **7** | 개발자 문의하기 (`/support`, `/support/[id]`) | **PASS** | `URGENT` 문의 + 스크린샷 비공개 버킷 업로드 → 상세 화면 Signed URL(`200 OK`) 표시 + `OWNER` 처리 상태(`IN_PROGRESS`)·답변 메모 영속화 |

---

## 4. Discord 관리자 관제실 알림 실수신 검증 (12/12 PASS)

Cloudflare Workers `after()` (`ctx.waitUntil`) 비동기 발송 결과를 벌컥 Discord 서버에서 직접 확인했습니다.

| 채널 | 확인된 이벤트 / 검증 항목 | 결과 |
| :--- | :--- | :---: |
| **`#dev-출퇴근-근무표`** | `CLOCK_IN` (`0.1m`), `SHIFT_REQUESTED`, `SHIFT_REVIEWED` (승인), `ATTENDANCE_ADJUSTED` (보정 시각·사유) | **PASS (4/4)** |
| **`#dev-오픈-마감`** | `SUPPLY_URGENT_REQUESTED` (긴급 발송 / `NORMAL` 보통 물품 2건 미발송 확인), `STORE_OPENED` (오픈 전 근태 연결 1건 포함), `STORE_CLOSED` (매뉴얼 2/2 · 미처리 물품 요약 · 전달사항) | **PASS (4/4)** |
| **`#dev-개발자-문의`** | `INQUIRY_CREATED` (`URGENT` 개발자 `@멘션` 렌더링 · 앱 상세 링크 `/support/<id>` · Signed URL 미노출) | **PASS (2/2)** |
| **운영 채널 격리 & PII 감사** | 운영 채널 3종 오염 **0건**, 전체 8개 메시지 내 급여·연락처·계좌·토큰·Signed URL 노출 **0건** | **PASS (2/2)** |

---

## 5. 모바일 반응형(`393×852`) 및 페이지 전환 성능 개선 요약

QA 과정에서 발견한 iOS PWA 상단 safe-area 누락 및 모바일 페이지 전환 지연을 즉시 수정·재실측했습니다(상세 RCA: [트러블슈팅 문서](../troubleshooting/2026-12-07-m1-dev-qa-and-nav-perf-rca.md)).

- **iOS PWA & 모바일 UI (PR #28):** 상단 `env(safe-area-inset-top)` 보강, `/shifts` 주간 선택 바 한 줄 정렬, 레시피 모달 높이·간격 통일, 아바타 이니셜 괄호 방어, 전 페이지 가로 넘침 **0건** 확인.
- **페이지 전환 성능 (PR #29):**
  - 체감 반응 시작: 무반응(`1,042 ~ 2,016 ms`) → **`~60 ms`** (`≤ 100 ms` 기준 통과 — 낙관적 탭 활성 + `loading.tsx` 다크 스켈레톤)
  - 워밍업 전환 평균 RSC 응답: **`1,256 ms → 754 ms (-40.0%)`**
  - `매장` 탭 전환 (`/store/recipes` 직결): **`2,016 ms → 954 ms (-52.7%)`**
