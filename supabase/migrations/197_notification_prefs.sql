-- Per-person choice of which alerts arrive in the app and by email.
-- Shape: { "<event>": { "inapp": boolean, "email": boolean } }. A missing key means on, so everyone starts with
-- everything on. Additive and idempotent.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS notification_prefs jsonb NOT NULL DEFAULT '{}'::jsonb;
