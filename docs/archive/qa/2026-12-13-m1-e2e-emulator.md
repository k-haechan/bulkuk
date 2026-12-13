# M1 E2E 에뮬레이터 실행 결과 (2026-12-13)

* **대상 목록:** [M1 역할별 E2E 테스트 목록](../../milestones/m1/e2e-test-list.md)(`k-haechan/e2e` 브랜치 커밋 `e317e0f`). 이 브랜치에는 목록 파일이 없어서 그 커밋 기준으로 실행했다.
* **범위:** 목록의 `P0` 43건, 기기에 따라 달라지는 `C-05`·`C-06`·`C-10`·`G-11`, 화면 배치 `D-01`~`D-04`. 역할 간 연계 `X-*`는 웹 워커가 실행한다.
* **함께 본 문서:** [웹 E2E 결과](2026-12-13-m1-e2e-web.md) · [요약 보고서](2026-12-13-m1-e2e-report.md) · [M1 화면 정의서](../../milestones/m1/screen-spec.md)

## 1. 실행 환경

| 항목 | 값 |
| :--- | :--- |
| 대상 | `bulkuk-dev` Cloudflare Workers 배포본(주소의 계정 서브도메인은 문서와 스크린샷에서 가렸다) |
| 배포 코드 | `origin/dev` 머리 `029b38e`로 추정(배포본에서 커밋을 직접 확인하지 않았다) |
| 문서 커밋 기준 | 이 브랜치 시작점 `c2b45f6` |
| iOS | `bulkuk-qa iPhone 17` 시뮬레이터, iOS 26.2, Safari. 입력란에 포커스가 가도 소프트 키보드가 기본으로 뜨지 않는다(iOS가 하드웨어 키보드가 연결된 것으로 본다. 헬퍼를 끊어도 그대로여서 어느 쪽이 연결을 만드는지는 확정하지 못했다). `D-03`만 조율자가 헬퍼의 소프트 키보드 토글로 키보드를 띄워 다시 실행했다 |
| Android | AVD `bulkuk-qa-galaxy`(갤럭시 S24 규격 1080×2340, 420dpi), Android 15, Chrome. 오프라인·GPS 정확도·화면 폭 측정에 Chrome 원격 디버깅을 함께 썼다 |
| 계정 | dev 사장 카카오 계정 1개를 웹 워커와 함께 썼다. 역할 전환과 DB 시드는 웹 워커가 했다 |
| 위치 | 매장 좌표(반경 40m)와 북쪽으로 약 222m 떨어진 지점. 좌표 원값은 적지 않는다 |
| 실행 시각 | 2026-12-13 20:00~23:15(KST) |

**조율자 무응답 구간에서 정한 것:** 대상 주소는 iOS Safari 방문 기록에서, 매장 좌표는 사장 `관리 → 매장 설정` 화면에서 읽었다(이후 조율자 답과 일치함을 확인). 오늘 영업일을 쓰는 항목은 조율자가 차례를 준 뒤에만 실행했다.

## 2. 건수 요약

대상은 50건이다(`P0` 43건 + `C-06`·`C-10`·`G-11` + `D-01`~`D-04`). 조율자 지시로 기기에서 하지 않은 공통 항목 6건(`G-05`·`G-06`·`G-07`·`G-09`·`G-10`·`G-12`)은 표 끝 쪽에 따로 적었고 아래 건수에는 넣지 않았다.

| 기기 | 통과 | 실패 | 미실행 | 웹에서 실행 | 합계 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| iOS | 38 | 1 | 3 | 8 | 50 |
| Android | 40 | 1 | 1 | 8 | 50 |

* **실패:** 두 기기 `D-03`(바텀시트 입력 중 소프트 키보드가 제출 버튼을 덮음, 이슈 2). iOS는 조율자가 다시 실행한 결과다.
* **미실행:** iOS `C-06`(시뮬레이터에서 GPS 정확도 지정 불가), iOS `G-11`(시뮬레이터가 호스트 네트워크를 같이 써서 단독으로 끊을 수 없음), 두 기기 `M-07`(다른 근무자 출근 기록이 필요해 웹 시드 필요).
* **웹에서 실행:** `X-01`~`X-07`, `C-03`(기기 차례에는 `오픈 권한` 있는 일정만 시드됨).
* **이슈:** 2건, 모두 심각도 낮음.

## 3. 항목별 결과

`통과` / `실패` / `미실행`. 웹 워커 몫인 `X-*`, 기기 차례에 시드가 없던 `C-03`, 조율자가 웹으로 돌린 공통 항목은 "웹에서 실행"으로 적었다. 실행 순서는 사장 → 매니저 → 크루 → 공통이고, 표는 목록 순서(공통 → 크루 → 매니저 → 사장 → 배치 → 연계)로 적었다.

| ID | iOS | Android | 비고 |
| :--- | :--- | :--- | :--- |
| G-01 | 통과 | 통과 | 기기 세션을 지키려고 호스트에서 쿠키 없이 요청했다(서버 리다이렉트라 기기와 무관). `/` → `/auth`, `/payroll` → `/auth?next=%2Fpayroll`, `/admin` → `/auth?next=%2Fadmin` |
| G-02 | 통과 | 통과 | 위와 같이 호스트에서 확인. `401` JSON `UNAUTHENTICATED`, 페이지 리다이렉트 아님 |
| G-03 | 통과 | 통과 | 미연결 상태에서 새로 고침과 `/`, `/payroll`, `/admin` 직접 열기 모두 `/auth` `초대 코드 연결` 화면(`카카오 로그인 완료 · 프로필 연결 대기`). [iOS](images/2026-12-13-e2e/ios-G-03-invite-code-forced.png) · [Android](images/2026-12-13-e2e/android-G-03-invite-code-forced.png) |
| G-04 | 통과 | 통과 | 조율자가 준 기기별 코드를 한 번씩 입력(틀린 입력·실패 0회). 확인 카드 iOS `E2E-크루C수정 · 크루 (CREW)`, Android `E2E-크루A · 크루 (CREW)` → `[내 정보 맞아요 · 시작하기]` → 크루 홈. Android는 마지막으로 연 주소가 `/admin`이어서 연결 직후 `접근 권한이 없습니다.` 토스트와 함께 홈에 왔다. 같은 코드 재사용 불가는 실패 횟수를 늘리지 않으려고 기기에서 시도하지 않았다(웹에서 실행). 코드는 가렸다. [iOS 카드](images/2026-12-13-e2e/ios-G-04-confirm-card.png) · [iOS 홈](images/2026-12-13-e2e/ios-G-04-crew-home.png) · [Android 카드](images/2026-12-13-e2e/android-G-04-confirm-card.png) · [Android 홈](images/2026-12-13-e2e/android-G-04-crew-home.png) |
| G-08 | 통과 | 통과 | 퇴사 처리된 프로필에 연결된 상태에서 새로 고침, `/payroll`, `/store/recipes` 직접 열기 모두 `/auth/inactive` `비활성화된 계정입니다`. `[로그아웃]`은 다시 로그인할 수 없어 누르지 않았다(웹에서 실행). [iOS](images/2026-12-13-e2e/ios-G-08-inactive.png) · [Android](images/2026-12-13-e2e/android-G-08-inactive.png) |
| G-05 | 웹에서 실행 | 웹에서 실행 | 조율자 지시로 기기에서 실행하지 않음 |
| G-06 | 웹에서 실행 | 웹에서 실행 | 조율자 지시로 기기에서 실행하지 않음 |
| G-07 | 웹에서 실행 | 웹에서 실행 | 조율자 지시로 기기에서 실행하지 않음 |
| G-09 | 미실행 | 미실행 | 조율자 지시로 기기에서 실행하지 않음 |
| G-10 | 웹에서 실행 | 웹에서 실행 | 조율자 지시로 기기에서 실행하지 않음 |
| G-12 | 웹에서 실행 | 웹에서 실행 | 조율자 지시로 기기에서 실행하지 않음 |
| G-11 | 미실행 | 통과 | iOS 시뮬레이터는 호스트 네트워크를 같이 써서 웹 워커에 영향 없이 끊을 수 없었다. Android는 비행기 모드에서 상단 배너 `오프라인 상태입니다 · 출퇴근 체크와 오픈·마감 저장은 네트워크 연결이 필요합니다`, 물품 등록은 제출 시 `오프라인 상태에서는 물품을 등록할 수 없습니다.`로 막히고 입력값 유지(버튼 자체는 비활성 아님), 복구하면 배너 해제. 출퇴근 체크 차단은 그날 영업이 마감된 상태라 따로 보지 못했다. [배너](images/2026-12-13-e2e/android-G-11-offline-banner.png) · [등록 차단](images/2026-12-13-e2e/android-G-11-supply-blocked.png) |
| C-01 | 통과 | 통과 | 하단 탭 `홈·매장·근무표·내 급여` 4개. [iOS](images/2026-12-13-e2e/ios-C-01-tabs.png) · [Android](images/2026-12-13-e2e/android-C-01-tabs.png) |
| C-02 | 통과 | 통과 | `/admin`, `/operations/close` 모두 `/` + `접근 권한이 없습니다.` [iOS](images/2026-12-13-e2e/ios-C-02-admin-blocked.png) · [Android](images/2026-12-13-e2e/android-C-02-close-blocked.png) |
| C-03 | 웹에서 실행 | 웹에서 실행 | 기기 차례의 시드가 `오픈 권한` 있는 일정뿐이었다 |
| C-04 | 통과 | 통과 | 반경 안 출근 체크 성공, 홈 `내 출퇴근`이 `근무 중`과 출근 시각으로 갱신. [iOS](images/2026-12-13-e2e/ios-C-04-home-metric.png) · [Android](images/2026-12-13-e2e/android-C-04-checkin.png) |
| C-05 | 통과 | 통과 | 크루 계정으로 `측정 거리 222.4m / 허용 반경 40m`(Android 222.2m), 같은 버튼으로 재시도해 출근. 사장 계정으로도 같은 결과. [iOS](images/2026-12-13-e2e/ios-C-05-crew-out-of-radius.png) · [Android](images/2026-12-13-e2e/android-C-05-crew-out-of-radius.png) |
| C-06 | 미실행 | 통과 | iOS 시뮬레이터는 위치 정확도 값을 바꿀 수 없다. Android는 Chrome 원격 디버깅으로 정확도 ±120m를 주자 `실내 GPS 정확도 낮음 (±120m)`, `[다시 측정]`, `[현재 값으로 시도]` 노출(사장 계정). [Android](images/2026-12-13-e2e/android-C-06-low-accuracy.png) |
| C-07 | 통과 | 통과 | 퇴근 체크 성공, 시트에 대상 영업일 `2026-12-13`. 자정을 넘기는 경우는 실행 시각(22~23시) 때문에 기기에서 보지 못했다. [iOS](images/2026-12-13-e2e/ios-C-07-checkout-done.png) · [Android](images/2026-12-13-e2e/android-C-07-checkout-done.png) |
| C-10 | 통과 | 통과 | 위치 권한 거부 시 `위치 권한이 거부되었습니다. 브라우저 설정에서 위치 권한을 허용해 주세요.`(사장 계정). [iOS](images/2026-12-13-e2e/ios-C-10-permission-denied.png) · [Android](images/2026-12-13-e2e/android-C-10-permission-denied.png) |
| C-11 | 통과 | 통과 | 홈 `오늘 오픈 권한 지정됨` 카드 → 출근 체크 → 필수 매뉴얼·전달사항 체크 → `[매장 오픈 시작하기]` → `영업 중 · 22:54 오픈`(Android 23:01). [카드](images/2026-12-13-e2e/ios-C-11-open-card.png) · [iOS 배지](images/2026-12-13-e2e/ios-C-11-open-badge.png) · [Android](images/2026-12-13-e2e/android-C-11-opened.png) |
| C-14 | 통과 | 통과 | 본인 일정·기록만 보이고 `[일정 등록]`·수정·삭제·승인·반려 없음. 본인 일정에 `대타·변경` 버튼만. [iOS](images/2026-12-13-e2e/ios-C-14-shifts-own-only.png) · [Android](images/2026-12-13-e2e/android-C-14-shifts-own-only.png) |
| C-15 | 통과 | 통과 | 후보에 본인·사장·퇴사자 없음. iOS는 12-26 일정에 `E2E-크루B` 대타 요청을 접수해 `내 요청`에 `결재 대기`. Android는 중복을 피하려고 후보 확인까지만 했다. [iOS 후보](images/2026-12-13-e2e/ios-C-15-candidates.png) · [iOS 대기](images/2026-12-13-e2e/ios-C-15-pending.png) · [Android 후보](images/2026-12-13-e2e/android-C-15-candidates.png) |
| C-18 | 통과 | 통과 | `시급제 · HOURLY`, `확정 전 집계`, `마감하지 않은 오늘 근무와 남은 근무 일정은 아직 포함되지 않아요.`, 본인 기록만. 금액은 가렸다. [iOS](images/2026-12-13-e2e/ios-C-18-my-pay-hourly.png) · [Android](images/2026-12-13-e2e/android-C-18-my-pay-hourly.png) |
| C-23 | 통과 | 통과 | 홈 퀵카드 `[바로 등록]`으로 보통·긴급 등록, 긴급은 최상단 `긴급` 배지. 디스코드는 저장 성공만 확인. [iOS](images/2026-12-13-e2e/ios-C-23-urgent-top.png) · [Android](images/2026-12-13-e2e/android-C-23-urgent-top.png) |
| M-01 | 통과 | 통과 | 하단 탭 `홈·오픈·마감·매장·근무표·내 급여`, `관리` 없음. [iOS](images/2026-12-13-e2e/ios-M-01-tabs.png) · [Android](images/2026-12-13-e2e/android-M-01-tabs.png) |
| M-02 | 통과 | 통과 | `/admin` → `/` + `접근 권한이 없습니다.` [iOS](images/2026-12-13-e2e/ios-M-02-admin-blocked.png) · [Android](images/2026-12-13-e2e/android-M-02-admin-blocked.png) |
| M-03 | 통과 | 통과 | 출근 전 `[출근 체크 먼저 하기]`만 보임 → 출근 → 필수 체크 → 오픈, `오픈 전 출근 1건이 자동 귀속` 안내. [iOS](images/2026-12-13-e2e/ios-M-03-checkin-first.png) · [Android](images/2026-12-13-e2e/android-M-03-opened.png) |
| M-05 | 통과 | 통과 | STEP 1 확인 → STEP 2 필수 매뉴얼 + `전달할 특이사항 없음` → 마감 → `마감 완료 기록`. iOS는 M-06 흐름(동시 퇴근 켬)으로 같은 단계를 거쳤다. Android에서 동시 퇴근 토글을 끄면 본인 행이 `퇴근 미체크` 미해결로 바뀌고 `[퇴근 시간 직접 기입]`(보정)을 요구해, 보정 행을 만들지 않으려고 다시 켜고 마감했다. [Android STEP 2](images/2026-12-13-e2e/android-M-05-step2.png) · [마감 기록](images/2026-12-13-e2e/android-M-05-closed.png) · [토글 끔](images/2026-12-13-e2e/android-M-05-toggle-off-unresolved.png) |
| M-06 | 통과 | 통과 | 토글 기본 켬, 버튼 `[일일 마감 + 내 퇴근 완료하기]`, 마감과 퇴근 동시 기록, 홈 `22:09 출근 · 22:17 퇴근`(Android `22:23 · 22:25`) `보정` 표시 없음. [iOS 버튼](images/2026-12-13-e2e/ios-M-06-close-with-checkout.png) · [iOS 결과](images/2026-12-13-e2e/ios-M-06-closed.png) |
| M-07 | 미실행 | 미실행 | 다른 근무자의 출근 기록이 필요한데 계정이 1개라 기기에서 만들 수 없다. 웹 시드가 필요해 웹 결과를 따른다 |
| M-08 | 통과 | 통과 | 직접 만든 미출근 일정(`E2E-크루A`)에 `[미근무(결근/취소) 처리]` → 사유 선택 → `미해결 0건`. [iOS](images/2026-12-13-e2e/ios-M-08-resolved.png) · [Android](images/2026-12-13-e2e/android-M-08-resolved.png) |
| M-16 | 통과 | 통과 | 매니저 선택 시 `오픈 권한 지정` 없음, 크루 선택 시 있음. 후보에 퇴사자 없음. 등록 → `오픈 권한`으로 수정 → 삭제(확인 창). [크루 폼](images/2026-12-13-e2e/ios-M-16-crew-open-permission.png) · [매니저 폼](images/2026-12-13-e2e/android-M-16-manager-no-open-permission.png) · [수정](images/2026-12-13-e2e/android-M-16-edited-open-permission.png) |
| M-18 | 통과 | 통과 | iOS 승인(`E2E-매니저` 12-29 → `E2E-크루C수정`, 대기 2→1, 다음 주 근무표 12-29가 `크루C수정`), Android 반려(`E2E-크루B` 12-28, 대기 0, 근무표 그대로). [iOS](images/2026-12-13-e2e/ios-M-18-approved.png) · [Android](images/2026-12-13-e2e/android-M-18-rejected.png) · [근무표](images/2026-12-13-e2e/android-M-18-schedule-reflected.png) |
| M-21 | 통과 | 통과 | `고정 월급제`, `이번 달 월급 (확정 전)`, 월급 전액 기준 안내, 본인 기록만. 금액은 가렸다. [iOS](images/2026-12-13-e2e/ios-M-21-my-pay-monthly.png) · [Android](images/2026-12-13-e2e/android-M-21-my-pay-monthly.png) |
| M-23 | 통과 | 통과 | 본인 물품 등록 → `[구매 완료]` → `구매 완료 내역`으로 이동 → `[다시 필요로 되돌리기]` → 목록 복귀 → 삭제. [iOS](images/2026-12-13-e2e/ios-M-23-purchased.png) · [Android](images/2026-12-13-e2e/android-M-23-restored.png) |
| O-01 | 통과 | 통과 | 하단 탭 `홈·오픈·마감·매장·근무표·관리`, `/payroll` → `/admin?tab=pay`. [iOS](images/2026-12-13-e2e/ios-O-01-payroll-redirect.png) · [Android](images/2026-12-13-e2e/android-O-01-payroll-redirect.png) |
| O-02 | 통과 | 통과 | 반경 밖 `매장 허용 반경(40m) 밖에서는 오픈할 수 없습니다 (현재 약 222.4m)`, 입력값 유지. 출근 체크 없이 반경 안 오픈 성공. [거부](images/2026-12-13-e2e/ios-O-02-open-rejected.png) · [성공](images/2026-12-13-e2e/android-O-02-open-success.png) |
| O-03 | 통과 | 통과 | STEP 1 목록에 사장 본인 없음(자동 제외 안내) → 마감 완료. [STEP 1](images/2026-12-13-e2e/ios-O-03-close-step1-no-owner.png) · [Android](images/2026-12-13-e2e/android-O-03-close-done.png) |
| O-04 | 통과 | 통과 | iOS 월급제 매니저, Android 시급제 크루 등록 → `초대 대기` + 6자리 코드. `[카톡 공유용 복사]` 내용에 앱 주소(`/auth`)·코드·안내 문구 포함(클립보드로 확인, 코드는 가렸다). [iOS](images/2026-12-13-e2e/ios-O-04-invite-issued.png) · [Android](images/2026-12-13-e2e/android-O-04-invite-issued.png) |
| O-08 | 통과 | 통과 | 퇴사 처리 → `퇴사 · 차단` 배지·토스트. 사장 카드는 `본인 비활성화가 차단됩니다`, 관리 버튼 없음. [iOS](images/2026-12-13-e2e/ios-O-08-deactivated-toast.png) · [Android](images/2026-12-13-e2e/android-O-08-deactivated-badge.png) |
| O-09 | 통과 | 통과 | 지급 대상과 `확정 전 합계`, `[조정 (+/-)]` 입력 → 프리뷰, `조정 1명 · 합계 +10,000원`. 저장하지 않았다. 조정 입력란 이슈 1 참고. [iOS](images/2026-12-13-e2e/ios-O-09-payroll-adjust-preview.png) · [Android](images/2026-12-13-e2e/android-O-09-payroll-adjust-preview.png) |
| O-10 | 통과 | 통과 | 조율자 지시로 확정은 실행하지 않고, 이미 확정된 2026-10 화면만 봤다. `확정 완료 (잠금)`, 조정·확정 버튼 없음. 확정 동작 자체는 웹 결과를 따른다. [iOS](images/2026-12-13-e2e/ios-O-10-oct-confirmed-locked.png) · [Android](images/2026-12-13-e2e/android-O-10-oct-confirmed-locked.png) |
| O-16 | 통과 | 통과 | 사진·재료 없이 등록, 수정, 삭제(확인 창). [iOS](images/2026-12-13-e2e/ios-O-16-recipe-no-photo.png) · [Android](images/2026-12-13-e2e/android-O-16-recipe-detail.png) |
| O-17 | 통과 | 통과 | 필수 매뉴얼 등록 → 오픈 체크리스트에 `필수` 배지 → 수정 → 삭제. [iOS](images/2026-12-13-e2e/ios-O-17-open-checklist-required.png) · [Android](images/2026-12-13-e2e/android-O-17-open-checklist-required.png) |
| D-01 | 통과 | 통과 | 하단 탭 5개가 한 줄, 줄바꿈 없음. [iOS](images/2026-12-13-e2e/ios-O-01-owner-home-tabs.png) · [Android](images/2026-12-13-e2e/android-D-01-owner-home-tabs.png) |
| D-02 | 통과 | 통과 | iOS는 Safari 하단 도구막대 위, Android는 제스처 내비게이션 위에 탭이 놓인다. 홈 화면에 추가한 PWA 단독 실행은 보지 않았다 |
| D-03 | 실패 | 실패 | 두 기기 모두 소프트 키보드가 바텀시트의 제출 버튼을 덮는다. iOS는 워커 실행 때 소프트 키보드가 뜨지 않아 미실행이었다(기기 안 키보드 설정 변경으로는 뜨지 않았고, Xcode 27에는 Simulator.app이 없다). 조율자가 에뮬레이터 헬퍼의 소프트 키보드 토글(헬퍼 WebSocket에 `0x0c` 1바이트)로 키보드를 띄워 다시 실행했다. 사장 `매뉴얼 등록` 시트에서 `항목 제목`을 누르면 키보드가 `[매뉴얼 등록]` 버튼을 완전히 덮는다(제출하지 않고 닫음). [iOS 키보드](images/2026-12-13-e2e/ios-D-03-soft-keyboard-covers-submit.png) · [iOS 워커 재시도(키보드 없음)](images/2026-12-13-e2e/ios-D-03-no-soft-keyboard.png). 이슈 2 참고 |
| D-04 | 통과 | 통과 | iOS 5개 화면 가로 스와이프에 흔들림 없음. Android 9개 화면 `scrollWidth = clientWidth = 412`. [iOS](images/2026-12-13-e2e/ios-D-04-shifts-no-overflow.png) |
| X-01 | 웹에서 실행 | 웹에서 실행 | |
| X-02 | 웹에서 실행 | 웹에서 실행 | |
| X-03 | 웹에서 실행 | 웹에서 실행 | |
| X-04 | 웹에서 실행 | 웹에서 실행 | |
| X-05 | 웹에서 실행 | 웹에서 실행 | |
| X-06 | 웹에서 실행 | 웹에서 실행 | |
| X-07 | 웹에서 실행 | 웹에서 실행 | |

## 4. 이슈

원인 분석은 [요약 보고서](2026-12-13-m1-e2e-report.md)의 "원인 분석"에 있다.

### 이슈 1. 급여 조정 금액 입력란의 `0`이 지워지지 않아 `010000`으로 입력된다

* **ID:** O-09
* **역할·기기:** 사장 · iOS, Android
* **재현:**
  1. 사장으로 `관리 → 급여` 탭을 연다.
  2. 직원 행의 `[조정 (+/-)]`을 누른다.
  3. 미리 채워진 `0`이 있는 금액 입력란을 눌러 `10000`을 입력한다.
* **기대:** 입력란을 누르면 `0`이 지워지거나 전체 선택되어 `10000`이 된다.
* **실제:** `0` 뒤에 이어 붙어 `010000`이 표시된다. 프리뷰 합계는 `+10,000원`으로 계산되어 금액 자체는 맞다.
* **스크린샷:** [iOS](images/2026-12-13-e2e/ios-ISSUE-adjust-leading-zero.png) · [Android](images/2026-12-13-e2e/android-ISSUE-adjust-leading-zero.png)
* **심각도:** 낮음

### 이슈 2. 바텀시트에서 입력하는 동안 제출 버튼이 가려진다

* **ID:** D-03
* **역할·기기:** 사장·크루 · Android, iOS
* **재현:**
  1. 사장으로 `매장 → 매뉴얼`에서 `[매뉴얼 등록]` 바텀시트를 연다(Android는 크루 홈 `[바로 등록]` 필요 물품 시트도 같다).
  2. 제목 입력란을 눌러 입력한다.
  3. 입력란에 포커스가 있는 상태로 제출 버튼을 누른다.
* **기대:** 키보드나 브라우저 도구막대가 떠도 제출 버튼이 보이고 한 번에 눌린다.
* **실제:** Android는 소프트 키보드가 제출 버튼을 덮어, 시트 안을 스크롤해야 버튼이 보인다(급여 조정 숫자 키보드도 버튼 절반을 덮는다). iOS도 소프트 키보드가 뜨면 매뉴얼 등록 시트의 제출 버튼이 키보드에 완전히 가려진다(조율자 재실행). 소프트 키보드가 없는 상태(하드웨어 키보드)에서는 매뉴얼 등록 시트에서 Safari의 떠 있는 주소 막대가 제출 버튼 위로 올라와, 첫 탭은 포커스만 풀리고 두 번째 탭에 제출됐다. iOS의 물품 등록·대타 요청 시트는 버튼이 주소 막대 위에 보여 한 번에 제출됐다.
* **스크린샷:** [iOS 키보드](images/2026-12-13-e2e/ios-D-03-soft-keyboard-covers-submit.png) · [Android 키보드](images/2026-12-13-e2e/android-D-03-keyboard-covers-submit.png) · [Android 스크롤 후](images/2026-12-13-e2e/android-D-03-scroll-reach-submit.png) · [iOS 주소 막대](images/2026-12-13-e2e/ios-D-03-safari-toolbar-over-submit.png) · [Android 물품 시트](images/2026-12-13-e2e/android-C-23-urgent-form.png)
* **심각도:** 낮음

### 참고(이슈 아님)

* Android Chrome은 페이지마다 `Translate page?` 팝업을 띄웠다. 앱 동작에는 영향이 없었다.
* iOS Safari는 위치를 요청할 때마다 사이트 위치 허용 창을 띄웠다.
* iOS는 진행 중 orca 에뮬레이터 연결이 두 번 풀려 다시 붙였고, `simctl` 스크린샷이 멈춰 에뮬레이터 화면 스트림에서 캡처했다. 결과에는 영향이 없다.

## 5. 정리한 테스트 데이터

| 데이터 | 기기 | 처리 |
| :--- | :--- | :--- |
| 직원 `E2E-ios-매니저`(월급제 매니저) | iOS | 등록 후 퇴사 처리 |
| 직원 `E2E-and-크루`(시급제 크루) | Android | 등록 후 퇴사 처리 |
| 레시피 `E2E-ios-레시피`, `E2E-and-레시피` | 각 기기 | 등록 → 수정 → 삭제 |
| 오픈 필수 매뉴얼 `E2E-ios-필수 매뉴얼`, `E2E-and-필수 매뉴얼` | 각 기기 | 등록 → 오픈 체크리스트 확인 → 수정 → 삭제 |
| 2026-12-13 영업일 오픈·마감 | iOS 20:34/20:37, Android 20:52/20:53 | iOS 기록은 웹 워커가 비운 뒤 Android가 다시 사용 |
| 12월 급여 조정 `+10,000원`(E2E-크루B) | 각 기기 | 확정 전 미리보기만. 저장하지 않았다 |
| (매니저) 2026-12-13 근무 일정 `E2E-크루A` 17:00~01:30 | 각 기기 | 만든 뒤 마감 STEP 1에서 미근무 처리(iOS 사유 `일정 취소 (영업 한산)`, Android `당일 병가 · 휴무`) |
| (매니저) 2026-12-13 근무 일정 `E2E-크루B` 17:00~01:30 | 각 기기 | 등록 → `오픈 권한` 지정으로 수정 → 삭제 |
| (매니저) 2026-12-13 출퇴근 체크·오픈·마감 | iOS 22:09 출근·22:11 오픈·22:17 마감, Android 22:23 출근·22:24 오픈·22:25 마감 | 마감과 동시 퇴근. iOS 기록은 웹 워커가 12-01로 옮긴 뒤 Android가 다시 사용 |
| (매니저) 대타 요청 결재 | iOS 승인(E2E-매니저 12-29 → E2E-크루C수정), Android 반려(E2E-크루B 12-28) | 웹 워커가 시드한 요청 2건 |
| (매니저) 필요 물품 `E2E-ios-물품`, `E2E-and-물품` | 각 기기 | 등록 → 구매 완료 → 다시 필요로 되돌리기 → 삭제 |
| (크루) 2026-12-13 출퇴근 체크·오픈 | iOS 22:53 출근·22:54 오픈·22:58 퇴근, Android 23:01 출근·23:01 오픈·23:03 퇴근 | 크루는 마감할 수 없어 영업일을 열어 둔 채 넘겼다. 웹 워커가 마감 처리해 옮겼다 |
| (크루) 필요 물품 `E2E-ios-크루 물품`·`E2E-ios-크루 긴급`, `E2E-and-크루 물품`·`E2E-and-크루 긴급` | 각 기기 | 등록 확인 후 삭제 |
| (크루) 대타 요청 `E2E-크루A` 12-26 → `E2E-크루B` | iOS | 결재 대기로 남김(웹 워커에 알림) |
| (공통) 초대 코드 연결 | iOS `E2E-크루C수정`, Android `E2E-크루A` | 웹 워커가 발급한 기기별 코드로 연결. 이후 웹 워커가 퇴사자 프로필로 다시 연결했다 |
