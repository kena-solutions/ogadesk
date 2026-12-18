-- ============================================================
-- 173_partner_commission_forever.sql — partner commission can last forever
--   partner_settings.recurring_months: NULL = forever, 0 = first payment only,
--   N = payments within N months of the referral. Idempotent.
-- ============================================================
ALTER TABLE public.partner_settings ALTER COLUMN recurring_months DROP NOT NULL;
