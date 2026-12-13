# 실행 계획 및 마일스톤 로드맵 (plan.md)

이 문서는 **‘벌컥(Bulkuk)’**의 전체 마일스톤 로드맵과 명세·GitHub 트래킹 인덱스를 제공합니다.

> **하이브리드 관리 원칙 (이중 관리 금지 / Single Source of Truth)**
> - **설계 명세서 (`brd.md`, `prd.md`, `trd.md`, `screen-spec.md`, `adr/`):** Git 레포지토리(`docs/`)에서 코드와 함께 PR 단위로 관리합니다(Docs-as-Code).
> - **실행 체크리스트 · 진행률 · 리뷰 후속 · 현장 QA 버그:** [**GitHub Milestones**](https://github.com/k-haechan/bulkuk/milestones) 및 [**GitHub Issues**](https://github.com/k-haechan/bulkuk/issues)를 단일 원본으로 관리합니다. 세부 Phase 체크리스트는 이 파일에 중복 작성하지 않고 각 Phase 이슈에서 관리하며, PR 머지 시 `Closes #N`으로 자동 완료합니다.

* **현재 활성 마일스톤:** [`M1 — 1차 선물 버전 (근태·오픈/마감·급여·매장 가이드)`](https://github.com/k-haechan/bulkuk/milestone/1)
* **참고 공통 문서:** [`intent.md`](intent.md) · [`context.md`](context.md) · [`backlog.md`](backlog.md)

---

## 1. 전체 마일스톤 로드맵 및 인덱스

| 마일스톤 | 목표 | 핵심 포함 범위 | 제외 / 보류 범위 | 명세 문서 | GitHub 트래킹 | 상태 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **M1** | 1차 선물 버전 (근태·오픈/마감·급여·매장 가이드) | 카카오 로그인 + 6자리 초대 코드(Day-0 `OWNER` 선물 부트스트랩 포함), GPS(30~50m) 출퇴근 체크, 일일 오픈·마감(출퇴근 필수 확인·보정·미근무 처리 + 매뉴얼 체크 + 인수인계), `business_date` 통합, 근무표·대타 결재·급여(시급제/월급제) 스냅샷, **매장 허브(`M1-F8` 레시피북 · `M1-F9` 오픈/마감 매뉴얼 · `M1-F10` 필요 물품)**, **디스코드 관리자 관제실 Layer 1 알림(`#출퇴근-근무표`, `#오픈-마감`, `#개발자-문의`)**, **앱 내 개발자 문의하기(`support_inquiries`)**, 다크 PWA, 7일 휴면 방지 Cron | 동적 QR 보조 출근(보류), 퇴근 미체크 웹 푸시(제외 — 디스코드 알림으로 대체), Layer 2 상주 AI 봇 조회 인프라(M1.5 분리) | [BRD](milestones/m1/brd.md) · [PRD](milestones/m1/prd.md) · [TRD](milestones/m1/trd.md) · [화면 정의서](milestones/m1/screen-spec.md) | [Milestone #1](https://github.com/k-haechan/bulkuk/milestone/1) | 🟡 진행 중 |
| **M1.5** | Bot Add-on *(선택 확장)* | Orca Bot / OpenClaw 등 Layer 2 상주 AI 봇 연동용 경량 CQRS 읽기 API(`POST /api/bot-query`), 정규화 `v_bot_*` Read Views 5종, 봇별 `X-Bot-Query-Token` 격리 | 운영 DB 직접 접근·쓰기(Command) 0%, 세무 봇(M4 Google Sheets MCP) | [Bot Guide & Spec](bots/README.md) | [Milestone #2](https://github.com/k-haechan/bulkuk/milestone/2) | 🟡 앱 서버 구현·로컬 통합 검증 완료 · 실제 봇 연결(토큰 등록·봇 호스트) 대기 |
| **M2** | 일일 마감 고도화 (매출·재고 실사) | M1 마감 흐름에 일일 매출 입력 및 생맥주 케그·안주·부자재 재고 실사 통합, `#오픈-마감` 마감 알림 및 `v_bot_daily_operations` 요약 확장 | 병·캔맥주 재고(미판매), 케그 자동 게이지(제외), 로스·서비스 별도 기록(제외) | [BRD](milestones/m2/brd.md) · [PRD](milestones/m2/prd.md) · [TRD](milestones/m2/trd.md) | [Milestone #3](https://github.com/k-haechan/bulkuk/milestone/3) | ⚪ 대기 |
| **M3** | 발주·매입 관리 | 안전재고 미달 반자동 발주 초안→사장 확정, 직전 매입가 대비 단가 변동 알림 배지, `#발주-매입` 발주봇 연동 | 카톡/문자 발주서 복사·거래처 전송 연동(선물 후 도매처 방식 확인 뒤 결정) | [BRD](milestones/m3/brd.md) · [PRD](milestones/m3/prd.md) · [TRD](milestones/m3/trd.md) | [Milestone #4](https://github.com/k-haechan/bulkuk/milestone/4) | ⚪ 대기 |
| **M4** | 경영 대시보드·세무 자동화 | 월간 고정비 템플릿, 영수증 촬영 + Gemini AI 인식(수동 폴백), 앱 내 경영 손익/부가세 대시보드, DB View → 구글 시트 단방향 동기화, `#경영-세무` 세무봇(사장 전용 비공개) + 선택형 상주 AI 에이전트 연계 | PDF/ZIP 하드코딩 추출(제외), 홈택스 자동 신고 대행(제외) | [BRD](milestones/m4/brd.md) · [PRD](milestones/m4/prd.md) · [TRD](milestones/m4/trd.md) | [Milestone #5](https://github.com/k-haechan/bulkuk/milestone/5) | ⚪ 대기 |

---

## 2. M1 단계별 실행 이슈 인덱스 ([Milestone #1](https://github.com/k-haechan/bulkuk/milestone/1))

> 상세 요구사항은 [`milestones/m1/prd.md`](milestones/m1/prd.md), 스키마·서버 인터페이스는 [`milestones/m1/trd.md`](milestones/m1/trd.md), 화면별 상태·UI 기준은 [`milestones/m1/screen-spec.md`](milestones/m1/screen-spec.md) 및 [`DESIGN.md`](../DESIGN.md)를 기준으로 구현합니다.

| 단계 | 범위 요약 | 실행 체크리스트 (GitHub Issue) | 관련 PR | 상태 |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0** | 프로젝트 부트스트랩 & 2단계 환경(`dev` / `prod`) · CI/CD 세팅 | [#10](https://github.com/k-haechan/bulkuk/issues/10) | PR #3, #4, #5 | ✅ 완료 |
| **Phase 1** | M1 DB 스키마 · RLS · 원자적 RPC · 정합성 보강 & PG17 회귀 CI | [#11](https://github.com/k-haechan/bulkuk/issues/11) | PR #4, #9 | ✅ 완료 |
| **Phase 2** | 카카오 OAuth 인증 & 6자리 초대 코드 온보딩(`M1-F1`), 직원 관리, 역할별 탭 셸 | [#12](https://github.com/k-haechan/bulkuk/issues/12) | PR #5 | ✅ 완료 |
| **Phase 3** | GPS 출퇴근 체크(`POST /api/attendance/verify-gps`), 디스코드 내부 발송 모듈(`after()`), 홈 퀵카드 (`M1-F2`, `M1-F6`) | [#13](https://github.com/k-haechan/bulkuk/issues/13) | PR #22 | ✅ 완료 |
| **Phase 4** | 일일 매장 오픈 & 관리자 2단계 일일 마감 사이클, 휴게 프리필·동시 퇴근·근태 보정, 오픈·마감 매뉴얼 체크리스트 연동 (`M1-F3`, `M1-F4`, `M1-F6`, `M1-F9` 체크 흐름) | [#14](https://github.com/k-haechan/bulkuk/issues/14) | PR #23 | ✅ 완료 |
| **Phase 5** | 근무표·대타 결재 & 맞춤형 급여(시급제/월급제) 정산·월말 불변 스냅샷 (`M1-F5`, `M1-F6`) | [#15](https://github.com/k-haechan/bulkuk/issues/15) | PR #24 | ✅ 완료 |
| **Phase 6** | 매장 허브(`M1-F8` 레시피 · `M1-F9` 매뉴얼 열람·편집 · `M1-F10` 필요 물품), 개발자 문의(`M1-F7`), `/admin` 완성, 실기기 QA & 이관 준비 | [#16](https://github.com/k-haechan/bulkuk/issues/16) | PR #25 | 🟡 앱 구현 완료 · dev 실기기 QA 완료(12/7) · 매장 현장 QA 대기 |

---

## 3. 향후 마일스톤 착수 이슈 인덱스

| 마일스톤 | 착수 이슈 | 비고 |
| :--- | :--- | :--- |
| **M1.5 — Bot Add-on** | [#17](https://github.com/k-haechan/bulkuk/issues/17) | 선택 확장. View 5종·읽기 함수 6종·`POST /api/bot-query`·3봇 연결 구성 구현 완료([ADR-0025](adr/0025-봇-조회-api-매장-고정과-자유-문구-가림.md)). 실제 연결은 [`bots/README.md` 4절](bots/README.md#4-orca-bot--openclaw-세팅-체크리스트-m15) 체크리스트로 진행 |
| **M2 — 일일 마감 고도화** | [#18](https://github.com/k-haechan/bulkuk/issues/18) | M1 현장 운영 피드백 수렴 후 착수 |
| **M3 — 발주·매입 관리** | [#19](https://github.com/k-haechan/bulkuk/issues/19) | 실제 거래처 발주 방식 확인 후 상세화 |
| **M4 — 경영 대시보드·세무 자동화** | [#20](https://github.com/k-haechan/bulkuk/issues/20) | Google Sheets 물리 분리 Read Store 전제 |

---

## 4. GitHub 이슈 · 라벨 운영 규칙

- **마일스톤 라벨:** `m1`, `m1.5`, `m2`, `m3`, `m4`
- **성격 라벨:** `phase`(단계 실행 이슈), `bug`(현장·QA 결함), `enhancement`(개선/리뷰 후속), `qa`(실기기·인수 검증), `infra`(클라우드·CI/CD), `documentation`(명세·가이드)
- **PR 연동:** Phase 완료 PR은 본문에 `Closes #N`을 명시하고, 부분 PR은 `Refs #N`으로 연결한 뒤 해당 이슈의 체크박스를 갱신합니다. (GitHub `Closes #N` 자동 종료는 기본 브랜치 `main` 머지 시에만 동작하므로, `dev` 머지 완료 시 해당 Phase 이슈를 함께 종료합니다.)
