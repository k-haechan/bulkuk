# 트러블슈팅 아카이브 (`docs/archive/troubleshooting/`)

벌컥(Bulkuk) 개발·실기기 QA·배포 과정에서 발생한 주요 장애와 성능 병목의 **근본 원인 분석(RCA)**, **대안 비교 및 해결 근거**, **정량 실측치(Before/After)**를 기록하는 아카이브입니다.

> **기록 원칙:** 실제 시크릿 값, Supabase Project Ref, Cloudflare Account ID, Webhook URL 원문, 개인 주소 좌표 등 민감 정보는 절대 기록하지 않습니다.

## 아카이브 목록

| 날짜 | 문서 | 대상 영역 | 핵심 이슈 요약 | 관련 PR |
| :--- | :--- | :--- | :--- | :--- |
| 2026-12-07 | [M1 `dev` 실기기 QA & 모바일 전환 성능 최적화 RCA](2026-12-07-m1-dev-qa-and-nav-perf-rca.md) | 성능 · iOS PWA · Cloudflare · Kakao OAuth | ① 모바일 탭 전환 지연(`1.0~2.0s`) → `~60ms` 체감 반응 / `-40~53%` RSC 단축, ② iPhone 14 Pro PWA 상단 safe-area 터치·스크롤 막힘, ③ Cloudflare Build variables 누락, ④ Kakao `KOE205` | PR #27, #28, #29 |
