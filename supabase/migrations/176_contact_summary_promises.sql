-- ============================================================
-- 176_contact_summary_promises.sql: the auto-tag scan also writes a short contact summary and saves dated customer promises.
--   * contacts.ai_summary / ai_summary_at: the latest summary of the customer.
--   * customer_promises: "I'll pay on Friday" with a due date; the cron reminds the assignee (else the owner) once.
--   * notifications.type += 'customer_promise_due'.
-- Idempotent.
-- ============================================================
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS ai_summary text,
  ADD COLUMN IF NOT EXISTS ai_summary_at timestamptz;

CREATE TABLE IF NOT EXISTS public.customer_promises (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id      uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  what            text NOT NULL CHECK (length(what) BETWEEN 1 AND 200),
  due_at          timestamptz NOT NULL,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'kept', 'dismissed')),
  confidence      numeric NOT NULL DEFAULT 0 CHECK (confidence >= 0 AND confidence <= 1),
  reminded_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- The same promise is saved once per chat and day.
CREATE UNIQUE INDEX IF NOT EXISTS customer_promises_dedupe_idx
  ON public.customer_promises (contact_id, lower(what), ((due_at AT TIME ZONE 'UTC')::date));
CREATE INDEX IF NOT EXISTS customer_promises_contact_idx ON public.customer_promises (contact_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS customer_promises_due_idx ON public.customer_promises (due_at) WHERE status = 'open' AND reminded_at IS NULL;

ALTER TABLE public.customer_promises ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS customer_promises_select ON public.customer_promises;
CREATE POLICY customer_promises_select ON public.customer_promises FOR SELECT USING (public.is_account_member(account_id, 'viewer'));
DROP POLICY IF EXISTS customer_promises_update ON public.customer_promises;
CREATE POLICY customer_promises_update ON public.customer_promises FOR UPDATE
  USING (public.is_account_member(account_id, 'agent')) WITH CHECK (public.is_account_member(account_id, 'agent'));
GRANT SELECT, UPDATE ON public.customer_promises TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_promises TO service_role;
SELECT public.enforce_workspace_scope('public.customer_promises'::regclass);

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY['conversation_assigned'::text, 'form_submission'::text, 'trial_ending'::text, 'trial_ended'::text, 'trial_started'::text,
                           'plan_archived'::text, 'plan_restored'::text, 'ai_handoff'::text,
                           'template_approved'::text, 'template_rejected'::text, 'template_submit_failed'::text,
                           'template_status'::text, 'customer_promise_due'::text]));
