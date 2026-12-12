-- Google Contacts sync: which OgaDesk contact is which Google contact (per connected Google account).
-- Only the server (service role) reads or writes it, so RLS is on with no client policies.
--   content_hash   fingerprint of the mapped fields (name, phone, email, company) at the last sync, so a change is only
--                  pushed/pulled when something really differs (no ping-pong between the two sides)
--   etag           Google's version of the contact, needed for updates
--   pending_delete the OgaDesk contact was deleted; the link is kept (contact_id nulled) until Google is told, or dropped

CREATE TABLE IF NOT EXISTS public.google_contact_links (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  integration_id  uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  contact_id      uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  resource_name   text NOT NULL,
  etag            text,
  content_hash    text,
  synced_at       timestamptz NOT NULL DEFAULT now(),
  pending_delete  boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS google_contact_links_contact_uq
  ON public.google_contact_links (integration_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS google_contact_links_resource_uq
  ON public.google_contact_links (integration_id, resource_name);
CREATE INDEX IF NOT EXISTS google_contact_links_pending_idx
  ON public.google_contact_links (integration_id) WHERE pending_delete;

ALTER TABLE public.google_contact_links ENABLE ROW LEVEL SECURITY;

-- A deleted contact leaves a marker so the sync can remove it from Google (when the workspace chose that).
-- ON DELETE SET NULL has already cleared contact_id by the time an AFTER trigger could look, so mark in BEFORE DELETE.
CREATE OR REPLACE FUNCTION public.google_contact_links_mark_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.google_contact_links SET pending_delete = true WHERE contact_id = OLD.id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS contacts_google_links_deleted ON public.contacts;
CREATE TRIGGER contacts_google_links_deleted
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.google_contact_links_mark_deleted();
