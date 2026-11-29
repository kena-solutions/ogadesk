// /api/v1/tags/{id} - rename, recolour or delete a tag. Deleting removes it from every contact (and any
// automation or flow that used it will no longer match), so callers should confirm first.
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { requireAnyScope } from '@/lib/api/v1/scope';

const WRITE = ['contacts:write', 'automations:write', 'flows:write'] as const;
const COLUMNS = 'id, name, color, created_at';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAnyScope(request, [...WRITE]);
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { name?: unknown; color?: unknown } | null;
    const update: Record<string, string> = {};
    if (body?.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 50) return fail('bad_request', "'name' must be 1-50 characters", 400);
      update.name = name;
    }
    if (body?.color !== undefined) {
      if (typeof body.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(body.color)) return fail('bad_request', "'color' must be a hex colour like #3b82f6", 400);
      update.color = body.color;
    }
    if (Object.keys(update).length === 0) return fail('bad_request', 'Nothing to update: send name and/or color', 400);

    if (update.name) {
      const { data: clash } = await ctx.supabase
        .from('tags').select('id').eq('account_id', ctx.accountId).neq('id', id)
        .ilike('name', update.name.replace(/[%_]/g, (c) => `\\${c}`)).maybeSingle();
      if (clash) return fail('conflict', 'A tag with that name already exists', 409);
    }
    const { data, error } = await ctx.supabase.from('tags').update(update).eq('id', id).eq('account_id', ctx.accountId).select(COLUMNS).maybeSingle();
    if (error) return fail('internal', 'Failed to update tag', 500);
    if (!data) return fail('not_found', 'Tag not found', 404);
    return ok(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAnyScope(request, [...WRITE]);
    const { id } = await params;
    const { data, error } = await ctx.supabase.from('tags').delete().eq('id', id).eq('account_id', ctx.accountId).select('id').maybeSingle();
    if (error) return fail('internal', 'Failed to delete tag', 500);
    if (!data) return fail('not_found', 'Tag not found', 404);
    return ok({ id: data.id, deleted: true });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
