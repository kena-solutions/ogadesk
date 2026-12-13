-- Which side created each Google Contacts link, so "Disconnect" can offer to delete exactly what OgaDesk put in Google
-- (and never a contact that already lived in the person's Google account).
--   google   the contact came from (or matched) a Google contact
--   ogadesk  OgaDesk created the Google contact from one of its own contacts
ALTER TABLE public.google_contact_links
  ADD COLUMN IF NOT EXISTS origin text CHECK (origin IN ('google', 'ogadesk'));

-- Existing links: anything that came in from Google (created by it, or tagged google-contact) is 'google', the rest was sent by OgaDesk.
UPDATE public.google_contact_links l
   SET origin = CASE
     WHEN c.lead_source = 'Google Contacts'
       OR EXISTS (SELECT 1 FROM public.contact_tags ct JOIN public.tags t ON t.id = ct.tag_id WHERE ct.contact_id = c.id AND lower(t.name) = 'google-contact')
     THEN 'google' ELSE 'ogadesk' END
  FROM public.contacts c
 WHERE c.id = l.contact_id AND l.origin IS NULL;
