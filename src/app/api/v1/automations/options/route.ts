// GET /api/v1/automations/options — everything a trigger or step can point at (tags, team, pipelines, templates,
// senders, numbers, segments, forms, AI agents, custom fields), with their ids.
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { loadAutomationOptions } from '@/lib/automations/options';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'automations:read');
    return ok(await loadAutomationOptions(supabaseAdmin(), ctx.accountId));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
