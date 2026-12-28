-- Email and SMS templates are either transactional or marketing (WhatsApp keeps Meta's own categories).
-- A label for now: it does not change how a template sends. Existing templates start as marketing.
-- Additive: old code ignores the column.
ALTER TABLE public.email_templates ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'marketing';
ALTER TABLE public.sms_templates   ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'marketing';
ALTER TABLE public.email_templates DROP CONSTRAINT IF EXISTS email_templates_category_check;
ALTER TABLE public.email_templates ADD CONSTRAINT email_templates_category_check CHECK (category IN ('transactional', 'marketing'));
ALTER TABLE public.sms_templates   DROP CONSTRAINT IF EXISTS sms_templates_category_check;
ALTER TABLE public.sms_templates   ADD CONSTRAINT sms_templates_category_check CHECK (category IN ('transactional', 'marketing'));
