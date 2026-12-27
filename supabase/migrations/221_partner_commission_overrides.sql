-- ============================================================
-- 221_partner_commission_overrides.sql: commission rate and duration per partner and per referred business
--   Resolution: referral (one business) > partner (all their businesses) > partner_settings (everyone).
--   NULL = inherit. duration_mode: 'once' = first payment only, 'months' = payments within duration_months of the
--   referral, 'forever' = every payment. Nullable additions only, so old code keeps working. Idempotent.
-- ============================================================
ALTER TABLE public.partners
  ADD COLUMN IF NOT EXISTS commission_percent numeric(5,2) CHECK (commission_percent >= 0 AND commission_percent <= 100),
  ADD COLUMN IF NOT EXISTS duration_mode text CHECK (duration_mode IN ('once', 'months', 'forever')),
  ADD COLUMN IF NOT EXISTS duration_months integer CHECK (duration_months >= 1 AND duration_months <= 600);

ALTER TABLE public.referrals
  ADD COLUMN IF NOT EXISTS commission_percent numeric(5,2) CHECK (commission_percent >= 0 AND commission_percent <= 100),
  ADD COLUMN IF NOT EXISTS duration_mode text CHECK (duration_mode IN ('once', 'months', 'forever')),
  ADD COLUMN IF NOT EXISTS duration_months integer CHECK (duration_months >= 1 AND duration_months <= 600);

-- 'months' needs a length, the other modes must not carry one.
ALTER TABLE public.partners DROP CONSTRAINT IF EXISTS partners_duration_shape;
ALTER TABLE public.partners ADD CONSTRAINT partners_duration_shape CHECK (COALESCE(duration_mode = 'months', false) = (duration_months IS NOT NULL));
ALTER TABLE public.referrals DROP CONSTRAINT IF EXISTS referrals_duration_shape;
ALTER TABLE public.referrals ADD CONSTRAINT referrals_duration_shape CHECK (COALESCE(duration_mode = 'months', false) = (duration_months IS NOT NULL));
