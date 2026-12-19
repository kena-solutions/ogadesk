-- ============================================================
-- 184_email_for_every_plan.sql — every plan can pick Email; plans cap how much is sent
--
--   * channel_email on for all plans (the admin's Integrations switch decides who is offered it).
--   * emails_per_day / emails_per_month: Free 50 / 500, Starter 500 / 5,000, Pro 2,000 / 20,000.
--     Editable afterwards in the admin plans page. Nothing sends yet.
-- ============================================================
UPDATE public.plans SET features = features || jsonb_build_object('channel_email', true);

UPDATE public.plans SET limits = limits || jsonb_build_object('emails_per_day', 50,   'emails_per_month', 500)   WHERE id = 'free';
UPDATE public.plans SET limits = limits || jsonb_build_object('emails_per_day', 500,  'emails_per_month', 5000)  WHERE id = 'starter';
UPDATE public.plans SET limits = limits || jsonb_build_object('emails_per_day', 2000, 'emails_per_month', 20000) WHERE id = 'pro';
