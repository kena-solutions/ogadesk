-- ============================================================
-- 216_admin_grant_email_credits.sql — the admin console can gift email credits
--
--   * admin.grant_email_credits(p_account, p_n): adds p_n bought-style email credits to a business (they do not
--     expire) and returns the new balance. Returns NULL when the business does not exist.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
CREATE OR REPLACE FUNCTION admin.grant_email_credits(p_account uuid, p_n integer)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, admin
AS $$
DECLARE v_balance integer;
BEGIN
  IF p_n IS NULL OR p_n < 1 OR p_n > 10000000 THEN RAISE EXCEPTION 'invalid credit amount'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = p_account) THEN RETURN NULL; END IF;
  INSERT INTO public.email_credits (account_id, balance) VALUES (p_account, p_n)
  ON CONFLICT (account_id) DO UPDATE SET balance = public.email_credits.balance + p_n, updated_at = now()
  RETURNING balance INTO v_balance;
  RETURN v_balance;
END $$;
REVOKE ALL ON FUNCTION admin.grant_email_credits(uuid, integer) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ogadesk_admin_api') THEN
    GRANT EXECUTE ON FUNCTION admin.grant_email_credits(uuid, integer) TO ogadesk_admin_api;
  END IF;
END $$;
