-- The AI email writer (Create with AI, and fine-tune in the drag-and-drop editor) logs its calls as 'email_template'.
-- Additive: old code never writes the new value, so this is safe while it is still serving.
ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'playground', 'embed', 'assistant', 'auto_tag', 'template_check', 'email_template'));
