# ADR-0028: Workers 무료 플랜의 요청당 CPU 한도를 알려진 위험으로 두고 인계

- **상태:** Accepted
- **결정일:** 2026-12-14
- **관련 문서:** [`docs/infra/cloudflare.md`](../infra/cloudflare.md) · [`docs/intent.md`](../intent.md) · [ADR-0001](0001-nextjs-단일-런타임-및-cloudflare-채택.md) · [Issue #92](https://github.com/k-haechan/bulkuk/issues/92)

---

## 배경 (Context)

2026-12-13 `bulkuk-dev`에서 E2E 95건을 실행하던 중 Cloudflare 기본 오류 페이지 `Error 1102 Worker exceeded resource limits`가 나왔습니다. 측정 결과는 [Issue #92](https://github.com/k-haechan/bulkuk/issues/92)와 [`cloudflare.md` 4.6절](../infra/cloudflare.md#46-요청당-cpu-시간-10ms-제한과-error-1102)에 있습니다.

- Workers 무료 플랜의 요청당 CPU 시간 한도는 10ms입니다. Next.js 서버가 요청을 받으면 404 응답도 11~12ms이고 화면 전체는 15~28ms라, 앱 코드를 줄여서는 한도 아래로 내려가지 않습니다.
- 24시간 호출 약 6,300건 중 66건이 CPU 시간 초과로 끊겼습니다. 끊긴 구간은 두 번(2분, 5분)이고 둘 다 E2E를 실행하던 시각입니다. 그 밖의 시간에는 한도를 넘은 요청도 끊기지 않았습니다. 한도가 적용되기 시작하는 조건은 확인하지 못했습니다.
- 측정은 모두 `dev`입니다. `prod`에는 로그인 계정이 없어 실사용 지표가 없습니다.
- 저장 요청이 끊기면 저장은 됐는데 화면만 오류로 바뀔 수 있습니다.

유료 플랜 전환은 제로 코스트 원칙([`intent.md` 5.1절](../intent.md))과 부딪힙니다. Cloudflare 호스팅은 인계 후에도 개발자 계정에 남으므로([`context.md` 8절](../context.md#8-소유권-무중단-이관-runbook)) 비용이 생기면 개발자가 부담합니다.

## 결정 (Decision)

1. M1은 Workers 무료 플랜을 유지한 채 인계합니다. CPU 한도 초과 중단은 알려진 위험으로 둡니다.
2. 다음 `main` 릴리스로 `prod`에 Workers Logs(`observability`)를 켭니다.
3. 인계 뒤 `prod` 지표에서 `Exceeded CPU Time Limits`가 실제 매장 사용 중에 나타나면 유료 플랜 전환이나 호스팅 변경을 새 ADR로 다시 정합니다.
4. 근무표 화면은 저장 뒤 화면을 한 번만 다시 그리게 해, 한도 구간에 걸렸을 때 "저장은 됐는데 화면만 오류"가 나는 경우를 줄입니다(PR #99에서 반영). 다른 화면에는 저장 뒤 `router.refresh()`가 남아 있고, 이번 결정의 범위가 아닙니다.

## 검토한 대안 (Considered Alternatives)

- **Workers 유료 플랜 전환:** 한도 문제는 사라집니다. 월 고정 비용이 생겨 제로 코스트 원칙의 예외가 되는데, 그 근거가 `dev`의 E2E 부하뿐이라 지금 정하지 않았습니다.
- **호스팅 구조 변경:** 상업 이용 약관과 배포 파이프라인을 다시 검증해야 해 인계가 크게 늦어집니다. ADR-0001에서 검토한 무료 대안은 약관이나 유료 전환 조건으로 기각된 상태입니다.
- **인계를 미루고 `prod`에서 먼저 측정:** `prod`에는 계정이 없어 인계 전에는 실사용 부하가 생기지 않습니다.

## 결과 및 트레이드오프 (Consequences)

- **장점:** 월 고정 비용 0원을 유지하고, 실제 매장 지표를 본 뒤 결정합니다.
- **제약 / 주의사항:**
  - 인계 후에도 화면이 `Error 1102`로 열리지 않거나 저장 직후 오류 화면이 뜰 수 있습니다. 요청이 어느 지점에서 끊겼는지에 따라 저장됐을 수도, 안 됐을 수도 있습니다. 화면을 다시 열어 저장 여부를 확인하고, 반영되지 않았으면 다시 저장합니다.
  - 인계 뒤 개발자가 `prod`의 `Errors by invocation status`를 확인해야 합니다. 무료 플랜의 로그는 보관 기간과 하루 수집량에 한도가 있습니다.
  - 직원 수나 화면이 늘면 요청당 CPU 시간이 더 커집니다.
