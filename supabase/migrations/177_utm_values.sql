-- ============================================================
-- 177_utm_values.sql: a workspace's reusable UTM source / medium / campaign values (like tags), so a campaign can
-- reuse the sources and mediums made for another one. Private to the workspace (account = tenant).
-- Form share links store the value text, so deleting a value here never breaks a live link or past attribution.
-- Idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.utm_values (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('source', 'medium', 'campaign')),
  value       TEXT NOT NULL CHECK (char_length(value) BETWEEN 1 AND 60),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS utm_values_unique ON public.utm_values (account_id, kind, lower(value));
CREATE INDEX IF NOT EXISTS utm_values_account_kind ON public.utm_values (account_id, kind);

ALTER TABLE public.utm_values ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS utm_values_select ON public.utm_values;
DROP POLICY IF EXISTS utm_values_insert ON public.utm_values;
DROP POLICY IF EXISTS utm_values_delete ON public.utm_values;
CREATE POLICY utm_values_select ON public.utm_values FOR SELECT USING (public.is_account_member(account_id));
CREATE POLICY utm_values_insert ON public.utm_values FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'));
CREATE POLICY utm_values_delete ON public.utm_values FOR DELETE USING (public.is_account_member(account_id, 'admin'));

-- A person in two workspaces only sees the active one's values (migration 125).
SELECT public.enforce_workspace_scope('public.utm_values'::regclass);
