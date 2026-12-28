-- ============================================================
-- 229_branding.sql — one workspace switch for "Powered by OgaDesk"
--
--   * accounts.hide_branding: the switch (off = the line is shown).
--   * remove_branding plan feature: who may turn it on. Starts wherever forms_advanced is, since that is
--     what could hide the badge on a form until now. Editable afterwards in the admin plans page.
--   * A workspace that had hidden the badge on any form keeps it hidden.
-- Safe while the old code is serving: it reads none of this.
-- ============================================================
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS hide_branding boolean NOT NULL DEFAULT false;

UPDATE public.plans SET features = features || jsonb_build_object('remove_branding', coalesce((features->>'forms_advanced')::boolean, false))
 WHERE NOT features ? 'remove_branding';

UPDATE public.account_subscriptions SET feature_overrides = feature_overrides || jsonb_build_object('remove_branding', feature_overrides->'forms_advanced')
 WHERE feature_overrides ? 'forms_advanced' AND NOT feature_overrides ? 'remove_branding';

UPDATE public.accounts a SET hide_branding = true
 WHERE EXISTS (SELECT 1 FROM public.forms f WHERE f.account_id = a.id AND f.settings->>'hideBranding' = 'true');
