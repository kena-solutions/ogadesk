-- ============================================================
-- 230_google_avatar.sql — keep the Google profile picture
--
-- handle_new_user() now saves the picture Google sends at sign-up (otherwise unchanged from 130), and people
-- who already signed up with Google get theirs. Only empty avatars are filled, so an uploaded photo stays.
-- Additive and idempotent.
-- ============================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_full_name TEXT;
  v_avatar_url TEXT;
  v_account_id UUID;
BEGIN
  IF NEW.email LIKE 'support-%@support.ogadesk.invalid' THEN
    RETURN NEW;  -- attach_support_user() sets up its profile and membership
  END IF;

  v_full_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'name', ''),
    '');
  -- Google sends the picture as avatar_url and picture. Only an https link is kept.
  v_avatar_url := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'avatar_url', ''),
    NULLIF(NEW.raw_user_meta_data->>'picture', ''));
  IF v_avatar_url NOT LIKE 'https://%' THEN
    v_avatar_url := NULL;
  END IF;

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, avatar_url, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_avatar_url, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$function$;

UPDATE public.profiles p
   SET avatar_url = g.url
  FROM (
    SELECT id, COALESCE(NULLIF(raw_user_meta_data->>'avatar_url', ''), NULLIF(raw_user_meta_data->>'picture', '')) AS url
      FROM auth.users
     WHERE raw_app_meta_data->'providers' ? 'google'
  ) g
 WHERE p.user_id = g.id
   AND COALESCE(p.avatar_url, '') = ''
   AND g.url LIKE 'https://%';
