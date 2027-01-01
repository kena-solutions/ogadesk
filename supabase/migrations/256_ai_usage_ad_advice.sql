-- "Ask AI" about ad campaigns (the Ads tab) logs its calls as 'ad_advice'.
-- Additive: old code never writes the new value, so this is safe while it is still serving.
ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'embed', 'assistant', 'auto_tag', 'template_check', 'email_template', 'routing', 'faq_extract', 'ad_advice'));
