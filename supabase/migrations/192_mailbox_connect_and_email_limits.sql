-- ============================================================
-- 192_mailbox_connect_and_email_limits.sql — mailboxes connect on their own; email domains and mailboxes are plan limits
--
--   * email_mailboxes.verified_at / updated_at: so the "connected" email goes once and checks take turns.
--     Mailboxes that already work are marked, so they do not get an email.
--   * plans.limits.email_domains / email_mailboxes: Free 1 / 1, Starter 2 / 3, Pro 5 / 10.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
ALTER TABLE public.email_mailboxes ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE public.email_mailboxes ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
UPDATE public.email_mailboxes SET verified_at = coalesce(verified_at, now()) WHERE mx_status IN ('verified', 'not_required');
CREATE INDEX IF NOT EXISTS email_mailboxes_waiting_idx ON public.email_mailboxes (updated_at) WHERE verified_at IS NULL;

-- Only where the key is not set yet, so a value an admin already chose is kept.
UPDATE public.plans SET limits = jsonb_build_object('email_domains', 1, 'email_mailboxes', 1) || limits WHERE id = 'free';
UPDATE public.plans SET limits = jsonb_build_object('email_domains', 2, 'email_mailboxes', 3) || limits WHERE id = 'starter';
UPDATE public.plans SET limits = jsonb_build_object('email_domains', 5, 'email_mailboxes', 10) || limits WHERE id = 'pro';
