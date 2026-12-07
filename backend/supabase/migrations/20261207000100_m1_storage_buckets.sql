-- ============================================================================
-- Bulkuk (벌컥) M1 Private Storage Buckets Provisioning (Idempotent)
-- Ensures all 3 private M1 buckets exist in dev & prod with 5MB / image MIME limits:
--   - inquiry-screenshots
--   - recipe-images
--   - manual-images
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'inquiry-screenshots',
    'inquiry-screenshots',
    false,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
  ),
  (
    'recipe-images',
    'recipe-images',
    false,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
  ),
  (
    'manual-images',
    'manual-images',
    false,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
  )
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
