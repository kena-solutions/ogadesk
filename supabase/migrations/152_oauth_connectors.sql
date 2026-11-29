-- ============================================================
-- 152_oauth_connectors.sql — connect Claude / ChatGPT / Cursor to a workspace with "Sign in & approve" (OAuth 2.1 + PKCE)
-- instead of copying an API key.
--
-- An approved connection is a GRANT. Each access token is an ordinary short-lived api_keys row (managed_by = 'oauth')
-- tied to the grant, so the hosted MCP server and public API check it through the same requireApiKey path as any key
-- (scopes, plan gates, rate limit). Refresh tokens rotate; reusing a spent one revokes the whole grant.
-- All of these tables are service-only: RLS on, no client policies.
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.oauth_clients (
  client_id     text PRIMARY KEY,
  name          text NOT NULL,
  redirect_uris text[] NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.oauth_grants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    text NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  account_id   uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scopes       text[] NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS oauth_grants_account_idx ON public.oauth_grants (account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.oauth_codes (
  code_hash       text PRIMARY KEY,
  client_id       text NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scopes          text[] NOT NULL DEFAULT '{}',
  redirect_uri    text NOT NULL,
  code_challenge  text NOT NULL,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.oauth_refresh_tokens (
  token_hash  text PRIMARY KEY,
  grant_id    uuid NOT NULL REFERENCES public.oauth_grants(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS oauth_refresh_grant_idx ON public.oauth_refresh_tokens (grant_id);

ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS oauth_grant_id uuid REFERENCES public.oauth_grants(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS api_keys_oauth_grant_idx ON public.api_keys (oauth_grant_id) WHERE oauth_grant_id IS NOT NULL;

ALTER TABLE public.oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_refresh_tokens ENABLE ROW LEVEL SECURITY;
