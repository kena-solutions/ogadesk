-- ============================================================
-- 180_account_channels.sql — channels a workspace opts into, and the email allowance per plan
--
--   * accounts.channels: whatsapp | web_chat | email, picked at onboarding and editable later.
--     Empty = not picked yet, which the app reads as whatsapp + web_chat (never email).
--   * plans.limits.emails_per_month: Free 0, Starter 100, Pro 1000.
--   * plans.features.channel_*: which channels a plan includes.
--     Plan values are only added where the plan has none, so admin console edits are kept.
--     Editable per plan in the admin console.
-- Additive and idempotent: the previous app version ignores all of it.
-- ============================================================
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS channels TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_channels_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_channels_check CHECK (channels <@ ARRAY['whatsapp', 'web_chat', 'email']::TEXT[]);

-- The admin API may set a business's channels for them (it already reads accounts; its RLS policy is from 088).
GRANT UPDATE (channels) ON public.accounts TO ogadesk_admin_api;

UPDATE public.plans SET limits = limits || jsonb_build_object('emails_per_month', 0)    WHERE id = 'free'    AND NOT (limits ? 'emails_per_month');
UPDATE public.plans SET limits = limits || jsonb_build_object('emails_per_month', 100)  WHERE id = 'starter' AND NOT (limits ? 'emails_per_month');
UPDATE public.plans SET limits = limits || jsonb_build_object('emails_per_month', 1000) WHERE id = 'pro'     AND NOT (limits ? 'emails_per_month');

UPDATE public.plans SET features = features || jsonb_build_object('channel_whatsapp', true) WHERE NOT (features ? 'channel_whatsapp');
UPDATE public.plans SET features = features || jsonb_build_object('channel_web_chat', true) WHERE NOT (features ? 'channel_web_chat');
UPDATE public.plans SET features = features || jsonb_build_object('channel_email', id IN ('starter', 'pro')) WHERE NOT (features ? 'channel_email');
