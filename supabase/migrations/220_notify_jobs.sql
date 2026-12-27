-- ============================================================
-- 220_notify_jobs.sql — tell people about template reviews and finished sends
--
-- Triggers queue a 'notify' job in crm_outbox (the pattern of 161); the existing crm-flush cron turns it into emails
-- (src/lib/email/notify.ts). Triggers, not app code, because the admin console approves templates with plain SQL and
-- the broadcast wizard's "send now" finishes in the browser. Only new changes fire them: old rows never email.
-- A failure to queue never fails the change that caused it. Idempotent.
-- ============================================================
ALTER TABLE public.crm_outbox DROP CONSTRAINT IF EXISTS crm_outbox_kind_check;
ALTER TABLE public.crm_outbox ADD CONSTRAINT crm_outbox_kind_check
  CHECK (kind IN ('contact', 'event', 'email', 'contact_remove', 'notify'));

-- TG_ARGV[0] is the channel: 'email' or 'sms'.
CREATE OR REPLACE FUNCTION public.notify_on_template()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('ready', 'review') THEN v_type := 'template_created'; END IF;
  ELSIF OLD.reviewed_at IS NULL AND NEW.reviewed_at IS NOT NULL THEN
    v_type := 'template_decided';
  ELSIF NEW.status = 'review' AND NEW.updated_at IS DISTINCT FROM OLD.updated_at THEN
    v_type := 'template_review';
  END IF;

  IF v_type IS NOT NULL THEN
    BEGIN
      INSERT INTO public.crm_outbox (kind, account_id, dedupe_key, payload)
      VALUES ('notify', NEW.account_id, 'notify:' || v_type || ':' || NEW.id,
              jsonb_build_object('type', v_type, 'channel', TG_ARGV[0], 'id', NEW.id))
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'notify_on_template: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.notify_on_template() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS email_templates_notify ON public.email_templates;
CREATE TRIGGER email_templates_notify AFTER INSERT OR UPDATE ON public.email_templates
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_template('email');
DROP TRIGGER IF EXISTS sms_templates_notify ON public.sms_templates;
CREATE TRIGGER sms_templates_notify AFTER INSERT OR UPDATE ON public.sms_templates
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_template('sms');

-- TG_ARGV[0] is 'broadcast' (WhatsApp) or 'campaign' (email and SMS). The job waits 30 minutes so delivery and open
-- figures have arrived.
CREATE OR REPLACE FUNCTION public.notify_on_send_finished()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- An automation's one-person send is not a campaign anyone is waiting to hear about.
  IF TG_ARGV[0] = 'campaign' AND to_jsonb(NEW)->>'automation_id' IS NOT NULL THEN RETURN NULL; END IF;
  BEGIN
    INSERT INTO public.crm_outbox (kind, account_id, dedupe_key, payload, next_attempt_at)
    VALUES ('notify', NEW.account_id, 'notify:results:' || TG_ARGV[0] || ':' || NEW.id,
            jsonb_build_object('type', 'send_results', 'source', TG_ARGV[0], 'id', NEW.id, 'finishedAt', now()),
            now() + interval '30 minutes')
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_on_send_finished: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.notify_on_send_finished() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS broadcasts_notify_finished ON public.broadcasts;
CREATE TRIGGER broadcasts_notify_finished AFTER UPDATE OF status ON public.broadcasts
  FOR EACH ROW WHEN (OLD.status IN ('scheduled', 'sending') AND NEW.status IN ('sent', 'failed'))
  EXECUTE FUNCTION public.notify_on_send_finished('broadcast');
DROP TRIGGER IF EXISTS campaigns_notify_finished ON public.campaigns;
CREATE TRIGGER campaigns_notify_finished AFTER UPDATE OF status ON public.campaigns
  FOR EACH ROW WHEN (OLD.status IN ('scheduled', 'sending') AND NEW.status IN ('sent', 'failed'))
  EXECUTE FUNCTION public.notify_on_send_finished('campaign');
