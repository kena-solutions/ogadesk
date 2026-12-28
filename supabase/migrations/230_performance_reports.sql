-- ============================================================
-- 230_performance_reports.sql — weekly and monthly performance emails
--
--   * admin.report_settings: one row, edited in the admin console. Both reports start off.
--   * report_sends: one row per workspace, report and period, so nobody is emailed twice.
--   * report_settings() / report_accounts() / report_test_done() / performance_report(): service role only.
-- Safe while the old code is serving: it reads none of this.
-- ============================================================
CREATE TABLE IF NOT EXISTS admin.report_settings (
  id               integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  weekly_enabled   boolean NOT NULL DEFAULT false,
  weekly_days      integer[] NOT NULL DEFAULT '{1}' CHECK (weekly_days <@ '{0,1,2,3,4,5,6}'),
  monthly_enabled  boolean NOT NULL DEFAULT false,
  monthly_day      integer NOT NULL DEFAULT 1 CHECK (monthly_day BETWEEN 1 AND 28),
  months           integer[] NOT NULL DEFAULT '{1,2,3,4,5,6,7,8,9,10,11,12}' CHECK (months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'),
  send_hour        integer NOT NULL DEFAULT 8 CHECK (send_hour BETWEEN 0 AND 23),
  weekly_sections  text[] NOT NULL DEFAULT '{contacts,inbox,forms,broadcasts,sales,ai,next}',
  monthly_sections text[] NOT NULL DEFAULT '{contacts,inbox,forms,broadcasts,sales,ai,next}',
  intro            text NOT NULL DEFAULT '' CHECK (length(intro) <= 600),
  -- "Send me a test": set by the admin API, cleared by the app when it has tried.
  test_account_id  uuid, -- no foreign key: this one-row table must not be swept up with a workspace
  test_email       text,
  test_kind        text CHECK (test_kind IN ('weekly', 'monthly')),
  test_requested_at timestamptz,
  test_done_at     timestamptz,
  test_error       text,
  updated_by       uuid,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
INSERT INTO admin.report_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.report_sends (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('weekly', 'monthly')),
  period_end date NOT NULL,
  recipients integer NOT NULL DEFAULT 0,
  error      text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, kind, period_end)
);
CREATE INDEX IF NOT EXISTS report_sends_created_idx ON public.report_sends (created_at DESC);

ALTER TABLE admin.report_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_sends FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.report_sends TO service_role;
GRANT SELECT, UPDATE ON admin.report_settings TO ogadesk_admin_api;
GRANT SELECT ON public.report_sends TO ogadesk_admin_api;
DROP POLICY IF EXISTS admin_api_all ON admin.report_settings;
CREATE POLICY admin_api_all ON admin.report_settings FOR ALL TO ogadesk_admin_api USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS admin_api_read ON public.report_sends;
CREATE POLICY admin_api_read ON public.report_sends FOR SELECT TO ogadesk_admin_api USING (true);

CREATE OR REPLACE FUNCTION public.report_settings()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$ SELECT to_jsonb(s) FROM admin.report_settings s WHERE s.id = 1 $$;

-- Workspaces a report can go to (not suspended), a page at a time.
CREATE OR REPLACE FUNCTION public.report_accounts(p_after uuid, p_limit integer)
RETURNS TABLE (id uuid, timezone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, admin
AS $$
  SELECT a.id, a.timezone FROM public.accounts a
   WHERE (p_after IS NULL OR a.id > p_after)
     AND a.created_at < now() - interval '3 days' -- too new to have a week to report
     AND NOT EXISTS (SELECT 1 FROM admin.account_suspensions s WHERE s.account_id = a.id)
   ORDER BY a.id LIMIT greatest(1, least(coalesce(p_limit, 500), 1000))
$$;

-- Only clears the request it answers: a newer one asked for meanwhile stays.
CREATE OR REPLACE FUNCTION public.report_test_done(p_requested_at timestamptz, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, admin
AS $$
  UPDATE admin.report_settings SET test_requested_at = NULL, test_done_at = now(), test_error = left(p_error, 300)
   WHERE id = 1 AND test_requested_at = p_requested_at
$$;

-- One period's figures. The definitions follow dashboard_overview, form_stats and campaign_stats, so the
-- email says what the screens say.
CREATE OR REPLACE FUNCTION public.report_figures(p_account uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH msgs AS (
    SELECT m.conversation_id, m.sender_type, m.ai_generated, m.status, m.created_at, m.id
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.account_id = p_account AND m.created_at >= p_from - interval '1 day' AND m.created_at < p_to
  ),
  turns AS (
    SELECT extract(epoch FROM r.created_at - s.created_at) / 60.0 AS minutes
      FROM (SELECT conversation_id, created_at, sender_type,
                   lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS prev_customer
              FROM msgs WHERE sender_type = 'customer' OR (sender_type = 'agent' AND status <> 'failed')) s
      CROSS JOIN LATERAL (
        SELECT m2.created_at FROM messages m2
         WHERE m2.conversation_id = s.conversation_id AND m2.created_at > s.created_at AND m2.status <> 'failed' AND m2.sender_type = 'agent'
         ORDER BY m2.created_at LIMIT 1) r
     WHERE s.sender_type = 'customer' AND s.prev_customer IS NOT TRUE AND s.created_at >= p_from
  ),
  period AS (SELECT * FROM msgs WHERE created_at >= p_from),
  sales AS (
    SELECT d.* FROM deals d JOIN pipelines p ON p.id = d.pipeline_id WHERE d.account_id = p_account AND p.kind = 'sales'
  ),
  sent AS (
    SELECT c.channel, r.id, r.status FROM campaign_recipients r JOIN campaigns c ON c.id = r.campaign_id
     WHERE r.account_id = p_account AND r.sent_at >= p_from AND r.sent_at < p_to
  ),
  events AS (
    SELECT s.channel, e.type, count(DISTINCT e.recipient_id) AS n FROM campaign_events e JOIN sent s ON s.id = e.recipient_id
     WHERE NOT e.automatic GROUP BY s.channel, e.type
  ),
  wa AS (
    SELECT coalesce(sum(sent_count), 0) AS sent, coalesce(sum(delivered_count), 0) AS delivered,
           coalesce(sum(read_count), 0) AS read, coalesce(sum(replied_count), 0) AS replied
      FROM broadcasts
     WHERE account_id = p_account AND status IN ('sending', 'sent')
       AND coalesce(scheduled_at, created_at) >= p_from AND coalesce(scheduled_at, created_at) < p_to
  ),
  leads AS (
    SELECT form_id FROM form_submissions
     WHERE account_id = p_account AND NOT is_test AND outcome IN ('accepted', 'held') AND created_at >= p_from AND created_at < p_to
  )
  SELECT jsonb_build_object(
    'contacts', jsonb_build_object(
      'added', (SELECT count(*) FROM contacts WHERE account_id = p_account AND created_at >= p_from AND created_at < p_to),
      'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('name', k, 'count', n) ORDER BY n DESC, k) FROM (
        SELECT lead_source AS k, count(*) AS n FROM contacts
         WHERE account_id = p_account AND created_at >= p_from AND created_at < p_to AND coalesce(lead_source, '') <> ''
         GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 3) s), '[]'::jsonb)),
    'inbox', jsonb_build_object(
      'received', (SELECT count(*) FROM period WHERE sender_type = 'customer'),
      'sent', (SELECT count(*) FROM period WHERE sender_type <> 'customer' AND status <> 'failed'),
      'answered', (SELECT count(DISTINCT conversation_id) FROM period WHERE sender_type <> 'customer' AND status <> 'failed'),
      'replyMinutes', (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::numeric, 1) FROM turns),
      'resolved', (SELECT count(*) FROM conversations WHERE account_id = p_account AND status = 'closed' AND closed_at >= p_from AND closed_at < p_to),
      'ticketsResolved', (SELECT count(*) FROM deals d JOIN pipelines p ON p.id = d.pipeline_id
                           WHERE d.account_id = p_account AND p.kind = 'support' AND d.status = 'won' AND d.closed_at >= p_from AND d.closed_at < p_to)),
    'forms', jsonb_build_object(
      'views', (SELECT count(DISTINCT (form_id, visitor_id)) FROM form_events
                 WHERE account_id = p_account AND type = 'view' AND NOT is_test AND created_at >= p_from AND created_at < p_to),
      'leads', (SELECT count(*) FROM leads),
      'topForm', (SELECT jsonb_build_object('name', f.name, 'leads', count(*)) FROM leads l JOIN forms f ON f.id = l.form_id
                   GROUP BY f.id, f.name ORDER BY count(*) DESC, f.name LIMIT 1)),
    'broadcasts', jsonb_build_object(
      'whatsapp', (SELECT to_jsonb(wa) FROM wa),
      'email', jsonb_build_object(
        'sent', (SELECT count(*) FROM sent WHERE channel = 'email' AND status IN ('sent', 'delivered')),
        'delivered', (SELECT count(*) FROM sent WHERE channel = 'email' AND status = 'delivered'),
        'opened', coalesce((SELECT n FROM events WHERE channel = 'email' AND type = 'open'), 0),
        'clicked', coalesce((SELECT n FROM events WHERE channel = 'email' AND type = 'click'), 0)),
      'sms', jsonb_build_object(
        'sent', (SELECT count(*) FROM sent WHERE channel = 'sms' AND status IN ('sent', 'delivered')),
        'delivered', (SELECT count(*) FROM sent WHERE channel = 'sms' AND status = 'delivered'))),
    'sales', jsonb_build_object(
      'created', (SELECT count(*) FROM sales WHERE created_at >= p_from AND created_at < p_to),
      'won', (SELECT count(*) FROM sales WHERE status = 'won' AND closed_at >= p_from AND closed_at < p_to),
      'wonValue', (SELECT coalesce(sum(value), 0) FROM sales WHERE status = 'won' AND closed_at >= p_from AND closed_at < p_to)),
    'ai', jsonb_build_object(
      'replies', (SELECT count(*) FROM period WHERE ai_generated AND status <> 'failed'),
      'handoffs', (SELECT count(*) FROM ai_reply_log WHERE account_id = p_account AND outcome = 'handoff' AND created_at >= p_from AND created_at < p_to),
      'automationRuns', (SELECT count(*) FROM automation_logs WHERE account_id = p_account AND created_at >= p_from AND created_at < p_to),
      'flowRuns', (SELECT count(*) FROM flow_runs WHERE account_id = p_account AND started_at >= p_from AND started_at < p_to))
  )
$$;

CREATE OR REPLACE FUNCTION public.performance_report(p_account uuid, p_previous timestamptz, p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'current', public.report_figures(p_account, p_from, p_to),
    'previous', public.report_figures(p_account, p_previous, p_from),
    'waiting', (SELECT count(*) FROM conversations c WHERE c.account_id = p_account AND c.status <> 'closed'
                  AND c.last_inbound_at IS NOT NULL AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)),
    -- What the workspace has ever set up, for the suggestions.
    'setup', jsonb_build_object(
      'contacts', EXISTS (SELECT 1 FROM contacts WHERE account_id = p_account),
      'whatsapp', EXISTS (SELECT 1 FROM whatsapp_config WHERE account_id = p_account AND status = 'connected'),
      'forms', EXISTS (SELECT 1 FROM forms WHERE account_id = p_account AND archived_at IS NULL),
      'broadcasts', EXISTS (SELECT 1 FROM broadcasts WHERE account_id = p_account) OR EXISTS (SELECT 1 FROM campaigns WHERE account_id = p_account),
      'deals', EXISTS (SELECT 1 FROM deals WHERE account_id = p_account),
      'ai', EXISTS (SELECT 1 FROM ai_agents WHERE account_id = p_account AND is_active AND auto_reply_enabled),
      'automations', EXISTS (SELECT 1 FROM automations WHERE account_id = p_account) OR EXISTS (SELECT 1 FROM flows WHERE account_id = p_account),
      'team', (SELECT count(*) FROM account_members WHERE account_id = p_account AND support_session_id IS NULL) > 1)
  )
$$;

REVOKE ALL ON FUNCTION public.report_settings(), public.report_accounts(uuid, integer), public.report_test_done(timestamptz, text),
  public.report_figures(uuid, timestamptz, timestamptz), public.performance_report(uuid, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_settings(), public.report_accounts(uuid, integer), public.report_test_done(timestamptz, text),
  public.report_figures(uuid, timestamptz, timestamptz), public.performance_report(uuid, timestamptz, timestamptz, timestamptz)
  TO service_role;
