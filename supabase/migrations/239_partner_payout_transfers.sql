-- ============================================================
-- 239_partner_payout_transfers.sql
-- Partner payouts through a payment provider: which instance sends (chosen in the admin, else
-- automatic), an off-by-default sending switch, the 'sending' state on the payout ledger, and the one
-- function that records what the provider says happened. Safe with the code already running: nothing
-- becomes 'sending' until the new admin API sends something. Idempotent.
-- ============================================================
ALTER TABLE public.partner_settings
  ADD COLUMN IF NOT EXISTS payout_instance_id uuid, -- no foreign key: a deleted instance means automatic
  ADD COLUMN IF NOT EXISTS transfers_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE admin.partner_payouts
  ADD COLUMN IF NOT EXISTS instance_id    uuid,
  ADD COLUMN IF NOT EXISTS transfer_ref   text,
  ADD COLUMN IF NOT EXISTS transfer_code  text,
  ADD COLUMN IF NOT EXISTS attempt        integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS sent_at        timestamptz,
  ADD COLUMN IF NOT EXISTS sent_by        uuid REFERENCES admin.admin_users(id) ON DELETE SET NULL;
ALTER TABLE admin.partner_payouts DROP CONSTRAINT IF EXISTS partner_payouts_status_check;
ALTER TABLE admin.partner_payouts ADD CONSTRAINT partner_payouts_status_check CHECK (status IN ('pending', 'sending', 'paid', 'void'));
CREATE UNIQUE INDEX IF NOT EXISTS partner_payouts_transfer_ref_idx ON admin.partner_payouts (transfer_ref) WHERE transfer_ref IS NOT NULL;

-- The instances that may serve payouts, in order: the chosen one, else every enabled LIVE one (a test
-- account must be chosen on purpose, so it never stands in for real money). The app decides which of
-- them can reach the partner's country.
CREATE OR REPLACE FUNCTION public.payout_instances()
RETURNS TABLE (id uuid, kind text, config jsonb, secrets text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  SELECT i.id, i.kind, i.config, i.secrets
    FROM admin.payment_instances i
    LEFT JOIN LATERAL (SELECT c.id FROM public.partner_settings s JOIN admin.payment_instances c ON c.id = s.payout_instance_id WHERE s.id = 1) chosen ON true
   WHERE i.enabled AND CASE WHEN chosen.id IS NOT NULL THEN i.id = chosen.id ELSE i.mode = 'live' END
   ORDER BY i.priority, i.created_at
$$;
REVOKE ALL ON FUNCTION public.payout_instances() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payout_instances() TO service_role;

-- What the provider said about one transfer (from its webhook, or the admin asking). p_status is
-- success | failed | reversed. Returns paid | returned | ignored | not_found | mismatch | conflict.
CREATE OR REPLACE FUNCTION public.partner_payout_transfer_result(
  p_instance uuid, p_reference text, p_status text, p_amount numeric DEFAULT NULL, p_currency text DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, admin
AS $$
DECLARE po admin.partner_payouts%ROWTYPE;
BEGIN
  SELECT * INTO po FROM admin.partner_payouts WHERE transfer_ref = p_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  -- A test account's signature must not settle a live payout.
  IF (SELECT mode FROM admin.payment_instances WHERE id = p_instance)
     IS DISTINCT FROM (SELECT mode FROM admin.payment_instances WHERE id = po.instance_id) THEN
    RETURN 'ignored';
  END IF;

  IF p_status = 'success' THEN
    IF po.status = 'paid' THEN RETURN 'ignored'; END IF;
    IF (p_amount IS NOT NULL AND round(p_amount, 2) <> po.amount) OR (p_currency IS NOT NULL AND upper(p_currency) <> po.currency) THEN
      UPDATE admin.partner_payouts SET failure_reason = 'The provider reports a different amount or currency. Check it by hand.' WHERE id = po.id;
      RETURN 'mismatch';
    END IF;
    IF po.status = 'void' THEN
      UPDATE admin.partner_payouts SET failure_reason = 'The provider paid this after it was voided. Check it by hand.' WHERE id = po.id;
      RETURN 'conflict';
    END IF;
    UPDATE admin.partner_payouts
       SET status = 'paid', reference = po.transfer_ref, paid_at = now(), paid_by = po.sent_by, failure_reason = NULL
     WHERE id = po.id;
    RETURN 'paid';
  ELSIF p_status IN ('failed', 'reversed') THEN
    IF po.status = 'sending' OR (po.status = 'paid' AND po.reference = po.transfer_ref) THEN
      -- Back to pending (still set aside for this partner): send it again, pay it by hand, or void it.
      UPDATE admin.partner_payouts
         SET status = 'pending', attempt = attempt + 1, reference = NULL, paid_at = NULL, paid_by = NULL, transfer_code = NULL,
             failure_reason = left(coalesce(nullif(p_reason, ''), 'The transfer ' || p_status), 300)
       WHERE id = po.id;
      RETURN 'returned';
    END IF;
  END IF;
  RETURN 'ignored';
END $$;
REVOKE ALL ON FUNCTION public.partner_payout_transfer_result(uuid, text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.partner_payout_transfer_result(uuid, text, text, numeric, text, text) TO service_role, ogadesk_admin_api;

-- 096 lets the admin API read `partners` column by column; 221 added these three without granting them,
-- so the payout balances could not be read.
GRANT SELECT (commission_percent, duration_mode, duration_months) ON public.partners TO ogadesk_admin_api;
