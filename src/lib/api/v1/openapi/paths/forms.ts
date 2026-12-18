import type { PathItems } from '../types'
import { arr, bool, idParam, int, obj, op, ref, str, uuid } from './shared'

const forms = 'Forms'
const leads = 'Leads'
const form = ref('Form')
const lead = ref('Lead')
const id = idParam('id', 'Form id.')
const sid = idParam('sid', 'Lead (submission) id.')

export const formPaths: PathItems = {
  '/forms': {
    get: op({
      tag: forms, id: 'listForms', scope: 'forms:read', summary: 'List forms', data: arr(form),
      description: 'Lead forms (`kind: lead`) and support buttons, including live chat (`kind: support`). Archived forms are left out.',
    }),
    post: op({
      tag: forms, id: 'createForm', scope: 'forms:manage', summary: 'Create a form', status: '201', data: form,
      description: 'Starts as a draft. `support_chat` creates a support button with website live chat.',
      body: obj({ template: { type: 'string', enum: ['blank', 'contact', 'newsletter', 'webinar', 'quote', 'event', 'support', 'support_chat'], default: 'blank' }, name: str }),
      example: { template: 'support_chat', name: 'Website chat' },
      errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited'],
    }),
  },
  '/forms/{id}': {
    get: op({ tag: forms, id: 'getForm', scope: 'forms:read', summary: 'Get a form', params: [id], data: form, description: 'Includes `fields`, `settings` and the embed code.' }),
    patch: op({
      tag: forms, id: 'updateForm', scope: 'forms:manage', summary: 'Edit a form', params: [id], data: form,
      description: '`status: active` publishes it, `paused` closes it. `fields` and `settings` replace what is there, so read the form first.',
      body: obj({ name: str, status: { type: 'string', enum: ['draft', 'active', 'paused'] }, fields: arr(obj()), settings: obj() }),
      example: { status: 'active' },
      errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'NotFound', 'RateLimited'],
    }),
    delete: op({ tag: forms, id: 'archiveForm', scope: 'forms:manage', summary: 'Archive a form', params: [id], data: obj({ archived: bool }), description: 'It stops accepting leads. Existing leads and contacts are kept.' }),
  },
  '/forms/{id}/export': {
    get: op({ tag: forms, id: 'exportForm', scope: 'forms:read', summary: 'Export a form', params: [id], description: 'A portable JSON document for `POST /forms/import`.' }),
  },
  '/forms/import': {
    post: op({
      tag: forms, id: 'importForm', scope: 'forms:manage', summary: 'Import a form', status: '201', body: obj(), data: obj({ form, warnings: arr(str) }),
      description: 'Send the document from the export endpoint. Creates a draft; `warnings` lists what this workspace could not match.',
      errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited'],
    }),
  },
  '/forms/{id}/submissions': {
    get: op({ tag: leads, id: 'listLeads', scope: 'forms:read', summary: 'List leads', params: [id], page: true, data: lead, description: 'Newest first. Test submissions are left out.' }),
    post: op({
      tag: leads, id: 'createLead', scope: 'forms:write', summary: 'Submit a lead', status: '202', params: [id], data: obj({ accepted: bool, held: bool }),
      description: 'Runs the same pipeline as the public form: contact, tags, notification, webhook. `answers` is keyed by the form’s field ids (see `GET /forms/{id}`); a phone is required.',
      body: obj({ answers: obj(), utm: obj({ source: str, medium: str, campaign: str }) }, ['answers']),
      example: { answers: { phone: '+2348012345678', name: 'Ada' }, utm: { source: 'website' } },
    }),
  },
  '/forms/{id}/submissions/{sid}': {
    get: op({ tag: leads, id: 'getLead', scope: 'forms:read', summary: 'Get a lead', params: [id, sid], data: lead }),
    patch: op({
      tag: leads, id: 'updateLead', scope: 'forms:manage', summary: 'Edit a lead', params: [id, sid], data: lead,
      description:
        '`answers` merges field id to value (`null` removes one). It does **not** change the contact; use `PATCH /contacts/{id}` for that. `action`: `spam` marks it (with `block_number: true` to block the sender), `release` processes a held lead, `retry` re-runs failed follow-up steps. `release` and `retry` can message the lead.',
      body: obj({ answers: obj(), action: { type: 'string', enum: ['spam', 'release', 'retry'] }, block_number: bool }),
      examples: {
        edit: { summary: 'Correct an answer', value: { answers: { name: 'Ada Obi' } } },
        spam: { summary: 'Mark as spam and block', value: { action: 'spam', block_number: true } },
      },
      errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'NotFound', 'RateLimited'],
    }),
    delete: op({ tag: leads, id: 'deleteLead', scope: 'forms:manage', summary: 'Delete a lead', params: [id, sid], data: obj({ deleted: bool }), description: 'The contact stays.' }),
  },
  '/forms/{id}/submissions/bulk': {
    delete: op({
      tag: leads, id: 'bulkDeleteLeads', scope: 'forms:manage', summary: 'Bulk delete leads', params: [id], data: ref('BulkReply'),
      description: 'Up to 500. The contacts stay.', body: obj({ ids: arr(uuid) }, ['ids']), example: { ids: ['2f6a…', '9c1d…'] },
    }),
  },
  '/forms/{id}/submissions/release': {
    post: op({
      tag: leads, id: 'releaseHeldLeads', scope: 'forms:manage', summary: 'Release held leads', params: [id],
      data: obj({ released: int, still_held: int, reason: { type: ['string', 'null'] } }),
      description: 'Accepts leads held over the plan quota, oldest first, as far as the plan has room, and runs their follow-up.',
    }),
  },
}
