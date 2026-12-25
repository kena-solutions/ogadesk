-- ============================================================
-- 209_sms_claim_for_recipient.sql — spend SMS credits once per person, even if the send is retried
--
--   * claim_sms_credits_for: spends p_n credits for one campaign recipient and records what was taken on that
--     recipient in the same step. A second call for the same recipient returns what was already taken and spends
--     nothing, so a crash between "credits taken" and "marked sent" can never charge twice.
-- Additive and idempotent; claim_sms_credits (206) stays for older code.
-- ============================================================
CREATE OR REPLACE FUNCTION public.claim_sms_credits_for(p_account uuid, p_n integer, p_recipient uuid, p_parts integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rfree integer;
  v_rpaid integer;
  v_free integer;
  v_balance integer;
  v_from_free integer;
BEGIN
  SELECT credits_free, credits_paid INTO v_rfree, v_rpaid
    FROM public.campaign_recipients WHERE id = p_recipient AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF coalesce(v_rfree, 0) + coalesce(v_rpaid, 0) > 0 THEN
    RETURN jsonb_build_object('free', v_rfree, 'paid', v_rpaid);
  END IF;
  IF p_n IS NULL OR p_n <= 0 THEN RETURN jsonb_build_object('free', 0, 'paid', 0); END IF;
  SELECT free, balance INTO v_free, v_balance FROM public.sms_credits WHERE account_id = p_account FOR UPDATE;
  IF NOT FOUND OR v_balance < p_n THEN RETURN NULL; END IF;
  v_from_free := least(v_free, p_n);
  UPDATE public.sms_credits SET balance = balance - p_n, free = free - v_from_free, updated_at = now() WHERE account_id = p_account;
  UPDATE public.campaign_recipients SET credits_free = v_from_free, credits_paid = p_n - v_from_free, parts = p_parts WHERE id = p_recipient;
  RETURN jsonb_build_object('free', v_from_free, 'paid', p_n - v_from_free);
END $$;
REVOKE ALL ON FUNCTION public.claim_sms_credits_for(uuid, integer, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sms_credits_for(uuid, integer, uuid, integer) TO service_role;
