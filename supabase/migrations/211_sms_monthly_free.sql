-- ============================================================
-- 211_sms_monthly_free.sql — a plan can include free SMS credits each month
--
--   * plans.limits.sms_free_per_month: free credits a workspace on that plan gets every calendar month
--     (missing, 0 or unlimited = none). Edited in the admin console with the other plan limits.
--   * accounts.sms_monthly_granted_for: the first day of the month already given, so a month is given once.
--   * sms_monthly_topup(p_account): gives this month's free credits if SMS is on and the month was not given
--     yet. Called when the balance is read and when a campaign starts. Returns how many were given.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS sms_monthly_granted_for date;

CREATE OR REPLACE FUNCTION public.sms_monthly_topup(p_account uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_month date := date_trunc('month', now())::date;
  v_given date;
  v_on timestamptz;
  v_n integer;
BEGIN
  SELECT sms_monthly_granted_for, sms_enabled_at INTO v_given, v_on FROM public.accounts WHERE id = p_account FOR UPDATE;
  IF NOT FOUND OR v_on IS NULL OR v_given = v_month THEN RETURN 0; END IF;
  v_n := coalesce(public.account_limit(p_account, 'sms_free_per_month'), 0);
  UPDATE public.accounts SET sms_monthly_granted_for = v_month WHERE id = p_account;
  IF v_n > 0 THEN PERFORM public.grant_sms_credits(p_account, least(v_n, 1000000), true); END IF;
  RETURN greatest(least(v_n, 1000000), 0);
END $$;
REVOKE ALL ON FUNCTION public.sms_monthly_topup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_monthly_topup(uuid) TO service_role;
