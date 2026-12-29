import { API_SCOPES, SCOPE_DESCRIPTIONS } from '@/lib/api-keys/scopes'
import { CRM_GUIDE, INTRODUCTION, MCP_GUIDE } from './guides'
import { paths } from './paths'
import { schemas } from './schemas'
import type { OpenApiObject } from './types'

/**
 * The OpenAPI 3.1 document for the public API, served at
 * GET /api/v1/openapi.json and rendered at /docs. Scopes and webhook events are
 * generated from the same constants the API enforces, so they cannot drift.
 */
export function buildOpenApiSpec(baseUrl: string): OpenApiObject {
  const scopeTable = [
    '## Scopes',
    '',
    'Grant a key only the scopes it needs.',
    '',
    '| Scope | Allows |',
    '| --- | --- |',
    ...API_SCOPES.map((s) => `| \`${s}\` | ${SCOPE_DESCRIPTIONS[s]} |`),
  ].join('\n')

  const errorResponse = (description: string) => ({
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  })

  return {
    openapi: '3.1.0',
    info: {
      title: 'OgaDesk API',
      version: '1.0.0',
      description: `${`${INTRODUCTION}\n\n${CRM_GUIDE}\n\n${MCP_GUIDE}`.replaceAll('{{BASE_URL}}', baseUrl)}\n\n${scopeTable}\n`,
      contact: { name: 'OgaDesk support', url: baseUrl },
    },
    servers: [{ url: `${baseUrl}/api/v1`, description: 'Production' }],
    security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
    tags: [
      { name: 'Account', description: 'Check that your key works, and see your plan and limits.' },
      { name: 'AI agents', description: 'AI agents that answer customers, their knowledge library and connected tools.' },
      { name: 'Workspace', description: 'Manage the workspace, its invitations and team, and (with workspaces:manage) your other workspaces.' },
      { name: 'Verifications', description: 'Send one-time codes over WhatsApp and check them (OTP).' },
      { name: 'Contacts', description: 'Create, edit and delete contacts, one at a time or in bulk.' },
      { name: 'Custom fields', description: 'Your own typed fields on contacts.' },
      { name: 'Tags', description: 'Labels on contacts.' },
      { name: 'Custom tables', description: 'Your own tables and their rows.' },
      { name: 'Segments', description: 'Saved, always up to date groups of contacts.' },
      { name: 'Forms', description: 'Lead forms, support buttons and website live chat widgets.' },
      { name: 'Leads', description: 'What people sent through your forms.' },
      { name: 'Conversations', description: 'WhatsApp chats and website live chats.' },
      { name: 'Broadcasts', description: 'One template to many recipients.' },
      { name: 'Pipelines and deals', description: 'Sales and support boards.' },
      { name: 'Automations and flows', description: 'Automations and chatbot flows.' },
      { name: 'API keys', description: 'Create and revoke keys.' },
      { name: 'Messages', description: 'Send WhatsApp messages and read their delivery status.' },
      { name: 'Templates', description: 'Message templates (required for business-initiated messages).' },
      { name: 'Webhooks', description: 'Be notified about messages and delivery changes.' },
    ],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'An OgaDesk API key (`ogadesk_live_…`) created in **Settings → API & MCP**.',
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'The same key, sent as an `X-API-Key` header instead of `Authorization: Bearer`.',
        },
      },
      schemas,
      responses: {
        BadRequest: errorResponse('Invalid input (`bad_request`).'),
        Unauthorized: errorResponse('Missing, malformed, unknown, revoked or expired key (`unauthorized`).'),
        PlanLimit: errorResponse('Your plan does not include this, or a limit is reached (`plan_limit`), or the monthly message allowance is used up (`quota_exceeded`).'),
        Forbidden: errorResponse('The key lacks the required scope (`forbidden`).'),
        NotFound: errorResponse('Not found in your workspace (`not_found`).'),
        Conflict: errorResponse('Already exists (`conflict`).'),
        RateLimited: {
          description: 'Rate limit exceeded (`rate_limited`). Retry after `Retry-After` seconds.',
          headers: {
            'Retry-After': { schema: { type: 'integer' }, description: 'Seconds to wait.' },
            'X-RateLimit-Limit': { schema: { type: 'integer' } },
            'X-RateLimit-Remaining': { schema: { type: 'integer' } },
            'X-RateLimit-Reset': { schema: { type: 'integer' }, description: 'Unix seconds when the window resets.' },
          },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
        MetaError: errorResponse('WhatsApp (Meta) rejected the request (`meta_error`). The message carries Meta\'s reason.'),
      },
    },
  }
}
