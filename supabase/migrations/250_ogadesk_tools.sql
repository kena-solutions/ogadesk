-- One-click "OgaDesk" integration, and agents picking their integrations one by one. Safe while the old code serves:
-- it only widens a constraint, adds two unique indexes and changes a column default.

-- The hidden, workspace-owned key the built-in OgaDesk integration acts through.
ALTER TABLE public.api_keys DROP CONSTRAINT IF EXISTS api_keys_managed_by_check;
ALTER TABLE public.api_keys ADD CONSTRAINT api_keys_managed_by_check CHECK (managed_by IS NULL OR managed_by IN ('assistant', 'oauth', 'integration'));
CREATE UNIQUE INDEX IF NOT EXISTS api_keys_integration_managed_uniq
  ON public.api_keys (account_id) WHERE managed_by = 'integration' AND revoked_at IS NULL;

-- At most one OgaDesk integration per workspace.
CREATE UNIQUE INDEX IF NOT EXISTS integrations_one_ogadesk
  ON public.integrations (account_id) WHERE config->>'builtin' = 'ogadesk';

-- New agents start with no integrations ticked. Existing agents keep NULL (= all connected, except OgaDesk).
ALTER TABLE public.ai_agents ALTER COLUMN tool_integrations SET DEFAULT '[]'::jsonb;
