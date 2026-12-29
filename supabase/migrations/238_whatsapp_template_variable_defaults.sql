-- 238: what each {{1}}, {{2}} of a WhatsApp template stands for (first name, a custom field, a typed value…).
-- Chosen when the template is written, used to prefill the broadcast's Personalize step, which becomes a review.
-- Local only: Meta never sees it. Additive and defaulted, so the old code keeps working while this is applied.

ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS variable_defaults jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE message_templates
  DROP CONSTRAINT IF EXISTS message_templates_variable_defaults_object;
ALTER TABLE message_templates
  ADD CONSTRAINT message_templates_variable_defaults_object CHECK (jsonb_typeof(variable_defaults) = 'object');
