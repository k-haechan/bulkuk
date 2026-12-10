# 벌컥 (Bulkuk)

타치노미 맥주집 **‘벌컥(Bulkuk)’**을 위한 통합 매장 관리 및 세무 자동화 PWA 플랫폼 레포지토리입니다.

---

## M1 화면 미리보기 & 시나리오 와이어프레임

송리단길 벌컥 실제 매장 인테리어와 빈티지 메뉴판 컨셉([`DESIGN.md`](DESIGN.md))을 반영한 M1 운영 화면입니다. **아래 와이어프레임 보드 또는 목업 스크린샷을 클릭하면 역할별 시나리오 분기 보드와 모바일·데스크톱 인터랙티브 목업으로 바로 이동**합니다.

> 📑 [디자인 시스템 (`DESIGN.md`)](DESIGN.md) · [M1 화면 정의서 (`screen-spec.md`)](docs/milestones/m1/screen-spec.md) · [디자인 디렉터리 가이드 (`design/README.md`)](design/README.md)

<table>
  <tr>
    <th align="center" colspan="2">역할별 시나리오 와이어프레임 보드 (사장 · 매니저 · 크루)</th>
  </tr>
  <tr>
    <td align="center" valign="middle" colspan="2">
      <a href="https://bulkuk.pages.dev/design/">
        <img src="design/previews/wireframe-board.png" alt="벌컥 M1 역할별 시나리오 와이어프레임 보드" width="100%" />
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
        <img src="design/previews/home-desktop.png" alt="벌컥 M1 운영 홈 데스크톱 화면" width="100%" />
      </a><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen&view=desktop"><b>▶ 데스크톱 목업 페이지 바로가기 ↗</b></a>
    </td>
    <td align="center" valign="middle">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen&view=mobile">
        <img src="design/previews/home-mobile.png" alt="벌컥 M1 운영 홈 모바일 PWA 화면" width="100%" />
      </a><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dmanager%26state%3Dopen&view=mobile"><b>▶ 모바일 목업 보기 ↗</b></a>
    </td>
  </tr>
</table>

---

## 문서 구조

### 1. AI 코딩 에이전트 & 프로젝트 컨텍스트
- [`AGENTS.md`](AGENTS.md) — AI 코딩 에이전트 규칙 단일 원본 (컨벤션, 명령어, 금지 사항, 문서 탐색 순서)
- [`CLAUDE.md`](CLAUDE.md) — `AGENTS.md` 참조 진입 파일
- [`DESIGN.md`](DESIGN.md) — 송리단길 타치노미 올리브-차콜 다크 & 메뉴판 크림지 디자인 시스템 단일 원본
- [`docs/intent.md`](docs/intent.md) — 프로젝트 의도(Why), 매장 현장 특성, 이해관계자, 비협상 원칙
- [`docs/context.md`](docs/context.md) — 시스템 아키텍처, 기술 스택, 2단계 환경 분리(`dev`/`prod`), 통합 RBAC/RLS, 보안, 소유권 이관 Runbook
- [`docs/plan.md`](docs/plan.md) — 전체 마일스톤 로드맵 및 GitHub Milestones·Issues 실행 인덱스
- [`docs/backlog.md`](docs/backlog.md) — 마일스톤 외 신규 아이디어 및 조건부 보류 백로그 (리뷰 관리 봇 등)
- [`docs/adr/README.md`](docs/adr/README.md) — 주요 아키텍처·보안·도메인 결정 근거 기록 (ADR-0001~)
- [`docs/infra/README.md`](docs/infra/README.md) — 클라우드 인프라·CI/CD·외부 연동 설정 및 운영 가이드 (Cloudflare Workers, Supabase, GitHub Actions, Kakao OAuth, Discord Webhook)

### 2. 검증 · 트러블슈팅 아카이브 (`docs/archive/`)
- [`docs/archive/qa/2026-12-07-m1-dev-qa-report.md`](docs/archive/qa/2026-12-07-m1-dev-qa-report.md) — **M1 dev 실기기 · E2E QA 검증 보고서** (모바일 `393×852` 실배포 스크린샷 7종 · 시나리오 7종 · Discord 알림 12항목)
- [`docs/archive/troubleshooting/2026-12-07-m1-dev-qa-and-nav-perf-rca.md`](docs/archive/troubleshooting/2026-12-07-m1-dev-qa-and-nav-perf-rca.md) — **M1 트러블슈팅 & 모바일 전환 성능 최적화 RCA** (원인 분석 · 대안 비교 · Before/After 정량 실측치)

### 3. 마일스톤별 기획 · 기술 명세 (Docs-as-Code)

| 마일스톤 | 핵심 범위 | 명세 문서 |
| :--- | :--- | :--- |
| **M1** | 1차 선물 버전 — 카카오 로그인 + 6자리 초대 코드, GPS(30~50m) 출퇴근 체크, 일일 오픈·마감, 근무표·대타 결재, 급여 스냅샷, 매장 허브(레시피북·오픈/마감 매뉴얼·필요 물품), 디스코드 관리자 관제실 알림 및 개발자 문의하기 | [BRD](docs/milestones/m1/brd.md) · [PRD](docs/milestones/m1/prd.md) · [TRD](docs/milestones/m1/trd.md) · [화면 정의서](docs/milestones/m1/screen-spec.md) |
| **M2** | 일일 마감 고도화 — 매출 및 생맥주 케그·안주·부자재 재고 실사, 마감 디스코드 요약 확장 | [BRD](docs/milestones/m2/brd.md) · [PRD](docs/milestones/m2/prd.md) · [TRD](docs/milestones/m2/trd.md) |
| **M3** | 발주·매입 관리 — 안전재고 기반 반자동 발주 승인, 매입 단가 변동 알림, `#발주-매입` 발주봇 연동 | [BRD](docs/milestones/m3/brd.md) · [PRD](docs/milestones/m3/prd.md) · [TRD](docs/milestones/m3/trd.md) |
| **M4** | 경영 대시보드·세무 자동화 — 고정비 템플릿, 영수증 AI 인식(Gemini), 경영 손익/부가세 대시보드, 구글 시트 세무 브릿지, `#경영-세무` 세무봇(선택형 상주 AI 봇 연계) | [BRD](docs/milestones/m4/brd.md) · [PRD](docs/milestones/m4/prd.md) · [TRD](docs/milestones/m4/trd.md) |

### 4. 디스코드 채널별 독립 봇 페르소나 & M1.5 Bot Add-on (`docs/bots/`)
- [`docs/bots/README.md`](docs/bots/README.md) — 5채널×봇 매핑 단일본, M1.5 경량 CQRS 읽기 API(`/api/bot-query` · 정규화 `v_bot_*` Views) 명세 및 Orca Bot / OpenClaw 세팅 가이드
- M1.5 상세: [벌컥 서포트봇](docs/bots/support-bot.md) (`#개발자-문의`) · [벌컥 근태봇](docs/bots/attendance-bot.md) (`#출퇴근-근무표`) · [벌컥 운영봇](docs/bots/operations-bot.md) (`#오픈-마감`)
- M3~M4 초안: [벌컥 발주봇](docs/bots/order-bot.md) (`#발주-매입`) · [벌컥 세무봇](docs/bots/tax-bot.md) (`#경영-세무`)
