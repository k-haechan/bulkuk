# M3 TRD — 발주 · 매입 관리 기술 요구사항 (초안)

* **마일스톤:** M3 (Milestone 3)
* **상태:** 초안 (착수 시점 상세 스키마·트리거 확정 예정)
* **연관 문서:** [M3 BRD](brd.md) · [M3 PRD](prd.md) · [`context.md`](../../context.md)

---

## 1. M3 확장 데이터 모델 개요

* **`purchase_orders` / `purchase_order_items`:**
  * 발주 헤더(`store_id`, 상태 `DRAFT` / `CONFIRMED`, 작성자, 확정자, 확정 시각)
  * 품목별 권장 발주 수량, 확정 수량, 매입 단가, 예상/확정 금액
* **`purchase_price_history`:**
  * 품목별 과거 확정 매입 단가 이력 (`inventory_item_id`, `unit_price`, 직전 단가 대비 변동률 계산 및 배지 표출용)

---

## 2. 핵심 로직 및 RLS / M4 연계

* **안전재고 기반 초안 생성:** M2 마감 완료 시 `daily_inventory_counts.counted_qty < inventory_items.safety_stock` 조건을 만족하는 품목으로 `purchase_orders(status = 'DRAFT')` 생성.
* **단가 이력 갱신:** 발주 `CONFIRMED` 시 `purchase_price_history`에 이력을 추가하고 `inventory_items`의 최근 확정 매입 단가를 동기화한다.
* **RLS:** `MANAGER`는 `DRAFT` 조회·작성 가능, `CONFIRMED` 전이는 `OWNER`만 허용.
* **디스코드 발주봇 연동 (`notifyDiscord` & `/api/bot-query` → `ORDERS`):** 알림 발송은 Next.js 내부 `notifyDiscord` 모듈을 통해 `DISCORD_WEBHOOK_ORDERS`(또는 독립 Bot REST + `DISCORD_BOT_ORDER_TOKEN`)로 처리한다. 상주 발주봇의 단가 추이·발주 검토 조회는 정규화 Read Models(`v_bot_purchase_orders`, `v_bot_price_history`)을 `POST /api/bot-query`(`BOT_QUERY_TOKEN_ORDERS` 스코프)로 읽기 전용 제공하며, 버튼 확정 시 Next.js Route Handler(`POST /api/discord/interactions`, Ed25519 서명 검증)로 HTTP Interactions를 처리해 월 0원을 유지한다.
* **M4 연계:** 확정된 발주/매입 데이터는 `v_monthly_purchases` 집계 View의 원본 소스로 활용된다.
