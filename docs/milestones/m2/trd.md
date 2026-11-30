# M2 TRD — 일일 마감 고도화 기술 요구사항 (초안)

* **마일스톤:** M2 (Milestone 2)
* **상태:** 초안 (착수 시점 상세 컬럼·인덱스 확정 예정)
* **연관 문서:** [M2 BRD](brd.md) · [M2 PRD](prd.md) · [`context.md`](../../context.md)

---

## 1. M2 확장 데이터 모델 개요

M2 테이블은 M1의 `stores` 및 `daily_operations`에 종속되도록 마이그레이션(`backend/supabase/migrations/`)으로 확장한다.

* **`inventory_items`:**
  * 품목 마스터 (`store_id`, 카테고리: 생맥주 케그 / 안주 / 부자재, 품목명, 단위, 안전재고 기준, 최근 확정 매입 단가)
* **`daily_sales_logs`:**
  * `operation_id` (`daily_operations.id` 참조)에 종속된 일일 매출 기록 (카드/현금 등 결제 수단 구분 여부는 M2 착수 시 확정)
* **`daily_inventory_counts`:**
  * `operation_id` (`daily_operations.id` 참조) 및 `inventory_item_id`에 종속된 마감 시점 실사 수량

---

## 2. RLS 및 M3/M4 연계 포인트

* **RLS:** [`context.md` 7절](../../context.md#7-공통-보안--rls--시크릿-관리) 원칙에 따라 `OWNER`·`MANAGER`만 소속 매장(`store_id`)의 재고·매출 데이터에 접근하며 `CREW`는 차단한다.
* **디스코드 연동 확장 (`notify-discord`):** `STORE_CLOSED` 이벤트 페이로드에 `daily_sales_total`과 `low_stock_count` 선택 필드를 추가해 `#오픈-마감` 운영봇 Embed에 자동 반영한다(Non-Blocking 유지).
* **M3 연계:** `daily_inventory_counts` 마감 완료 시 `inventory_items`의 안전재고 기준과 비교해 발주 초안(`DRAFT`)을 생성할 수 있도록 구조를 유지한다.
* **M4 연계:** `daily_sales_logs`는 추후 `v_monthly_sales` 집계 View의 원본 소스로 활용된다.
