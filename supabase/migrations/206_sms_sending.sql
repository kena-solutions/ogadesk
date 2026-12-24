-- ============================================================
-- 206_sms_sending.sql — send SMS campaigns (Africa's Talking) paid with credits
--
--   * sms_credits: what a workspace has. "free" is spent first; credits do not expire.
--   * sms_sender_ids: the sender IDs the platform admin offers (alphanumeric = one-way, shortcode = two-way).
--   * sms_country_rates: where SMS may be sent, by dialling code, and what a part costs (credits and our cost).
--     Seeded with Kenya only; the admin adds countries as they are approved.
--   * campaigns.sender_id / sms_template_id; campaign_recipients.parts / credits / cost.
--   * outbound_messages.channel accepts 'sms' (campaign chunks).
--   * claim_sms_credits / release_sms_credits / grant_sms_credits: atomic spend, give back, gift.
-- Additive and idempotent; safe under the previous code (which ignores the new columns).
-- ============================================================
CREATE TABLE IF NOT EXISTS public.sms_credits (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  balance    integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  free       integer NOT NULL DEFAULT 0 CHECK (free >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sms_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_credits FROM anon, authenticated;
GRANT ALL ON public.sms_credits TO service_role;

CREATE TABLE IF NOT EXISTS public.sms_sender_ids (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  value      text NOT NULL CHECK (length(value) BETWEEN 1 AND 15),
  kind       text NOT NULL CHECK (kind IN ('alphanumeric', 'shortcode')),
  countries  text[] NOT NULL DEFAULT '{}',          -- ISO codes; empty = every allowed country
  is_default boolean NOT NULL DEFAULT false,
  enabled    boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sms_sender_ids_value_idx ON public.sms_sender_ids (lower(value));

CREATE TABLE IF NOT EXISTS public.sms_country_rates (
  country          text PRIMARY KEY CHECK (country ~ '^[A-Z]{2}$'),
  dial_code        text NOT NULL CHECK (dial_code ~ '^[0-9]{1,4}$'),
  credits_per_part integer NOT NULL DEFAULT 1 CHECK (credits_per_part > 0),
  cost_usd_per_part numeric(10,5) CHECK (cost_usd_per_part IS NULL OR cost_usd_per_part >= 0),
  allowed          boolean NOT NULL DEFAULT false
);
INSERT INTO public.sms_country_rates (country, dial_code, allowed) VALUES ('KE', '254', true) ON CONFLICT (country) DO NOTHING;

ALTER TABLE public.sms_sender_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_country_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_sender_ids, public.sms_country_rates FROM anon, authenticated;
GRANT ALL ON public.sms_sender_ids, public.sms_country_rates TO service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ogadesk_admin_api') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.sms_sender_ids, public.sms_country_rates TO ogadesk_admin_api;
    GRANT SELECT, INSERT, UPDATE ON public.sms_credits TO ogadesk_admin_api;
    DROP POLICY IF EXISTS admin_api_all ON public.sms_sender_ids;
    CREATE POLICY admin_api_all ON public.sms_sender_ids FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS admin_api_all ON public.sms_country_rates;
    CREATE POLICY admin_api_all ON public.sms_country_rates FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS admin_api_all ON public.sms_credits;
    CREATE POLICY admin_api_all ON public.sms_credits FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);
  END IF;
END $$;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS sender_id       uuid REFERENCES public.sms_sender_ids(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sms_template_id uuid REFERENCES public.sms_templates(id) ON DELETE SET NULL;

ALTER TABLE public.campaign_recipients
  ADD COLUMN IF NOT EXISTS parts         integer,        -- SMS parts of this person's message
  ADD COLUMN IF NOT EXISTS credits_free  integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credits_paid  integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cost_amount   numeric(12,4), -- what the provider charged us, in cost_currency
  ADD COLUMN IF NOT EXISTS cost_currency text;

DO $$
DECLARE c record;
BEGIN
  -- Whatever the old channel check is called, replace it with one that also allows 'sms'.
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.outbound_messages'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%channel%' LOOP
    EXECUTE format('ALTER TABLE public.outbound_messages DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE public.outbound_messages ADD CONSTRAINT outbound_messages_channel_check CHECK (channel IN ('email', 'whatsapp', 'sms'));
END $$;

-- Spends p_n credits (free first). All or nothing: answers {free, paid} or NULL when the balance is short.
CREATE OR REPLACE FUNCTION public.claim_sms_credits(p_account uuid, p_n integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_free integer;
  v_balance integer;
  v_from_free integer;
BEGIN
  IF p_n IS NULL OR p_n <= 0 THEN RETURN jsonb_build_object('free', 0, 'paid', 0); END IF;
  SELECT free, balance INTO v_free, v_balance FROM public.sms_credits WHERE account_id = p_account FOR UPDATE;
  IF NOT FOUND OR v_balance < p_n THEN RETURN NULL; END IF;
  v_from_free := least(v_free, p_n);
  UPDATE public.sms_credits SET balance = balance - p_n, free = free - v_from_free, updated_at = now() WHERE account_id = p_account;
  RETURN jsonb_build_object('free', v_from_free, 'paid', p_n - v_from_free);
END $$;
REVOKE ALL ON FUNCTION public.claim_sms_credits(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sms_credits(uuid, integer) TO service_role;

-- Gives back what claim_sms_credits took for a message that never left.
CREATE OR REPLACE FUNCTION public.release_sms_credits(p_account uuid, p_free integer, p_paid integer)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO public.sms_credits (account_id, balance, free) VALUES (p_account, coalesce(p_free, 0) + coalesce(p_paid, 0), coalesce(p_free, 0))
  ON CONFLICT (account_id) DO UPDATE SET balance = public.sms_credits.balance + excluded.balance, free = public.sms_credits.free + excluded.free, updated_at = now()
$$;
REVOKE ALL ON FUNCTION public.release_sms_credits(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_sms_credits(uuid, integer, integer) TO service_role;

-- Adds credits to a workspace: a gift (p_free) or a purchase. Returns the new balance.
CREATE OR REPLACE FUNCTION public.grant_sms_credits(p_account uuid, p_n integer, p_free boolean DEFAULT false)
RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO public.sms_credits (account_id, balance, free) VALUES (p_account, greatest(p_n, 0), CASE WHEN p_free THEN greatest(p_n, 0) ELSE 0 END)
  ON CONFLICT (account_id) DO UPDATE SET balance = public.sms_credits.balance + greatest(p_n, 0),
    free = public.sms_credits.free + CASE WHEN p_free THEN greatest(p_n, 0) ELSE 0 END, updated_at = now()
  RETURNING balance
$$;
REVOKE ALL ON FUNCTION public.grant_sms_credits(uuid, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_sms_credits(uuid, integer, boolean) TO service_role;
