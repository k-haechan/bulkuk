# 아키텍처 · 설계 결정 기록 (ADR, `docs/adr/`)

이 디렉터리는 **‘벌컥(Bulkuk)’**의 주요 아키텍처·보안·도메인 정책에 대해 **"왜 다른 대안을 버리고 이렇게 결정했는가(Why / Alternatives / Trade-offs)"**를 기록하는 공간입니다.

* **역할 분리 원칙:**
  * **현재 상태의 단일 원본(What / How):** [`docs/intent.md`](../intent.md) · [`docs/context.md`](../context.md) · [`docs/milestones/m1~m4/`](../plan.md)
  * **결정 근거 및 히스토리(Why / Alternatives):** `docs/adr/0001~NNNN-*.md`
* **작성 및 갱신 규칙:**
  1. 새 결정을 기록할 때는 [`0000-template.md`](0000-template.md)을 복사해 다음 4자리 번호(`NNNN-<한국어-슬러그>.md`)로 작성합니다.
  2. 이미 채택(`Accepted`)된 ADR은 임의로 덮어쓰지 않습니다. 추후 결정이 바뀌면 새 ADR을 추가하고 기존 ADR의 상태를 `Superseded by ADR-XXXX`로 갱신합니다.
  3. 상태 정의: `Accepted`(채택) · `Superseded by ADR-XXXX`(후속 결정으로 대체) · `Deprecated`(폐기)
  4. 결정은 그대로인데 본문의 서술 일부가 이후 구현과 달라졌으면 본문을 고치지 않고 아래 [본문과 달라진 서술](#본문과-달라진-서술-본문은-고치지-않음)에 적습니다. 인덱스의 상태 칸에 `후속 메모`를 표시합니다.

---

## ADR 인덱스

| 번호 | 제목 | 상태 | 결정일 | 주요 연관 문서 |
| :--- | :--- | :--- | :--- | :--- |
| [ADR-0001](0001-nextjs-단일-런타임-및-cloudflare-채택.md) | Next.js App Router 단일 백엔드 및 Cloudflare Workers/Pages 채택 | Accepted | 2026-12-01 | [`context.md`](../context.md) · [`m1/trd.md`](../milestones/m1/trd.md) |
| [ADR-0002](0002-2단계-클라우드-환경-및-소유권-이관-경계.md) | 2단계 클라우드 환경(`dev`/`prod`) 분리 및 무중단 소유권 이관 경계 | Accepted | 2026-12-01 | [`intent.md`](../intent.md) · [`context.md`](../context.md) |
| [ADR-0003](0003-profiles-pii-분리-및-퇴사자-rls-차단.md) | 직원 공용 신원(`profiles`)·PII(`employee_pay_profiles`) 분리 및 퇴사자 RLS 차단 | Superseded by [ADR-0010](0010-m1-영업일-급여-쓰기-권한.md) *(쓰기 경로만. PII 분리·퇴사자 차단·읽기 범위 유지)* | 2026-12-01 | [`context.md`](../context.md) · [`m1/trd.md`](../milestones/m1/trd.md) |
| [ADR-0004](0004-자정-경과-영업일-통합-및-원자적-오픈마감.md) | 자정 경과 영업일(`business_date`) 통합 및 원자적 오픈·마감 트랜잭션 | Superseded by [ADR-0010](0010-m1-영업일-급여-쓰기-권한.md) | 2026-12-01 | [`m1/prd.md`](../milestones/m1/prd.md) · [`m1/trd.md`](../milestones/m1/trd.md) |
| [ADR-0005](0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md) | 디스코드 2계층(Layer 1 무서버 / Layer 2 M1.5 상주 봇) 및 경량 CQRS 읽기 격리 | Accepted *([후속 메모](#본문과-달라진-서술-본문은-고치지-않음))* | 2026-12-01 | [`bots/README.md`](../bots/README.md) · [`context.md`](../context.md) |
| [ADR-0006](0006-클라이언트-직통-storage-업로드-및-고유-uuid-경로.md) | 클라이언트 리사이즈·Storage 직통 업로드 및 고유 파일 UUID 경로 규칙 | Accepted | 2026-12-01 | [`m1/trd.md`](../milestones/m1/trd.md) |
| [ADR-0007](0007-모바일-5탭-상한-및-매장-허브-통합-ia.md) | 모바일 하단 5탭 상한 유지 및 `[매장]` 허브 통합 IA | Accepted | 2026-12-01 | [`m1/prd.md`](../milestones/m1/prd.md) |
| [ADR-0008](0008-시급제-월급제-혼합-정산-및-불변-급여-스냅샷.md) | 시급제(`HOURLY`)·월급제(`MONTHLY`) 혼합 정산 및 불변 급여 스냅샷 | Superseded by [ADR-0010](0010-m1-영업일-급여-쓰기-권한.md) | 2026-12-01 | [`m1/prd.md`](../milestones/m1/prd.md) · [`m1/trd.md`](../milestones/m1/trd.md) |
| [ADR-0009](0009-주휴-야간수당-자동-계산-제외-및-단순-시급제-정산.md) | 주휴·야간수당 자동 계산 제외 및 단순 시급제 정산 | Superseded by [ADR-0010](0010-m1-영업일-급여-쓰기-권한.md) | 2026-12-01 | [`m1/prd.md`](../milestones/m1/prd.md) · [`m1/trd.md`](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) |
| [ADR-0010](0010-m1-영업일-급여-쓰기-권한.md) | M1 영업일 경계, 급여 확정, 쓰기 권한 | Accepted | 2026-12-02 | [M1 PRD](../milestones/m1/prd.md) · [M1 TRD](../milestones/m1/trd.md) |
| [ADR-0011](0011-m1-서버-전용-읽기-조회.md) | M1 서버 전용 읽기 조회 (컬럼 고정 `service_role` 함수) | Accepted *([후속 메모](#본문과-달라진-서술-본문은-고치지-않음))* | 2026-12-08 | [`context.md`](../context.md) · [M1 TRD](../milestones/m1/trd.md) |
| [ADR-0012](0012-근태-보정-입력-검증과-본인-보정-허용.md) | 근태 보정 입력 검증 범위와 매니저 본인 보정 허용 | Accepted | 2026-12-09 | [M1 PRD](../milestones/m1/prd.md) · [M1 TRD](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) |
| [ADR-0013](0013-초대-코드-계정당-시도-제한.md) | 초대 코드 계정당 시도 제한 (DB 카운터) | Accepted *([후속 메모](#본문과-달라진-서술-본문은-고치지-않음))* | 2026-12-09 | [M1 PRD](../milestones/m1/prd.md) · [M1 TRD](../milestones/m1/trd.md) · [`infra/supabase.md`](../infra/supabase.md) |
| [ADR-0014](0014-같은-직원-같은-영업일-근무-일정-1건.md) | 같은 직원·같은 영업일 근무 일정은 1건 | Superseded by [ADR-0024](0024-근무-일정-유니크-인덱스와-중복-시-중단.md) *(유니크 인덱스를 두지 않는다는 결정만. 하루 1건 규칙 유지)* | 2026-12-09 | [M1 PRD](../milestones/m1/prd.md) · [M1 TRD](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) |
| [ADR-0015](0015-리뷰-후속-근무-담당-변경-사장-미퇴근-첫-급여-조건.md) | 근무 담당 변경 보호, 사장 미퇴근 확정 보류, 중도 입사자 첫 급여 조건 정정 | Accepted | 2026-12-10 | [M1 PRD](../milestones/m1/prd.md) · [M1 TRD](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) |
| [ADR-0016](0016-로그인-세션-직접-수정-열-제한-트리거.md) | 로그인 세션 직접 수정의 열·값 제한 (BEFORE UPDATE 트리거) | Accepted | 2026-12-10 | [M1 TRD](../milestones/m1/trd.md) · [`infra/supabase.md`](../infra/supabase.md) |
| [ADR-0017](0017-근무-시간-슬라이더와-오픈-권한-용어.md) | 근무 시간 슬라이더, 매장 기본 근무 시간, `오픈 권한`·`오픈 담당` 용어 구분 | Accepted | 2026-12-10 | [M1 PRD](../milestones/m1/prd.md) · [M1 TRD](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) · [`DESIGN.md`](../../DESIGN.md) |
| [ADR-0021](0021-미근무-확인-근태-복구와-근태-보정-기본-시각.md) | 미근무 확인 근태의 복구 경로, 근태 보정 창의 기본 시각, 마감 휴게 맵 검증 | Accepted | 2026-12-13 | [M1 PRD](../milestones/m1/prd.md) · [M1 TRD](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) · [`infra/supabase.md`](../infra/supabase.md) |
| [ADR-0022](0022-세션-포워딩-전용-서명-키.md) | 세션 포워딩 서명 키를 전용 시크릿으로 분리하고, 없으면 포워딩을 끈다 | Accepted | 2026-12-13 | [`context.md`](../context.md) · [`infra/README.md`](../infra/README.md) · [`infra/cloudflare.md`](../infra/cloudflare.md) |
| [ADR-0023](0023-크루-영업일-조회를-오늘-또는-열린-영업일-배정으로-한정.md) | 크루의 영업일 조회를 오늘 또는 열려 있는 영업일의 오픈 권한 배정으로 한정 | Accepted | 2026-12-13 | [M1 TRD](../milestones/m1/trd.md) · [`context.md`](../context.md) · [`infra/supabase.md`](../infra/supabase.md) |
| [ADR-0024](0024-근무-일정-유니크-인덱스와-중복-시-중단.md) | 같은 직원·같은 영업일 근무 일정 유니크 인덱스 (중복이 있으면 바꾸지 않고 중단) | Accepted | 2026-12-13 | [M1 TRD](../milestones/m1/trd.md) · [`infra/supabase.md`](../infra/supabase.md) |
| [ADR-0026](0026-퇴사일은-퇴사-처리에서만-기록.md) | 퇴사일은 퇴사 처리에서만 기록 (급여 프로필 수정의 퇴사일 인자 제거) | Accepted | 2026-12-13 | [M1 TRD](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) |
| [ADR-0027](0027-매니저-급여-확정-월-잠금-표시-서버-전용-조회.md) | 매니저의 급여 확정 월 잠금 표시 (`service_role` 전용 `get_confirmed_payroll_months`) | Accepted | 2026-12-13 | [M1 TRD](../milestones/m1/trd.md) · [`screen-spec.md`](../milestones/m1/screen-spec.md) · [`context.md`](../context.md) · [`infra/supabase.md`](../infra/supabase.md) |
| [ADR-0028](0028-workers-무료-플랜-cpu-한도-위험-수용.md) | Workers 무료 플랜의 요청당 CPU 한도를 알려진 위험으로 두고 인계 | Accepted | 2026-12-14 | [`infra/cloudflare.md`](../infra/cloudflare.md) · [`intent.md`](../intent.md) |
| [ADR-0029](0029-디스코드-알림-자유-문구-현행-유지.md) | 디스코드 알림의 자유 문구는 M1에서 가리지 않고 싣는다 | Accepted | 2026-12-14 | [`context.md`](../context.md) · [M1 PRD](../milestones/m1/prd.md) · [`infra/integrations.md`](../infra/integrations.md) |
| [ADR-0030](0030-매장-현장-검증을-인계-후-prod-첫-주-운영으로-대신.md) | 매장 현장 검증을 인계 후 `prod` 첫 주 운영으로 대신한다 | Accepted | 2026-12-15 | [`infra/handover-data.md`](../infra/handover-data.md) · [`infra/handover-agent-runbook.md`](../infra/handover-agent-runbook.md) |

---

## 본문과 달라진 서술 (본문은 고치지 않음)

결정 자체는 유효합니다. 아래 서술만 이후 구현과 다르며, 현재 동작의 단일 원본은 오른쪽 문서입니다.

| ADR | 본문의 서술 | 지금 동작 | 바뀐 시점 | 현재 동작의 원본 |
| :--- | :--- | :--- | :--- | :--- |
| [ADR-0013](0013-초대-코드-계정당-시도-제한.md) | 결과 및 트레이드오프: "프런트가 마이그레이션보다 먼저 배포된 동안에는 `lookup_invite_code`가 없으므로 미리보기가 이전 조회 경로로 동작한다. 이 동안 미리보기에는 시도 제한이 없다." | 이전 조회 경로(테이블 직접 조회)는 없다. `lookup_invite_code`가 없거나 호출이 실패하면 미리보기는 재시도 안내만 돌려준다. 시도 제한을 거치지 않는 미리보기 경로가 남지 않는다. | PR #66 (2026-12-10) | [M1 TRD `서버 전용 읽기 조회` 항목](../milestones/m1/trd.md) · [`context.md` 초대 코드 시도 제한](../context.md) |
| [ADR-0011](0011-m1-서버-전용-읽기-조회.md) | 결정 6: "함수 호출이 실패하면 … 페이지는 기존 RLS 세션 조회로 대체한다. 어떤 역할도 이전보다 적게 보지 않는다." | 세션 조회 대체는 그대로다. 다만 `CREW`의 내 급여(`/payroll`)는 대체된 결과로 금액을 계산하지 않고 재시도 안내를 보여 준다. 대체된 결과에는 `CREW`가 읽을 수 없는 마감 영업일이 빠져 있어 금액이 `0원`이나 일부 합계로 나오기 때문이다. `MANAGER`와 금액을 보여 주지 않는 화면은 본문대로다. | Issue #64 후속 (2026-12-13) | [M1 TRD `서버 전용 읽기 조회` 항목](../milestones/m1/trd.md) · [`screen-spec.md` `M1-S07`](../milestones/m1/screen-spec.md) |
| [ADR-0005](0005-디스코드-2계층-알림-및-경량-cqrs-봇-격리.md) | 결정 3: "시급·월급·계좌·연락처·JWT 토큰은 어떤 채널에도 전송하지 않습니다." | 앱이 급여·연락처 필드에서 읽어 알림에 싣는 값은 없다. 다만 문의 본문·보정 사유·대타 사유·마감 전달사항처럼 사람이 직접 적는 문구는 가리지 않고 실리므로, 거기에 적힌 연락처·계좌는 채널에 올라간다. | M1 최초 구현부터 (2026-12-14 [ADR-0029](0029-디스코드-알림-자유-문구-현행-유지.md)로 명시) | [`context.md` 디스코드 PII 및 환경 격리](../context.md) · [M1 PRD](../milestones/m1/prd.md) |
