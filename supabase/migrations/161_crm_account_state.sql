-- ============================================================
-- 161_crm_account_state.sql
-- Keep OgaDesk's own CRM (the contacts synced through crm_outbox) in step with what the admin console does to a business:
--   suspend / reactivate  -> its members' contacts are re-synced (they get ACCOUNT_STATUS and a "Status: Suspended" tag)
--   delete (soft)         -> its members' contacts are removed from the CRM workspace
--   restore               -> its members' contacts are re-synced (recreated)
--   purge                 -> already removed at delete time
-- The admin API writes plain SQL, so the app never sees these events: triggers queue the work in crm_outbox, and the
-- existing crm-flush cron drains it. Idempotent.
-- ============================================================

-- A new job kind: remove contacts by email (captured now, because the profiles are gone after a purge).
ALTER TABLE public.crm_outbox DROP CONSTRAINT IF EXISTS crm_outbox_kind_check;
ALTER TABLE public.crm_outbox ADD CONSTRAINT crm_outbox_kind_check
  CHECK (kind IN ('contact', 'event', 'email', 'contact_remove'));

-- 'active' | 'suspended' | 'deleted' for a business; read by the contact snapshot (service role only).
CREATE OR REPLACE FUNCTION public.crm_account_state(p_account uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, admin
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM admin.account_deletions WHERE account_id = p_account) THEN 'deleted'
    WHEN EXISTS (SELECT 1 FROM admin.account_suspensions WHERE account_id = p_account) THEN 'suspended'
    ELSE 'active'
  END
$$;
REVOKE ALL ON FUNCTION public.crm_account_state(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_account_state(uuid) TO service_role;

-- Queue the CRM work for one business. p_mode: 'sync' (re-sync every member) or 'remove' (remove contacts of members
-- who belong to no other business that still exists).
CREATE OR REPLACE FUNCTION public.crm_queue_account(p_account uuid, p_mode text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, admin
AS $$
DECLARE
  v_emails text[];
BEGIN
  IF p_mode = 'sync' THEN
    INSERT INTO public.crm_outbox (kind, user_id, dedupe_key)
      SELECT 'contact', m.user_id, 'contact:' || m.user_id
        FROM public.account_members m
       WHERE m.account_id = p_account
    ON CONFLICT DO NOTHING;
  ELSE
    SELECT coalesce(array_agg(DISTINCT lower(p.email)), '{}') INTO v_emails
      FROM public.account_members m
      JOIN public.profiles p ON p.user_id = m.user_id
     WHERE m.account_id = p_account
       AND p.email IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.account_members o
          WHERE o.user_id = m.user_id AND o.account_id <> p_account
            AND NOT EXISTS (SELECT 1 FROM admin.account_deletions d WHERE d.account_id = o.account_id));
    IF cardinality(v_emails) > 0 THEN
      -- account_id stays NULL so purge_account's "DELETE FROM crm_outbox WHERE account_id" can't drop it.
      INSERT INTO public.crm_outbox (kind, payload) VALUES ('contact_remove', jsonb_build_object('emails', to_jsonb(v_emails)));
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.crm_queue_account(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION admin.crm_on_suspension() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, admin AS $$
DECLARE
  v_account uuid := coalesce(NEW.account_id, OLD.account_id);
BEGIN
  -- A purge cascades the suspension row away together with the business: nothing left to sync.
  IF EXISTS (SELECT 1 FROM public.accounts WHERE id = v_account) THEN
    PERFORM public.crm_queue_account(v_account, 'sync');
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION admin.crm_on_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, admin AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.crm_queue_account(NEW.account_id, 'remove');
  ELSIF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN
    PERFORM public.crm_queue_account(OLD.account_id, 'sync');   -- restored
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS crm_account_suspension ON admin.account_suspensions;
CREATE TRIGGER crm_account_suspension AFTER INSERT OR UPDATE OR DELETE ON admin.account_suspensions
  FOR EACH ROW EXECUTE FUNCTION admin.crm_on_suspension();
DROP TRIGGER IF EXISTS crm_account_deletion ON admin.account_deletions;
CREATE TRIGGER crm_account_deletion AFTER INSERT OR DELETE ON admin.account_deletions
  FOR EACH ROW EXECUTE FUNCTION admin.crm_on_deletion();

-- Catch up: businesses already suspended or deleted before this migration.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT account_id FROM admin.account_suspensions s
            WHERE NOT EXISTS (SELECT 1 FROM admin.account_deletions d WHERE d.account_id = s.account_id) LOOP
    PERFORM public.crm_queue_account(r.account_id, 'sync');
  END LOOP;
  FOR r IN SELECT account_id FROM admin.account_deletions WHERE purged_at IS NULL LOOP
    PERFORM public.crm_queue_account(r.account_id, 'remove');
  END LOOP;
  -- Already purged: only the owner's email was kept.
  INSERT INTO public.crm_outbox (kind, payload)
    SELECT 'contact_remove', jsonb_build_object('emails', jsonb_agg(DISTINCT lower(owner_email)))
      FROM admin.account_deletions WHERE purged_at IS NOT NULL AND owner_email IS NOT NULL
    HAVING count(*) > 0;
END $$;
