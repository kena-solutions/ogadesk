-- Ad accounts and conversion feeds are syncs, not AI tools, so they must not use up the plan's integrations
-- allowance. The app already leaves them out of that count (NON_AI_KINDS in src/lib/integrations/kinds.ts); only the
-- insert-time plan limit counted them, so a workspace with its integrations full could not connect TikTok or Meta Ads
-- ("plan_limit:integrations_max"). Only the "counted" expression for integrations changes (it now also excludes
-- meta_ads, tiktok_ads, meta_conversions and tiktok_conversions); the rest of the function is as it was in 167.
CREATE OR REPLACE FUNCTION public._plan_archive_resources()
 RETURNS SETOF plan_archive_resource
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT v::public.plan_archive_resource FROM (VALUES
    ('forms_max', 'forms', 'forms_max', 'forms',
     't.archived_at IS NULL', 't.status = ''active''',
     'greatest(t.updated_at, (SELECT max(s.created_at) FROM public.form_submissions s WHERE s.form_id = t.id))',
     't.name', 'NULL', 'archived_at = now()', 'archived_at = NULL'),
    ('custom_fields_max', 'custom_fields', 'custom_fields_max', 'custom fields',
     't.table_id IS NULL AND t.archived_at IS NULL AND t.source IS NULL', 'true', 't.created_at',
     't.field_name', 'NULL', 'archived_at = now()', 'archived_at = NULL'),
    ('custom_tables_max', 'custom_tables', 'custom_tables_max', 'custom tables',
     't.archived_at IS NULL AND t.source IS NULL', 'true',
     'greatest(t.created_at, (SELECT max(r.updated_at) FROM public.custom_records r WHERE r.table_id = t.id))',
     't.name', 'NULL', 'archived_at = now()', 'archived_at = NULL'),
    ('automations', 'automations', 'automations', 'automations',
     't.system_key IS NULL', 't.is_active',
     'greatest(t.updated_at, (SELECT max(l.created_at) FROM public.automation_logs l WHERE l.automation_id = t.id))',
     't.name', 'is_active::text', 'is_active = false', 'is_active = coalesce(plan_archived_prev = ''true'', false)'),
    ('flows', 'flows', 'flows', 'chatbot flows',
     'true', 't.status = ''active''',
     'greatest(t.updated_at, (SELECT max(r.last_advanced_at) FROM public.flow_runs r WHERE r.flow_id = t.id))',
     't.name', 'status', 'status = ''archived''', 'status = coalesce(plan_archived_prev, ''draft'')'),
    ('webhook_endpoints', 'webhook_endpoints', 'webhook_endpoints', 'webhooks',
     'true', 't.is_active', 'coalesce(t.last_delivery_at, t.created_at)',
     't.url', 'is_active::text', 'is_active = false', 'is_active = coalesce(plan_archived_prev = ''true'', false)'),
    ('integrations_max', 'integrations', 'integrations_max', 'integrations',
     't.kind NOT IN (''google_contacts'', ''meta_ads'', ''tiktok_ads'', ''meta_conversions'', ''tiktok_conversions'')', 't.status = ''connected''', 't.updated_at',
     't.name', 'status', 'status = ''disabled''', 'status = coalesce(plan_archived_prev, ''disabled'')'),
    ('quick_replies', 'quick_replies', 'quick_replies', 'quick replies',
     'true', 'true', 't.updated_at',
     't.title', 'NULL', '', ''),
    -- Contacts (134): kept and still reachable from the inbox; left out of broadcasts, automations, flows and AI
    -- replies, and no longer counted. Unblocked contacts and recent conversations are kept first.
    ('contacts', 'contacts', 'contacts', 'contacts',
     'true', 't.blocked_at IS NULL',
     'greatest(t.updated_at, (SELECT max(cv.last_message_at) FROM public.conversations cv WHERE cv.contact_id = t.id))',
     'coalesce(nullif(t.name, ''''), t.phone, t.email)', 'NULL', '', '')
  ) v
$function$;
