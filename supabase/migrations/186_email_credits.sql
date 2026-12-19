-- ============================================================
-- 186_email_credits.sql — buy extra emails
--
--   * admin.platform_settings.email_credit_usd_per_1000: the price, set in the admin console.
--   * email_credits: what a workspace has bought and not used. Credits do not expire.
--   * checkout_sessions.email_credits: a checkout for credits instead of a plan.
--   * payment_settle: adds a credits branch (the rest is 126's function, unchanged).
--   * claim_email_send spends a credit once a daily or monthly cap is reached.
-- Additive and idempotent; safe under the previous code.
-- ============================================================
ALTER TABLE admin.platform_settings ADD COLUMN IF NOT EXISTS email_credit_usd_per_1000 numeric(10,2) NOT NULL DEFAULT 1
  CHECK (email_credit_usd_per_1000 > 0);

CREATE TABLE IF NOT EXISTS public.email_credits (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  balance    integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.email_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_credits FROM anon, authenticated;

ALTER TABLE public.checkout_sessions ADD COLUMN IF NOT EXISTS email_credits integer CHECK (email_credits > 0);
ALTER TABLE public.checkout_sessions ALTER COLUMN plan_id DROP NOT NULL;
ALTER TABLE public.checkout_sessions ALTER COLUMN billing_interval DROP NOT NULL;
ALTER TABLE public.checkout_sessions DROP CONSTRAINT IF EXISTS checkout_sessions_plan_or_credits;
ALTER TABLE public.checkout_sessions ADD CONSTRAINT checkout_sessions_plan_or_credits
  CHECK (email_credits IS NOT NULL OR (plan_id IS NOT NULL AND billing_interval IS NOT NULL));

-- The price of p_credits in the customer's currency; NULL when there is no exchange rate.
CREATE OR REPLACE FUNCTION public.email_credit_quote(p_credits integer, p_currency text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  WITH p AS (SELECT round(p_credits / 1000.0 * email_credit_usd_per_1000, 2) AS price FROM admin.platform_settings WHERE id = 1),
  s AS (SELECT coalesce((SELECT base_currency FROM currency_settings WHERE id = 1), 'NGN') AS base),
  rate AS (
    SELECT CASE WHEN s.base = 'USD' THEN 1 ELSE (SELECT e.rate FROM exchange_rates e WHERE e.base = s.base AND e.quote = 'USD') END AS from_rate,
           CASE WHEN upper(p_currency) = s.base THEN 1 ELSE (SELECT e.rate FROM exchange_rates e WHERE e.base = s.base AND e.quote = upper(p_currency)) END AS to_rate
      FROM s
  )
  SELECT CASE
    WHEN upper(p_currency) = 'USD' THEN jsonb_build_object('amount', p.price, 'currency', 'USD', 'baseAmount', p.price, 'baseCurrency', 'USD')
    WHEN rate.from_rate IS NULL OR rate.to_rate IS NULL THEN NULL
    ELSE jsonb_build_object('amount', round(public.payment_friendly_round(p.price / rate.from_rate * rate.to_rate), 2),
                            'currency', upper(p_currency), 'baseAmount', p.price, 'baseCurrency', 'USD')
  END
  FROM p, rate
$$;
REVOKE ALL ON FUNCTION public.email_credit_quote(integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_credit_quote(integer, text) TO service_role;

CREATE OR REPLACE FUNCTION public.payment_settle(p_session uuid, p_provider_reference text, p_amount numeric, p_currency text, p_customer_id text DEFAULT NULL::text, p_subscription_id text DEFAULT NULL::text, p_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'admin'
AS $function$
DECLARE
  cs checkout_sessions%ROWTYPE;
  v_start timestamptz;
  v_end timestamptz;
  v_provider text;
  v_paid numeric;
  v_net numeric;
  v_pricing jsonb;
  v_coupon coupons%ROWTYPE;
BEGIN
  SELECT * INTO cs FROM checkout_sessions WHERE id = p_session FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  v_provider := coalesce(cs.provider, 'manual_transfer');
  IF EXISTS (SELECT 1 FROM subscription_payments WHERE provider = v_provider AND provider_reference = p_provider_reference) THEN
    RETURN jsonb_build_object('status', 'duplicate', 'accountId', cs.account_id, 'planId', cs.plan_id);
  END IF;
  -- Email credits (186): record the payment and add the credits; the subscription is not touched.
  IF cs.email_credits IS NOT NULL THEN
    IF cs.status = 'succeeded' THEN
      RETURN jsonb_build_object('status', 'duplicate', 'accountId', cs.account_id);
    END IF;
    v_paid := coalesce(p_amount, cs.amount);
    v_net := v_paid - CASE WHEN cs.fee_payer = 'customer' THEN coalesce(cs.fee_amount, 0) ELSE 0 END;
    INSERT INTO subscription_payments (account_id, amount, currency, status, provider, provider_reference, description,
                                       payment_instance_id, checkout_session_id, list_amount, fee_amount, fee_payer, net_amount, amount_expected)
    VALUES (cs.account_id, v_paid, coalesce(upper(p_currency), cs.currency), 'succeeded', v_provider, p_provider_reference,
            'Email credits: ' || cs.email_credits, cs.instance_id, cs.id, cs.list_amount, coalesce(cs.fee_amount, 0), cs.fee_payer, v_net,
            CASE WHEN cs.amount IS NOT NULL AND p_amount IS NOT NULL AND abs(p_amount - cs.amount) > 0.01 THEN cs.amount END);
    INSERT INTO email_credits (account_id, balance) VALUES (cs.account_id, cs.email_credits)
    ON CONFLICT (account_id) DO UPDATE SET balance = email_credits.balance + excluded.balance, updated_at = now();
    UPDATE checkout_sessions SET status = 'succeeded', completed_at = now() WHERE id = cs.id;
    RETURN jsonb_build_object('status', 'settled', 'accountId', cs.account_id, 'emailCredits', cs.email_credits);
  END IF;
  v_start := greatest(now(), coalesce((SELECT current_period_end FROM account_subscriptions WHERE account_id = cs.account_id AND plan_id = cs.plan_id AND status IN ('active', 'trialing') AND current_period_end > now()), now()));
  v_end := public.payment_period_end(cs.account_id, cs.plan_id, cs.billing_interval);
  v_paid := coalesce(p_amount, cs.amount);
  -- Revenue is what the business receives: the fee is not revenue when the customer paid it.
  v_net := v_paid - CASE WHEN cs.fee_payer = 'customer' THEN coalesce(cs.fee_amount, 0) ELSE 0 END;
  INSERT INTO subscription_payments (account_id, plan_id, amount, currency, status, billing_interval, provider, provider_reference,
                                     description, period_start, period_end, payment_instance_id, checkout_session_id,
                                     list_amount, discount_amount, fee_amount, fee_payer, coupon_id, net_amount, amount_expected)
  VALUES (cs.account_id, cs.plan_id, v_paid, coalesce(upper(p_currency), cs.currency), 'succeeded', cs.billing_interval,
          v_provider, p_provider_reference, 'Checkout ' || cs.reference, v_start, v_end, cs.instance_id, cs.id,
          cs.list_amount, coalesce(cs.discount_amount, 0), coalesce(cs.fee_amount, 0), cs.fee_payer, cs.coupon_id, v_net,
          CASE WHEN cs.amount IS NOT NULL AND p_amount IS NOT NULL AND abs(p_amount - cs.amount) > 0.01 THEN cs.amount END);
  IF cs.coupon_id IS NOT NULL THEN
    SELECT * INTO v_coupon FROM coupons WHERE id = cs.coupon_id;
    INSERT INTO coupon_redemptions (coupon_id, account_id, checkout_session_id, payment_id, discount_amount, currency)
    SELECT cs.coupon_id, cs.account_id, cs.id, sp.id, coalesce(cs.discount_amount, 0), cs.currency
      FROM subscription_payments sp WHERE sp.provider = v_provider AND sp.provider_reference = p_provider_reference
    ON CONFLICT (coupon_id, checkout_session_id) DO NOTHING;
  END IF;
  -- What a later automatic renewal should record (payment_renew): the same list price and fee, and the
  -- discount only for coupons that last ("forever").
  v_pricing := jsonb_build_object('pricing', jsonb_build_object(
    'list_amount', cs.list_amount, 'fee_amount', coalesce(cs.fee_amount, 0), 'fee_payer', cs.fee_payer,
    'coupon_id', CASE WHEN v_coupon.duration = 'forever' THEN cs.coupon_id END,
    'discount_amount', CASE WHEN v_coupon.duration = 'forever' THEN coalesce(cs.discount_amount, 0) ELSE 0 END));
  INSERT INTO account_subscriptions (account_id, plan_id, status, billing_interval, current_period_end, provider,
                                     provider_customer_id, provider_subscription_id, payment_instance_id, auto_renew, renewal_reminded_at, provider_meta)
  VALUES (cs.account_id, cs.plan_id, 'active', cs.billing_interval, v_end, v_provider, p_customer_id, p_subscription_id, cs.instance_id,
          cs.method = 'subscription', NULL, coalesce(p_meta, '{}'::jsonb) || v_pricing)
  ON CONFLICT (account_id) DO UPDATE SET
    plan_id = excluded.plan_id, status = 'active', billing_interval = excluded.billing_interval, current_period_end = excluded.current_period_end,
    provider = excluded.provider, payment_instance_id = excluded.payment_instance_id, auto_renew = excluded.auto_renew, renewal_reminded_at = NULL,
    provider_customer_id = coalesce(excluded.provider_customer_id, account_subscriptions.provider_customer_id),
    provider_subscription_id = coalesce(excluded.provider_subscription_id, account_subscriptions.provider_subscription_id),
    provider_meta = account_subscriptions.provider_meta || excluded.provider_meta;
  UPDATE checkout_sessions SET status = 'succeeded', completed_at = now() WHERE id = cs.id;
  RETURN jsonb_build_object('status', 'settled', 'accountId', cs.account_id, 'planId', cs.plan_id, 'periodEnd', v_end);
END $function$;

-- 'ok' = within the plan, 'credit' = paid with a bought credit, 'day' / 'month' = cap reached.
-- Credit sends are not counted against the plan.
CREATE OR REPLACE FUNCTION public.claim_email_send(p_account uuid, p_daily integer, p_monthly integer)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'utc')::date;
  v_today integer;
  v_month integer;
  v_over text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_send:' || p_account::text));
  SELECT coalesce(sum(sent) FILTER (WHERE day = v_day), 0), coalesce(sum(sent), 0)
    INTO v_today, v_month
    FROM public.email_usage WHERE account_id = p_account AND day >= date_trunc('month', v_day)::date;
  v_over := CASE WHEN p_daily IS NOT NULL AND v_today >= p_daily THEN 'day'
                 WHEN p_monthly IS NOT NULL AND v_month >= p_monthly THEN 'month' END;
  IF v_over IS NOT NULL THEN
    UPDATE public.email_credits SET balance = balance - 1, updated_at = now() WHERE account_id = p_account AND balance > 0;
    RETURN CASE WHEN FOUND THEN 'credit' ELSE v_over END;
  END IF;
  INSERT INTO public.email_usage (account_id, day, sent) VALUES (p_account, v_day, 1)
  ON CONFLICT (account_id, day) DO UPDATE SET sent = public.email_usage.sent + 1;
  RETURN 'ok';
END $$;

-- Give back what claim_email_send took when the email was not sent.
CREATE OR REPLACE FUNCTION public.release_email_send(p_account uuid, p_claim text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE public.email_credits SET balance = balance + 1, updated_at = now() WHERE p_claim = 'credit' AND account_id = p_account;
  UPDATE public.email_usage SET sent = sent - 1 WHERE p_claim = 'ok' AND account_id = p_account AND day = (now() AT TIME ZONE 'utc')::date AND sent > 0;
$$;
REVOKE ALL ON FUNCTION public.release_email_send(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_email_send(uuid, text) TO service_role;
