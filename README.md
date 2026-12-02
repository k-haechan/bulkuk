# 벌컥 (Bulkuk)

타치노미 맥주집 **‘벌컥(Bulkuk)’**을 위한 통합 매장 관리 및 세무 자동화 PWA 플랫폼 레포지토리입니다.

---

## M1 화면 미리보기 & 시나리오 와이어프레임

송리단길 벌컥 실제 매장 인테리어와 빈티지 메뉴판 컨셉([`DESIGN.md`](DESIGN.md))을 반영한 M1 운영 화면입니다. **아래 스크린샷이나 `목업 보기` 링크를 클릭하면 모바일·데스크톱 전환이 가능한 인터랙티브 목업 페이지로 바로 이동**합니다.

> 🌐 **[시나리오 와이어프레임 & 전체 페이지 보드 바로가기 ↗](https://bulkuk.pages.dev/design/)** · [M1 화면 정의서](docs/milestones/m1/screen-spec.md) · [디자인 가이드](design/README.md)

<table>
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

### 핵심 현장 흐름 · 엣지 케이스 목업

<table>
  <tr>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-recipe-detail.html%3Fid%3Drec-perfect%26role%3Dcrew">
        <img src="design/captures/16_store_recipe_detail_perfect.png" width="180" alt="생맥주 퍼펙트 레시피 상세" />
      </a><br/>
      <b>매장 레시피북 (M1-F8)</b><br/>
      <sub>푸어링 4종 · 탭 확대 · 재료표</sub><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fstore-recipe-detail.html%3Fid%3Drec-perfect%26role%3Dcrew">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok">
        <img src="design/captures/13_close_manager_solo_clockout.png" width="180" alt="매니저 단독 마감 동시 퇴근" />
      </a><br/>
      <b>매니저 단독 마감 동시 퇴근</b><br/>
      <sub>close_store 원자적 RPC</sub><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Foperations-close.html%3Frole%3Dmanager%26state%3Dmanager-solo-close%26modal%3Dsolo-gps-ok">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen%26sheet%3Dgps-fail">
        <img src="design/captures/08_gps_radius_fail_78m.png" width="180" alt="GPS 허용 반경 초과 차단" />
      </a><br/>
      <b>GPS 반경 초과 차단 (78m)</b><br/>
      <sub>서버 Haversine 40m 검증</sub><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fhome.html%3Frole%3Dcrew%26state%3Dopen%26sheet%3Dgps-fail">▶ 목업 보기 ↗</a>
    </td>
    <td align="center" width="25%" valign="top">
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fadmin.html%3Frole%3Downer%26tab%3Dpay%26modal%3Dadjust">
        <img src="design/captures/21_admin_payroll_adjust.png" width="180" alt="사장 월말 급여 조정" />
      </a><br/>
      <b>월급제 · 월말 급여 조정</b><br/>
      <sub>LEFT JOIN · 409 확정 잠금</sub><br/>
      <a href="https://bulkuk.pages.dev/design/mockup.html?target=pages%2Fadmin.html%3Frole%3Downer%26tab%3Dpay%26modal%3Dadjust">▶ 목업 보기 ↗</a>
    </td>
  </tr>
</table>

---

## 문서 구조

### 1. AI 코딩 에이전트 & 프로젝트 컨텍스트
- [`AGENTS.md`](AGENTS.md) — AI 코딩 에이전트 규칙 단일 원본 (컨벤션, 명령어, 금지 사항, 문서 탐색 순서)
- [`CLAUDE.md`](CLAUDE.md) — `AGENTS.md` 참조 진입 파일
- [`docs/intent.md`](docs/intent.md) — 프로젝트 의도(Why), 매장 현장 특성, 이해관계자, 비협상 원칙
- [`docs/context.md`](docs/context.md) — 시스템 아키텍처, 기술 스택, 2단계 환경 분리(`dev`/`prod`), 통합 RBAC/RLS, 보안, 소유권 이관 Runbook
- [`docs/plan.md`](docs/plan.md) — 전체 마일스톤 로드맵 및 현재 마일스톤(M1) 단계별 실행 체크리스트
- [`docs/backlog.md`](docs/backlog.md) — 마일스톤 외 신규 아이디어 및 조건부 보류 백로그 (리뷰 관리 봇 등)

### 2. 마일스톤별 기획 · 기술 명세 (Docs-as-Code)

| 마일스톤 | 핵심 범위 | BRD | PRD | TRD |
| :--- | :--- | :--- | :--- | :--- |
| **M1** | 1차 선물 버전 — 카카오 로그인 + 6자리 초대 코드, GPS(30~50m) 출퇴근 체크, 일일 오픈·마감, 근무표·대타 결재, 급여 스냅샷, 매장 허브(레시피북·오픈/마감 매뉴얼·필요 물품), 디스코드 관리자 관제실 알림 및 개발자 문의하기 | [M1 BRD](docs/milestones/m1/brd.md) | [M1 PRD](docs/milestones/m1/prd.md) | [M1 TRD](docs/milestones/m1/trd.md) |
| **M2** | 일일 마감 고도화 — 매출 및 생맥주 케그·안주·부자재 재고 실사, 마감 디스코드 요약 확장 | [M2 BRD](docs/milestones/m2/brd.md) | [M2 PRD](docs/milestones/m2/prd.md) | [M2 TRD](docs/milestones/m2/trd.md) |
| **M3** | 발주·매입 관리 — 안전재고 기반 반자동 발주 승인, 매입 단가 변동 알림, `#발주-매입` 발주봇 연동 | [M3 BRD](docs/milestones/m3/brd.md) | [M3 PRD](docs/milestones/m3/prd.md) | [M3 TRD](docs/milestones/m3/trd.md) |
| **M4** | 경영 대시보드·세무 자동화 — 고정비 템플릿, 영수증 AI 인식(Gemini), 경영 손익/부가세 대시보드, 구글 시트 세무 브릿지, `#경영-세무` 세무봇(선택형 상주 AI 봇 연계) | [M4 BRD](docs/milestones/m4/brd.md) | [M4 PRD](docs/milestones/m4/prd.md) | [M4 TRD](docs/milestones/m4/trd.md) |

### 3. 디스코드 채널별 독립 봇 페르소나 & M1.5 Bot Add-on (`docs/bots/`)
- [`docs/bots/README.md`](docs/bots/README.md) — 5채널×봇 매핑 단일본, M1.5 경량 CQRS 읽기 API(`/api/bot-query` · 정규화 `v_bot_*` Views) 명세 및 Orca Bot / OpenClaw 세팅 가이드
- M1.5 상세: [벌컥 서포트봇](docs/bots/support-bot.md) (`#개발자-문의`) · [벌컥 근태봇](docs/bots/attendance-bot.md) (`#출퇴근-근무표`) · [벌컥 운영봇](docs/bots/operations-bot.md) (`#오픈-마감`)
- M3~M4 초안: [벌컥 발주봇](docs/bots/order-bot.md) (`#발주-매입`) · [벌컥 세무봇](docs/bots/tax-bot.md) (`#경영-세무`)
