// Tags, custom tables, segments, broadcasts, pipelines, deals, automations, flows, team and keys.
import type { OpenApiObject, PathItems } from '../types'
import { arr, bool, idParam, int, obj, op, query, ref, str, uuid } from './shared'

const id = (what: string) => idParam('id', `${what} id.`)
const tableId = { name: 'id', in: 'path', required: true, description: 'Table id or key.', schema: str }
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
const offset = [query('limit', 'How many rows.', int), query('offset', 'Rows to skip.', int)]
const column = obj({ name: str, type: str, options: obj(), required: bool }, ['name', 'type'])
const stages = arr(obj({ name: str, color, outcome: { type: ['string', 'null'], enum: ['won', 'lost', null] } }, ['name']))
const automation = obj({ name: str, description: str, trigger_type: str, trigger_config: obj(), steps: arr(obj()), is_active: bool })
const flow = obj({ name: str, description: str, trigger_type: str, trigger_config: obj(), entry_node_id: str, nodes: arr(obj()), fallback_policy: obj() })

export const morePaths: PathItems = {
  '/tags': {
    get: op({ tag: 'Tags', id: 'listTags', scope: 'contacts:read', summary: 'List tags', data: arr(ref('Tag')) }),
    post: op({ tag: 'Tags', id: 'createTag', scope: 'contacts:write', summary: 'Create a tag', status: '201', body: obj({ name: str, color }, ['name']), example: { name: 'vip', color: '#3b82f6' }, data: ref('Tag'), description: 'An existing tag with the same name is returned with `200`.' }),
  },
  '/tags/{id}': {
    patch: op({ tag: 'Tags', id: 'updateTag', scope: 'contacts:write', summary: 'Rename or recolour a tag', params: [id('Tag')], body: obj({ name: str, color }), data: ref('Tag') }),
    delete: op({ tag: 'Tags', id: 'deleteTag', scope: 'contacts:write', summary: 'Delete a tag', params: [id('Tag')], description: 'It is removed from every contact.' }),
  },
  '/tables': {
    get: op({ tag: 'Custom tables', id: 'listTables', scope: 'tables:read', summary: 'List tables', data: arr(obj()) }),
    post: op({ tag: 'Custom tables', id: 'createTable', scope: 'tables:write', summary: 'Create a table', status: '201', body: obj({ name: str, columns: arr(column), label_field_key: str }, ['name']), example: { name: 'Orders', columns: [{ name: 'Reference', type: 'text' }, { name: 'Total', type: 'number' }], label_field_key: 'reference' } }),
  },
  '/tables/{id}': {
    get: op({ tag: 'Custom tables', id: 'getTable', scope: 'tables:read', summary: 'Get a table', params: [tableId] }),
    patch: op({ tag: 'Custom tables', id: 'updateTable', scope: 'tables:write', summary: 'Edit a table', params: [tableId], body: obj() }),
    delete: op({ tag: 'Custom tables', id: 'deleteTable', scope: 'tables:write', summary: 'Delete a table', params: [tableId], description: 'Refused while a reference field points at it.' }),
  },
  '/tables/{id}/records': {
    get: op({ tag: 'Custom tables', id: 'listRows', scope: 'tables:read', summary: 'List rows', params: [tableId, query('search', 'Text to find.'), ...offset] }),
    post: op({ tag: 'Custom tables', id: 'createRow', scope: 'tables:write', summary: 'Add a row', status: '201', params: [tableId], body: obj({ values: obj() }, ['values']), example: { values: { reference: 'A123', total: 15000 } } }),
  },
  '/tables/{id}/records/{recordId}': {
    patch: op({ tag: 'Custom tables', id: 'updateRow', scope: 'tables:write', summary: 'Edit a row', params: [tableId, idParam('recordId', 'Row id.')], body: obj({ values: obj() }) }),
    delete: op({ tag: 'Custom tables', id: 'deleteRow', scope: 'tables:write', summary: 'Delete a row', params: [tableId, idParam('recordId', 'Row id.')] }),
  },
  '/segments': {
    get: op({ tag: 'Segments', id: 'listSegments', scope: 'segments:read', summary: 'List segments', data: arr(obj()) }),
    post: op({ tag: 'Segments', id: 'createSegment', scope: 'segments:write', summary: 'Create a segment', status: '201', body: obj({ name: str, filter: ref('Filter') }, ['name', 'filter']), example: { name: 'Gold members', filter: { version: 1, op: 'and', rules: [{ field: 'tags', operator: 'has_any', value: ['2f6a…'] }] } } }),
  },
  '/segments/{id}': {
    get: op({ tag: 'Segments', id: 'getSegment', scope: 'segments:read', summary: 'Get a segment', params: [id('Segment')] }),
    patch: op({ tag: 'Segments', id: 'updateSegment', scope: 'segments:write', summary: 'Edit a segment', params: [id('Segment')], body: obj({ name: str, filter: ref('Filter') }) }),
    delete: op({ tag: 'Segments', id: 'deleteSegment', scope: 'segments:write', summary: 'Delete a segment', params: [id('Segment')] }),
  },
  '/segments/{id}/contacts': {
    get: op({ tag: 'Segments', id: 'listSegmentContacts', scope: 'segments:read', summary: 'Contacts in a segment', params: [id('Segment'), ...offset], description: 'Evaluated now; includes `total`.' }),
  },
  '/broadcasts': {
    get: op({ tag: 'Broadcasts', id: 'listBroadcasts', scope: 'broadcasts:send', summary: 'List broadcasts', page: true }),
    post: op({
      tag: 'Broadcasts', id: 'createBroadcast', scope: 'broadcasts:send', summary: 'Send a broadcast', status: '202',
      description: 'A template to up to 1000 recipients. Give `recipients`, or `segment_id` / `filter`. Sending happens in the background: poll `GET /broadcasts/{id}`.',
      body: obj({ name: str, template_name: str, template_language: str, recipients: arr(obj({ to: str, params: arr(str) }, ['to'])), segment_id: uuid, filter: ref('Filter'), params: arr(str), from: str }, ['template_name']),
      example: { name: 'July promo', template_name: 'promo_july', template_language: 'en_US', recipients: [{ to: '+2348012345678', params: ['Ada'] }] },
      errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited'],
    }),
  },
  '/broadcasts/{id}': {
    get: op({ tag: 'Broadcasts', id: 'getBroadcast', scope: 'broadcasts:send', summary: 'Broadcast status and counts', params: [id('Broadcast')] }),
  },
  '/pipelines': {
    get: op({ tag: 'Pipelines and deals', id: 'listPipelines', scope: 'pipelines:read', summary: 'List pipelines', data: arr(obj()) }),
    post: op({ tag: 'Pipelines and deals', id: 'createPipeline', scope: 'pipelines:write', summary: 'Create a pipeline', status: '201', body: obj({ name: str, stages }, ['name']), example: { name: 'Sales', stages: [{ name: 'New' }, { name: 'Won', outcome: 'won' }] } }),
  },
  '/pipelines/{id}': {
    get: op({ tag: 'Pipelines and deals', id: 'getPipeline', scope: 'pipelines:read', summary: 'Get a pipeline', params: [id('Pipeline')] }),
    patch: op({ tag: 'Pipelines and deals', id: 'updatePipeline', scope: 'pipelines:write', summary: 'Edit a pipeline', params: [id('Pipeline')], body: obj({ name: str, stages }) }),
    delete: op({ tag: 'Pipelines and deals', id: 'deletePipeline', scope: 'pipelines:write', summary: 'Delete a pipeline', params: [id('Pipeline')] }),
  },
  '/deals': {
    get: op({ tag: 'Pipelines and deals', id: 'listDeals', scope: 'pipelines:read', summary: 'List deals', page: true, params: [query('pipeline_id', 'Filter.', uuid), query('stage_id', 'Filter.', uuid), query('contact_id', 'Filter.', uuid), query('status', 'open, won or lost.')] }),
    post: op({ tag: 'Pipelines and deals', id: 'createDeal', scope: 'pipelines:write', summary: 'Create a deal', status: '201', body: obj({ title: str, pipeline_id: uuid, stage_id: uuid, contact_id: uuid, value: { type: 'number' }, priority: str, notes: str, expected_close_date: str, conversation_id: uuid }, ['title', 'pipeline_id', 'stage_id', 'contact_id']) }),
  },
  '/deals/{id}': {
    get: op({ tag: 'Pipelines and deals', id: 'getDeal', scope: 'pipelines:read', summary: 'Get a deal', params: [id('Deal')] }),
    patch: op({ tag: 'Pipelines and deals', id: 'updateDeal', scope: 'pipelines:write', summary: 'Edit or move a deal', params: [id('Deal')], body: obj({ title: str, value: { type: 'number' }, status: { type: 'string', enum: ['open', 'won', 'lost'] }, stage_id: uuid, priority: str, notes: str, expected_close_date: str }) }),
  },
  '/automations': {
    get: op({ tag: 'Automations and flows', id: 'listAutomations', scope: 'automations:read', summary: 'List automations', page: true }),
    post: op({ tag: 'Automations and flows', id: 'createAutomation', scope: 'automations:write', summary: 'Create an automation', status: '201', body: automation, description: 'A draft unless `is_active` is true. `activation_issues` lists what is missing.' }),
  },
  '/automations/{id}': {
    get: op({ tag: 'Automations and flows', id: 'getAutomation', scope: 'automations:read', summary: 'Get an automation', params: [id('Automation')] }),
    patch: op({ tag: 'Automations and flows', id: 'updateAutomation', scope: 'automations:write', summary: 'Edit, turn on or off', params: [id('Automation')], body: automation }),
    delete: op({ tag: 'Automations and flows', id: 'deleteAutomation', scope: 'automations:write', summary: 'Delete an automation', params: [id('Automation')] }),
  },
  '/automations/options': {
    get: op({ tag: 'Automations and flows', id: 'listAutomationOptions', scope: 'automations:read', summary: 'List what automations can use', description: 'Tags, team, pipelines, templates, senders, numbers, segments, forms, AI agents and custom fields, with their ids.' }),
  },
  '/automations/validate': {
    post: op({ tag: 'Automations and flows', id: 'validateAutomation', scope: 'automations:read', summary: 'Check an automation without saving', body: automation }),
  },
  '/flows': {
    get: op({ tag: 'Automations and flows', id: 'listFlows', scope: 'flows:read', summary: 'List chatbot flows', page: true }),
    post: op({ tag: 'Automations and flows', id: 'createFlow', scope: 'flows:write', summary: 'Create a draft flow', status: '201', body: flow }),
  },
  '/flows/{id}': {
    get: op({ tag: 'Automations and flows', id: 'getFlow', scope: 'flows:read', summary: 'Get a flow', params: [id('Flow')] }),
    put: op({ tag: 'Automations and flows', id: 'replaceFlow', scope: 'flows:write', summary: 'Replace a flow', params: [id('Flow')], body: flow }),
    delete: op({ tag: 'Automations and flows', id: 'deleteFlow', scope: 'flows:write', summary: 'Delete a flow', params: [id('Flow')], description: 'Cancels its running sessions. Cannot be undone.' }),
  },
  '/flows/{id}/status': {
    post: op({ tag: 'Automations and flows', id: 'setFlowStatus', scope: 'flows:write', summary: 'Publish, unpublish or archive', params: [id('Flow')], body: obj({ status: { type: 'string', enum: ['draft', 'active', 'archived'] } }, ['status']) }),
  },
  '/flows/validate': {
    post: op({ tag: 'Automations and flows', id: 'validateFlow', scope: 'flows:read', summary: 'Check a flow without saving', body: flow }),
  },
  '/templates/{id}': {
    get: op({ tag: 'Templates', id: 'getTemplate', scope: 'templates:read', summary: 'Get a template', params: [id('Template')], data: ref('Template') }),
    delete: op({ tag: 'Templates', id: 'deleteTemplate', scope: 'templates:write', summary: 'Delete a template', params: [id('Template')] }),
  },
  '/team': {
    get: op({ tag: 'Workspace', id: 'listTeam', scope: 'workspace:read', summary: 'List team members' }),
  },
  '/team/{id}': {
    patch: op({ tag: 'Workspace', id: 'updateMember', scope: 'workspace:manage', summary: 'Change a member’s role', params: [idParam('id', 'User id.')], body: obj({ role: { type: 'string', enum: ['admin', 'agent', 'viewer'] } }, ['role']) }),
    delete: op({ tag: 'Workspace', id: 'removeMember', scope: 'workspace:manage', summary: 'Remove a member', params: [idParam('id', 'User id.')] }),
  },
  '/api-keys': {
    get: op({ tag: 'API keys', id: 'listApiKeys', scope: 'keys:manage', summary: 'List API keys', page: true }),
    post: op({ tag: 'API keys', id: 'createApiKey', scope: 'keys:manage', summary: 'Create an API key', status: '201', body: obj({ name: str, scopes: arr(str), expires_in_days: int }, ['name', 'scopes']), description: 'A key can never grant more than it has itself. The secret is returned once.', errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited'] }),
  },
  '/api-keys/{id}': {
    delete: op({ tag: 'API keys', id: 'revokeApiKey', scope: 'keys:manage', summary: 'Revoke an API key', params: [id('Key')] }),
  },
} satisfies Record<string, OpenApiObject>
