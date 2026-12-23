-- ============================================================
-- 201_sms_templates.sql — SMS templates with the same safety check and staff review as email templates
--
--   * sms_templates: message text with {{variables}}. Every save is checked; only 'ready' ones may ever
--     be sent. The app writes them; the admin console approves or rejects 'review' ones.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.sms_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 1600),
  status      text NOT NULL CHECK (status IN ('ready', 'review', 'blocked')),
  issues      text[] NOT NULL DEFAULT '{}',
  review_note text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, name)
);
CREATE INDEX IF NOT EXISTS sms_templates_review_idx ON public.sms_templates (updated_at) WHERE status = 'review';
ALTER TABLE public.sms_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_templates FROM anon, authenticated;
GRANT ALL ON public.sms_templates TO service_role;
GRANT SELECT, UPDATE ON public.sms_templates TO ogadesk_admin_api;
DROP POLICY IF EXISTS admin_api_all ON public.sms_templates;
CREATE POLICY admin_api_all ON public.sms_templates FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);
