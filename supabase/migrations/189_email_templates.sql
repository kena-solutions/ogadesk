-- ============================================================
-- 189_email_templates.sql — email templates with a safety check and a staff review queue
--
--   * email_templates: subject and body with {{variables}}. Every save is checked; only 'ready' ones
--     may ever be sent. The app writes them; the admin console approves or rejects 'review' ones.
--   * ai_usage_log.mode += 'template_check' (the AI part of the check).
-- Additive and idempotent; safe under the previous code.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  subject     text NOT NULL,
  body        text NOT NULL,
  status      text NOT NULL CHECK (status IN ('ready', 'review', 'blocked')),
  issues      text[] NOT NULL DEFAULT '{}',   -- what the check found, for the owner and the reviewer
  review_note text,                           -- the reviewer's reason when rejected
  reviewed_by uuid,
  reviewed_at timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, name)
);
CREATE INDEX IF NOT EXISTS email_templates_review_idx ON public.email_templates (updated_at) WHERE status = 'review';
ALTER TABLE public.email_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_templates FROM anon, authenticated;
GRANT ALL ON public.email_templates TO service_role;
GRANT SELECT, UPDATE ON public.email_templates TO ogadesk_admin_api;
DROP POLICY IF EXISTS admin_api_all ON public.email_templates;
CREATE POLICY admin_api_all ON public.email_templates FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);

ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'embed', 'assistant', 'auto_tag', 'template_check'));
