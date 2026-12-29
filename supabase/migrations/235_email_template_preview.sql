-- The first words of an email template's text, kept on the row so the Templates list does not have to download every
-- template's full body just to show a short preview. Filled in on every save; this fills in the ones already saved.
-- Additive: old code ignores the column (and an email saved by old code while this deploys shows no preview until its next save).
ALTER TABLE public.email_templates ADD COLUMN IF NOT EXISTS preview text NOT NULL DEFAULT '';
UPDATE public.email_templates SET preview = left(btrim(regexp_replace(body, '\s+', ' ', 'g')), 160) WHERE preview = '' AND body <> '';
