# ADR-0006: 클라이언트 리사이즈·Storage 직통 업로드 및 고유 파일 UUID 경로 규칙

- **상태:** Accepted
- **결정일:** 2026-12-01
- **관련 문서:** [`docs/milestones/m1/trd.md` 1.3절](../milestones/m1/trd.md#13-supabase-storage-비공개-버킷-inquiry-screenshots-recipe-images-manual-images) · [`docs/milestones/m1/prd.md` 3절](../milestones/m1/prd.md#3-m1-예외-처리-및-엣지-케이스)

---

## 배경 (Context)

M1에서 개발자 문의 스크린샷(`inquiry-screenshots`), 레시피 대표 사진(`recipe-images`), 오픈·마감 매뉴얼 참고 사진(`manual-images`) 3종의 비공개 이미지 업로드가 필요합니다. 스마트폰 원본 사진(4~12MB)을 Next.js Server Action으로 직접 전송하면 **Server Action 기본 `1MB` 바디 제한** 및 Cloudflare Workers 메모리 제한에 걸리며, Supabase 무료 티어 스토리지(1GB)도 빠르게 소진됩니다.

또한 업로드 파일 경로를 `{store_id}/{recipe_id}.{ext}`처럼 DB 레코드 ID에 고정하면, **① 신규 등록 시점에는 아직 DB ID가 없고 ② 이미지 교체 시 동일 확장자 파일에 덮어쓰기가 발생해 저장 실패·이탈 시 기존 정상 이미지가 파괴되는 문제**가 생깁니다.

## 결정 (Decision)

1. **클라이언트 리사이즈 + Supabase Storage 직통 업로드:**
   - 프론트엔드에서 이미지를 최대 폭 `1280px`로 리사이즈·압축(허용 MIME: `image/jpeg`, `image/png`, `image/webp`, 최대 5MB)한 뒤 **클라이언트에서 Supabase Storage 비공개 버킷으로 직접 업로드**합니다.
   - Next.js Server Action에는 파일 바이너리가 아닌 업로드된 경로 문자열(`image_path` / `screenshot_path`)만 전달하고, 서버에서 소속 `store_id`(및 `inquiry-screenshots`의 경우 `reporter_id`) 접두사 소유권을 검증합니다.
2. **고유 파일 UUID 경로 규칙:**
   - 매 업로드마다 새 고유 UUID(`file_uuid = crypto.randomUUID()`)를 부여합니다.
     - `inquiry-screenshots`: `{store_id}/{reporter_id}/{file_uuid}.{ext}`
     - `recipe-images` / `manual-images`: `{store_id}/{file_uuid}.{ext}`
3. **DB 커밋 후 고아 파일 Best-Effort 정리:**
   - 레시피·매뉴얼 수정(이미지 교체·제거) 또는 삭제 시 DB 커밋 성공 후 **`old_image_path !== new_image_path`**인 경우에만 이전 파일을 서버에서 Best-Effort 삭제합니다.
4. **단기 Signed URL 열람:** 3종 버킷 모두 비공개(Private)로 유지하며, 디스코드 Embed에는 만료되는 Signed URL 대신 앱 내 상세 링크(`/support/<id>`)만 포함합니다.

## 검토한 대안 (Considered Alternatives)

- **Next.js Server Action / Route Handler 경유 프록시 업로드:** Server Action `1MB` 바디 제한 회피를 위해 설정을 늘려도 Cloudflare Workers CPU/메모리 부담과 왕복 지연이 커져 기각.
- **`{store_id}/{entity_id}.{ext}` 고정 경로 (`upsert: true`):** 신규 등록 시 ID 선할당이 필요하고, 수정 중 이미지 교체 후 취소/실패 시 기존 정상 이미지가 덮어써져 파괴되며 브라우저 캐시 무효화에도 불리해 기각.
- **Public 버킷 사용:** 매장 레시피·매뉴얼·문의 스크린샷이 URL 유출 시 퇴사자나 외부인에게 무제한 노출되므로 기각.

## 결과 및 트레이드오프 (Consequences)

- **장점:**
  - Server Action `1MB` 바디 제한 및 Workers 메모리 제약 없이 빠르고 안정적인 모바일 이미지 업로드 가능.
  - 이미지 교체 중 실패·이탈해도 기존 정상 이미지가 100% 보존되며, `old !== new` 정리로 1GB 무료 스토리지 누수 최소화.
- **제약 / 주의사항:**
  - 사용자가 Storage에 이미지만 직통 업로드하고 폼 저장을 누르지 않은 채 페이지를 닫으면 미연결 파일 1건이 남을 수 있으나, 소규모 매장 사용량에서는 무시 가능하며 필요 시 추후 주기 정리로 보완 가능.
  - 업로드 실패·용량 초과 시에도 텍스트만이라도 정상 저장되도록 이미지 필드는 모두 선택(`NULLABLE`)으로 유지해야 함.
