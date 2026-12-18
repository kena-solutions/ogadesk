// GET    /api/v1/forms/{id}/submissions/{sid} - one lead (forms:read)
// PATCH  /api/v1/forms/{id}/submissions/{sid} - edit answers, or action: spam | release | retry (forms:manage)
// DELETE /api/v1/forms/{id}/submissions/{sid} - delete the lead, keeping the contact (forms:manage)
import { after } from 'next/server';

import { requireApiKey } from '@/lib/auth/api-context';
import { jsonBody } from '@/lib/api/v1/custom-helpers';
import { isUuid } from '@/lib/api/v1/pagination';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { FormError } from '@/lib/forms/server';
import { editedAnswers, serializeSubmission } from '@/lib/forms/submission-edit';
import { applySubmissionAction, loadSubmission } from '@/lib/forms/submission-actions';

type Params = { params: Promise<{ id: string; sid: string }> };

const CODES: Record<number, string> = { 400: 'bad_request', 402: 'plan_limit', 404: 'not_found' };
const formError = (err: unknown) =>
  err instanceof FormError ? fail(CODES[err.status] ?? 'internal', err.message, err.status) : toApiErrorResponse(err);

async function load(request: Request, { params }: Params, scope: 'forms:read' | 'forms:manage') {
  const ctx = await requireApiKey(request, scope);
  const { id, sid } = await params;
  if (!isUuid(id) || !isUuid(sid)) throw new FormError('Submission not found', 404);
  return { ctx, ...(await loadSubmission(ctx.supabase, ctx.accountId, id, sid)) };
}

export async function GET(request: Request, route: Params) {
  try {
    const { sub } = await load(request, route, 'forms:read');
    return ok(serializeSubmission(sub));
  } catch (err) {
    return formError(err);
  }
}

export async function PATCH(request: Request, route: Params) {
  try {
    const { ctx, form, sub } = await load(request, route, 'forms:manage');
    const body = await jsonBody(request);
    if (!body || (body.answers === undefined && body.action === undefined)) {
      return fail('bad_request', "Send 'answers' and/or 'action'", 400);
    }
    if (body.action !== undefined && !['spam', 'release', 'retry'].includes(body.action as string)) {
      return fail('bad_request', "'action' must be spam, release or retry", 400);
    }

    let current = sub;
    if (body.answers !== undefined) {
      const answers = editedAnswers(form, sub.answers, body.answers);
      const { error } = await ctx.supabase.from('form_submissions').update({ answers }).eq('id', sub.id).eq('account_id', ctx.accountId);
      if (error) return fail('internal', 'Failed to save the answers', 500);
      current = { ...sub, answers };
    }
    if (body.action !== undefined) {
      const run = await applySubmissionAction({
        db: ctx.supabase,
        admin: ctx.supabase,
        accountId: ctx.accountId,
        userId: ctx.createdBy,
        form,
        sub: current,
        action: body.action,
        blockNumber: body.block_number === true,
        enforceQuota: true,
      });
      if (run) after(run);
    }
    return ok(serializeSubmission((await loadSubmission(ctx.supabase, ctx.accountId, form.id, sub.id)).sub));
  } catch (err) {
    return formError(err);
  }
}

export async function DELETE(request: Request, route: Params) {
  try {
    const { ctx, sub } = await load(request, route, 'forms:manage');
    const { error } = await ctx.supabase.from('form_submissions').delete().eq('id', sub.id).eq('account_id', ctx.accountId);
    if (error) return fail('internal', 'Failed to delete the submission', 500);
    return ok({ deleted: true });
  } catch (err) {
    return formError(err);
  }
}
