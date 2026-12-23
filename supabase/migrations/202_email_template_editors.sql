-- ============================================================
-- 202_email_template_editors.sql — email templates with a designed body
--
--   editor        which editor reopens it: 'simple' | 'html' | 'blocks'
--   html          the sanitised html a campaign sends ('' for older plain-text templates)
--   blocks        the drag-and-drop editor's blocks (null for the other editors)
--   preview_text  the hidden line mail apps show after the subject
--   mailbox_id    optional default mailbox to send from
--   sender_name   optional default sender name
-- `body` stays as the plain-text part, derived from the html. Older rows stay 'simple' and keep working.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
ALTER TABLE public.email_templates
  ADD COLUMN IF NOT EXISTS editor       text  NOT NULL DEFAULT 'simple' CHECK (editor IN ('simple', 'html', 'blocks')),
  ADD COLUMN IF NOT EXISTS html         text  NOT NULL DEFAULT '' CHECK (length(html) <= 200000),
  ADD COLUMN IF NOT EXISTS blocks       jsonb,
  ADD COLUMN IF NOT EXISTS preview_text text  NOT NULL DEFAULT '' CHECK (length(preview_text) <= 200),
  ADD COLUMN IF NOT EXISTS mailbox_id   uuid  REFERENCES public.email_mailboxes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sender_name  text  CHECK (sender_name IS NULL OR length(sender_name) <= 80),
  ADD COLUMN IF NOT EXISTS created_at   timestamptz NOT NULL DEFAULT now();
