-- Parameters of a transactional email or SMS template: values the caller supplies when it sends the template
-- through the API, written {{param.order_id}} in the text. A list of { key, sample }. Additive: old code ignores it.
ALTER TABLE public.email_templates ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.sms_templates   ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.email_templates DROP CONSTRAINT IF EXISTS email_templates_params_check;
ALTER TABLE public.email_templates ADD CONSTRAINT email_templates_params_check CHECK (jsonb_typeof(params) = 'array');
ALTER TABLE public.sms_templates   DROP CONSTRAINT IF EXISTS sms_templates_params_check;
ALTER TABLE public.sms_templates   ADD CONSTRAINT sms_templates_params_check CHECK (jsonb_typeof(params) = 'array');
