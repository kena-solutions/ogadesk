-- ============================================================
-- 210_sms_opt_in.sql — a workspace opts in to SMS; free credits on first opt-in
--
--   * accounts.sms_enabled_at: when the owner turned SMS on (NULL = not opted in).
--   * accounts.sms_free_granted_at: set once, when the sign-up free credits were given, so turning SMS off
--     and on again never gives them twice.
--   * admin.platform_settings.sms_free_credits_signup: how many free credits the first opt-in gets (default 0).
--   * sms_opt_in(p_account): turns SMS on and gives the free credits once. Returns how many were given.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS sms_enabled_at timestamptz,
  ADD COLUMN IF NOT EXISTS sms_free_granted_at timestamptz;

ALTER TABLE admin.platform_settings ADD COLUMN IF NOT EXISTS sms_free_credits_signup integer NOT NULL DEFAULT 0
  CHECK (sms_free_credits_signup >= 0 AND sms_free_credits_signup <= 100000);

CREATE OR REPLACE FUNCTION public.sms_opt_in(p_account uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, admin
AS $$
DECLARE
  v_granted timestamptz;
  v_free integer;
BEGIN
  SELECT sms_free_granted_at INTO v_granted FROM public.accounts WHERE id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  UPDATE public.accounts SET sms_enabled_at = coalesce(sms_enabled_at, now()) WHERE id = p_account;
  IF v_granted IS NOT NULL THEN RETURN 0; END IF;
  SELECT sms_free_credits_signup INTO v_free FROM admin.platform_settings WHERE id = 1;
  UPDATE public.accounts SET sms_free_granted_at = now() WHERE id = p_account;
  IF coalesce(v_free, 0) > 0 THEN PERFORM public.grant_sms_credits(p_account, v_free, true); END IF;
  RETURN coalesce(v_free, 0);
END $$;
REVOKE ALL ON FUNCTION public.sms_opt_in(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_opt_in(uuid) TO service_role;

-- What turning SMS on would give this workspace: the free sign-up credits, or 0 once they were given.
CREATE OR REPLACE FUNCTION public.sms_signup_credits(p_account uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  SELECT CASE WHEN a.sms_free_granted_at IS NOT NULL THEN 0 ELSE coalesce((SELECT sms_free_credits_signup FROM admin.platform_settings WHERE id = 1), 0) END
    FROM public.accounts a WHERE a.id = p_account
$$;
REVOKE ALL ON FUNCTION public.sms_signup_credits(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_signup_credits(uuid) TO service_role;
