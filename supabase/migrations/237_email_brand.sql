-- ============================================================
-- 237_email_brand.sql — a workspace's brand (the Brand Library)
--
-- One row per workspace: the website the brand was read from, the logo (stored in our own bucket), up to 8 colours,
-- the heading and paragraph font family (email-safe: sans, serif or mono) and the social links. The email editor and
-- the AI email writer start new emails from it. Written only by the server (service role); members can read.
-- Additive and idempotent.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_brand (
  account_id    uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  website       text NOT NULL DEFAULT '',
  name          text NOT NULL DEFAULT '',
  logo_url      text NOT NULL DEFAULT '',
  colors        text[] NOT NULL DEFAULT '{}',
  heading_font  text NOT NULL DEFAULT 'sans',
  body_font     text NOT NULL DEFAULT 'sans',
  social        jsonb NOT NULL DEFAULT '[]',
  updated_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.email_brand DROP CONSTRAINT IF EXISTS email_brand_shape;
ALTER TABLE public.email_brand ADD CONSTRAINT email_brand_shape CHECK (
  heading_font IN ('sans', 'serif', 'mono') AND body_font IN ('sans', 'serif', 'mono')
  AND cardinality(colors) <= 8 AND jsonb_typeof(social) = 'array'
);
ALTER TABLE public.email_brand ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_brand FROM anon, authenticated;
GRANT SELECT ON public.email_brand TO authenticated;
DROP POLICY IF EXISTS email_brand_select ON public.email_brand;
CREATE POLICY email_brand_select ON public.email_brand
  FOR SELECT TO authenticated USING (public.is_account_member(account_id));
-- Only the active workspace's rows (migration 125).
SELECT public.enforce_workspace_scope('public.email_brand'::regclass);
