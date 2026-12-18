-- Auto-tagging may create tags: on by default, and switched on for every existing workspace.
-- New tags are named "AI: ..."; a workspace can turn this off again in the auto-tagging settings.
ALTER TABLE public.accounts ALTER COLUMN auto_tag_allow_new SET DEFAULT true;
UPDATE public.accounts SET auto_tag_allow_new = true WHERE auto_tag_allow_new IS DISTINCT FROM true;
