-- In-app notifications when WhatsApp reviews or rejects a message template, or a submission fails.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY['conversation_assigned'::text, 'form_submission'::text, 'trial_ending'::text, 'trial_ended'::text,
                           'plan_archived'::text, 'plan_restored'::text, 'ai_handoff'::text,
                           'template_approved'::text, 'template_rejected'::text, 'template_submit_failed'::text,
                           'template_status'::text]));
