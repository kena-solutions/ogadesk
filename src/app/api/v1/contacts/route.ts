// ============================================================
// GET  /api/v1/contacts  - list contacts (scope: contacts:read)
// POST /api/v1/contacts  - create a contact  (scope: contacts:write)
//
// List is keyset-paginated (see src/lib/api/v1/pagination.ts) and
// supports `?search=` (name/phone) and `?tag=<tagId>` filters. Create
// is find-or-create by phone (or by email when no phone is sent; the
// phone then stays empty): an existing match returns 200 with
// `created: false`; a new row returns 201 with `created: true`.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { writeContactCustomFields } from '@/lib/custom-fields/contact-values';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  parseListParams,
  keysetFilter,
  buildPage,
  isUuid,
} from '@/lib/api/v1/pagination';
import {
  CONTACT_SELECT,
  serializeContact,
  findOrCreateContact,
  findOrCreateContactByEmail,
  setContactTags,
  addContactTags,
  getContactById,
  attachCustomFields,
  resolveAuditUserId,
  ContactError,
  contactSearchFilter,
} from '@/lib/api/v1/contacts';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:read');
    const { limit, cursor } = parseListParams(request);
    const url = new URL(request.url);
    const searchFilter = contactSearchFilter(url.searchParams.get('search') ?? '');
    const tag = url.searchParams.get('tag');
    if (tag && !isUuid(tag)) {
      return fail('bad_request', "'tag' must be a tag id (UUID)", 400);
    }

    // When filtering by tag, add an aliased INNER join on contact_tags
    // used purely for the WHERE - the parent is kept only if it has the
    // tag. The main `contact_tags(tags(*))` embed still returns the
    // contact's FULL tag set for serialization. This filters in one
    // bounded query (paged by limit+1) instead of pre-fetching an
    // unbounded id list into an `.in(...)`.
    const selectClause = tag
      ? `${CONTACT_SELECT}, tag_filter:contact_tags!inner(tag_id)`
      : CONTACT_SELECT;

    let query = ctx.supabase
      .from('contacts')
      .select(selectClause)
      .eq('account_id', ctx.accountId);

    if (searchFilter) {
      query = query.or(searchFilter);
    }

    if (tag) {
      query = query.eq('tag_filter.tag_id', tag);
    }

    query = query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);

    const kf = keysetFilter(cursor);
    if (kf) query = query.or(kf);

    const { data, error } = await query;
    if (error) {
      console.error('[api/v1/contacts] list error:', error);
      return fail('internal', 'Failed to list contacts', 500);
    }

    // Cast via unknown: the conditional `selectClause` (with the
    // tag_filter alias) is a runtime string, so supabase-js can't infer
    // a row type from it.
    const { items, nextCursor } = buildPage(
      (data ?? []) as unknown as Array<{ created_at: string; id: string }>,
      limit
    );
    const serialized = items.map((r) => serializeContact(r as Record<string, unknown>));
    return okList(
      await attachCustomFields(ctx.supabase, ctx.accountId, serialized),
      nextCursor
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    // A phone is the usual key. Without one, an email is enough (find-or-create by email, phone left empty).
    if (!phone && !email) {
      return fail('bad_request', "'phone' or 'email' is required", 400);
    }

    const auditUserId = await resolveAuditUserId(ctx.supabase, ctx.accountId, ctx.managedBy === "assistant" ? ctx.createdBy : null);

    const fields = {
      name: typeof body.name === 'string' ? body.name : undefined,
      company: typeof body.company === 'string' ? body.company : undefined,
    };
    const { id, created } = phone
      ? await findOrCreateContact(ctx.supabase, ctx.accountId, auditUserId, { phone, ...fields, email: email || undefined })
      : await findOrCreateContactByEmail(ctx.supabase, ctx.accountId, auditUserId, { ...fields, email });

    if (Array.isArray(body.tags)) {
      const applyTags = created ? setContactTags : addContactTags;
      await applyTags(
        ctx.supabase,
        ctx.accountId,
        auditUserId,
        id,
        body.tags.filter((t): t is string => typeof t === 'string')
      );
    }

    const cf = await writeContactCustomFields(ctx.supabase, ctx.accountId, id, body.custom_fields);
    if (!cf.ok) return fail('bad_request', cf.error, 400);

    const contact = await getContactById(ctx.supabase, ctx.accountId, id);
    return ok(contact, created ? 201 : 200);
  } catch (err) {
    if (err instanceof ContactError) {
      return fail(
        err.status === 400 ? 'bad_request' : 'internal',
        err.message,
        err.status
      );
    }
    return toApiErrorResponse(err);
  }
}
