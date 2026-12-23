-- ============================================================
-- 203_template_images.sql — pictures used in email templates
--
-- A public bucket (email clients need an https address anyone can open). Only the app uploads, with the
-- service role, under account-<id>/; there is no client write policy. Images only, 5 MB each.
-- Idempotent; safe under the previous code.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('template-images', 'template-images', TRUE, 5242880, ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;
