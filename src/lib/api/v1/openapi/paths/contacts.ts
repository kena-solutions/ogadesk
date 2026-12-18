import type { PathItems } from '../types'
import { arr, bool, idParam, int, obj, op, query, ref, str, uuid } from './shared'

const tag = 'Contacts'
const contact = ref('Contact')
const id = idParam('id', 'Contact id.')
const filter = ref('Filter')

export const contactPaths: PathItems = {
  '/contacts': {
    get: op({
      tag, id: 'listContacts', scope: 'contacts:read', summary: 'List contacts', description: 'Newest first.', page: true, data: contact,
      params: [query('search', 'Matches name or phone.'), query('tag', 'A tag id.', uuid)],
    }),
    post: op({
      tag, id: 'createContact', scope: 'contacts:write', summary: 'Create a contact', status: '201', data: contact,
      description:
        'Find-or-create by `phone`, or by `email` when no phone is sent. A new contact returns `201`; an existing one returns `200`, keeps its name, email and company, and gains the `tags` you send.',
      body: ref('ContactWrite'),
      example: { phone: '+2348012345678', name: 'Ada Obi', email: 'ada@example.com', tags: ['vip'], custom_fields: { plan: 'Gold' } },
      errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited'],
    }),
  },
  '/contacts/{id}': {
    get: op({ tag, id: 'getContact', scope: 'contacts:read', summary: 'Get a contact', params: [id], data: contact }),
    patch: op({
      tag, id: 'updateContact', scope: 'contacts:write', summary: 'Edit a contact', params: [id], body: ref('ContactWrite'), data: contact,
      description:
        'Only the fields you send change; `null` clears `name`, `email` or `company`. `tags` **replaces** the contact’s tags. `blocked: true` stops every message to them. A phone already used by another contact returns `409 phone_in_use`.',
      example: { company: 'Acme', tags: ['vip', 'lagos'], custom_fields: { plan: 'Gold', renewal: '2027-01-31' } },
      errors: ['BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'Conflict', 'RateLimited'],
    }),
    delete: op({
      tag, id: 'deleteContact', scope: 'contacts:delete', summary: 'Delete a contact', params: [id], data: obj({ deleted: bool }),
      description: '**Permanent.** The contact’s conversations and messages are deleted with them. `contacts:delete` is not in any access preset: tick it on the key.',
    }),
  },
  '/contacts/import': {
    post: op({
      tag, id: 'importContacts', scope: 'contacts:write', summary: 'Bulk create contacts', data: ref('ImportReply'),
      description:
        'Up to 500 per call, from a `contacts` list or a `csv` string (send exactly one). Existing contacts keep their name, email and company and only gain tags and custom field values. `dry_run: true` validates without writing.',
      body: obj({ contacts: arr(ref('ContactWrite')), csv: str, tags: arr(str), dry_run: bool }),
      examples: {
        list: { summary: 'A list', value: { contacts: [{ phone: '+2348012345678', name: 'Ada', tags: ['vip'] }, { phone: '+2348098765432', name: 'Tunde' }], tags: ['spring-promo'] } },
        csv: { summary: 'CSV text', value: { csv: 'phone,name,plan\n+2348012345678,Ada,Gold', dry_run: true } },
      },
    }),
  },
  '/contacts/bulk': {
    patch: op({
      tag, id: 'bulkUpdateContacts', scope: 'contacts:write', summary: 'Bulk edit contacts', data: ref('BulkReply'),
      description:
        'Up to 500. Send `contacts` (each with its own `id` and changes), or `ids` with one `changes` object for all of them. Each item reports its own result, so one failure does not stop the rest. Fields behave as in `PATCH /contacts/{id}`.',
      body: obj({ contacts: arr({ allOf: [obj({ id: uuid }, ['id']), ref('ContactWrite')] }), ids: arr(uuid), changes: ref('ContactWrite') }),
      examples: {
        each: { summary: 'Different changes', value: { contacts: [{ id: '2f6a…', name: 'Ada Obi' }, { id: '9c1d…', custom_fields: { plan: 'Silver' } }] } },
        same: { summary: 'Same change for all', value: { ids: ['2f6a…', '9c1d…'], changes: { company: 'Acme', tags: ['renewal'] } } },
      },
    }),
    delete: op({
      tag, id: 'bulkDeleteContacts', scope: 'contacts:delete', summary: 'Bulk delete contacts', data: ref('BulkReply'),
      description: '**Permanent**, with their conversations and messages. Up to 500 explicit `ids`; there is no delete-by-filter.',
      body: obj({ ids: arr(uuid) }, ['ids']),
      example: { ids: ['2f6a…', '9c1d…'] },
    }),
  },
  '/contacts/filter': {
    post: op({
      tag, id: 'filterContacts', scope: 'contacts:read', summary: 'Find contacts with a filter', data: obj(),
      description: 'Ad hoc filtering without saving a segment. `count_only: true` returns just the total. See **Custom fields and filters** in the introduction.',
      body: obj({ filter, search: str, limit: int, offset: int, count_only: bool }, ['filter']),
      example: { filter: { version: 1, op: 'and', rules: [{ field: 'company', operator: 'contains', value: 'Acme' }] }, limit: 50 },
      errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited'],
    }),
  },
}
