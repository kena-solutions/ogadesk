import type { PathItems } from '../types'
import { arr, bool, idParam, obj, op, query, ref, str, uuid } from './shared'

const tag = 'Custom fields'
const field = ref('CustomField')
const id = idParam('id', 'Field id.')
const write = ref('CustomFieldWrite')
const patch = ref('CustomFieldPatch')
const limitErrors = ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'Conflict', 'RateLimited']

export const customFieldPaths: PathItems = {
  '/custom-fields': {
    get: op({
      tag, id: 'listCustomFields', scope: 'fields:read', summary: 'List custom fields', data: arr(field),
      params: [query('include_archived', '`true` also lists archived fields.', str)],
    }),
    post: op({
      tag, id: 'createCustomField', scope: 'fields:write', summary: 'Create a custom field', status: '201', data: field, body: write,
      description: 'The `key` (made from the name unless you send one) is what contact `custom_fields` use. The type cannot change later.',
      example: { name: 'Plan', type: 'enum', options: { options: ['Gold', 'Silver'] }, show_in_table: true },
      errors: limitErrors,
    }),
  },
  '/custom-fields/{id}': {
    get: op({ tag, id: 'getCustomField', scope: 'fields:read', summary: 'Get a custom field', params: [id], data: field }),
    patch: op({
      tag, id: 'updateCustomField', scope: 'fields:write', summary: 'Edit a custom field', params: [id], data: field, body: patch,
      description: 'Send only what changes. `archived: true` hides the field and keeps its values; `false` restores it.',
      example: { name: 'Membership plan', options: { options: ['Gold', 'Silver', 'Bronze'] } },
    }),
    delete: op({
      tag, id: 'deleteCustomField', scope: 'fields:write', summary: 'Delete a custom field',
      params: [id, query('purge', '`true` erases the field and every stored value.')],
      data: obj({ archived: bool, forms: arr(str) }),
      description: 'A field that holds values, or that a form asks, is archived instead of deleted unless `purge=true`. `forms` names the forms that asked it.',
    }),
  },
  '/custom-fields/bulk': {
    post: op({
      tag, id: 'bulkCreateCustomFields', scope: 'fields:write', summary: 'Bulk create custom fields', data: ref('BulkReply'), body: obj({ fields: arr(write) }, ['fields']),
      description: 'Up to 100. Each item reports its own result.',
      example: { fields: [{ name: 'Plan', type: 'enum', options: { options: ['Gold', 'Silver'] } }, { name: 'Renewal', type: 'date' }] },
    }),
    patch: op({
      tag, id: 'bulkUpdateCustomFields', scope: 'fields:write', summary: 'Bulk edit custom fields', data: ref('BulkReply'),
      body: obj({ fields: arr({ allOf: [obj({ id: uuid }, ['id']), patch] }) }, ['fields']),
      description: 'Up to 100.',
      example: { fields: [{ id: '2f6a…', show_in_table: true }, { id: '9c1d…', archived: true }] },
    }),
    delete: op({
      tag, id: 'bulkDeleteCustomFields', scope: 'fields:write', summary: 'Bulk delete custom fields', data: ref('BulkReply'),
      body: obj({ ids: arr(uuid), purge: bool }, ['ids']),
      description: 'Up to 100. Each result is `deleted` or `archived`, as for a single delete.',
      example: { ids: ['2f6a…', '9c1d…'], purge: false },
    }),
  },
}
