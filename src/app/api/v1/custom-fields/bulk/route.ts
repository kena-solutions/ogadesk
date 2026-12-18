// Bulk create, edit and delete of custom contact fields (scope: fields:write), up to 100 per call.
//   POST   { "fields": [{ "name": "Plan", "type": "enum", "options": { "options": ["Gold"] } }] }
//   PATCH  { "fields": [{ "id": "...", "name": "Tier" }] }
//   DELETE { "ids": ["..."], "purge": false }   archives fields that hold values unless purge is true
import { requireApiKey } from '@/lib/auth/api-context'
import { bulkIds, bulkList, BulkItemError, runBulk } from '@/lib/api/v1/bulk'
import { fieldCtx, jsonBody } from '@/lib/api/v1/custom-helpers'
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond'
import { createField, deleteField, updateField } from '@/lib/custom-fields/server'

export const maxDuration = 60
const MAX = 100

// One at a time: keys and sort order are worked out from the fields that already exist.
const SEQUENTIAL = 1

const asObject = (v: unknown) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BulkItemError('Each field must be an object')
  return v as Record<string, unknown>
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'fields:write')
    const body = await jsonBody(request)
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400)
    return ok(
      await runBulk(
        bulkList(body.fields, 'fields', MAX),
        async (item) => {
          const res = await createField(fieldCtx(ctx), asObject(item))
          if (!res.ok) throw new BulkItemError(res.error)
          return { id: res.data.id, status: 'created' }
        },
        SEQUENTIAL,
      ),
    )
  } catch (err) {
    return toApiErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'fields:write')
    const body = await jsonBody(request)
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400)
    return ok(
      await runBulk(
        bulkList(body.fields, 'fields', MAX),
        async (item) => {
          const { id, ...patch } = asObject(item)
          if (typeof id !== 'string') throw new BulkItemError("'id' is required")
          const res = await updateField(fieldCtx(ctx), id, patch)
          if (!res.ok) throw new BulkItemError(res.error)
          return { id, status: 'updated' }
        },
        SEQUENTIAL,
      ),
    )
  } catch (err) {
    return toApiErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'fields:write')
    const body = await jsonBody(request)
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400)
    const purge = body.purge === true
    return ok(
      await runBulk(
        bulkIds(body.ids, MAX),
        async (id) => {
          const res = await deleteField(fieldCtx(ctx), id, { purge })
          if (!res.ok) throw new BulkItemError(res.error)
          return { id, status: res.data.archived ? 'archived' : 'deleted' }
        },
        SEQUENTIAL,
      ),
    )
  } catch (err) {
    return toApiErrorResponse(err)
  }
}
