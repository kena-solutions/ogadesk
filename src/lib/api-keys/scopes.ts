// ============================================================
// API key scopes - pure, unit-testable, no I/O.
//
// Authorization for the public API is *scopes-only*: a key's
// capabilities are defined entirely by the scopes granted to it at
// creation, independent of the role of the user who minted it. (We
// still gate *key creation* at admin+, so only trusted members can
// hand out capabilities - see the management routes.)
//
// A scope is `<resource>:<action>`. Endpoints declare the single
// scope they require; `requireApiKey(request, scope)` enforces it.
// Adding a capability = one entry here + the endpoint that checks
// it. No migration needed (the DB stores scopes as a free `text[]`).
// ============================================================

export const API_SCOPES = [
  'messages:send',
  'messages:read',
  'contacts:read',
  'contacts:write',
  'contacts:delete',
  'conversations:read',
  'conversations:write',
  'broadcasts:send',
  'webhooks:manage',
  'templates:read',
  'templates:write',
  'pipelines:read',
  'pipelines:write',
  'automations:read',
  'automations:write',
  'flows:read',
  'flows:write',
  'fields:read',
  'fields:write',
  'tables:read',
  'tables:write',
  'segments:read',
  'segments:write',
  'forms:read',
  'forms:write',
  'forms:manage',
  'otp:send',
  'otp:verify',
  'keys:manage',
  'ai:read',
  'ai:write',
  'workspace:read',
  'workspace:manage',
  'workspaces:manage',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

/** Human-readable descriptions, surfaced in the key-creation UI. */
export const SCOPE_DESCRIPTIONS: Record<ApiScope, string> = {
  'messages:send': 'Send WhatsApp messages',
  'messages:read': 'Read messages and their delivery status',
  'contacts:read': 'List and read contacts',
  'contacts:write': 'Create and update contacts',
  'contacts:delete': 'Permanently delete contacts, with their conversations and messages (not part of any preset)',
  'conversations:read': 'List and read conversations',
  'conversations:write': 'Assign, close and reopen conversations',
  'broadcasts:send': 'Launch broadcast campaigns',
  'webhooks:manage': 'Register and manage outbound event webhooks',
  'templates:read': 'List message templates and their approval status',
  'templates:write': 'Create message templates and submit them to Meta for approval',
  'pipelines:read': 'Read pipelines, stages and deals',
  'pipelines:write': 'Create and edit pipelines, stages and deals',
  'automations:read': 'Read automations and their steps',
  'automations:write': 'Create, edit, activate and delete automations',
  'flows:read': 'Read chatbot flows and their nodes',
  'flows:write': 'Create, edit, activate and delete chatbot flows',
  'fields:read': 'Read custom contact field definitions',
  'fields:write': 'Create, edit, reorder and delete custom contact fields',
  'tables:read': 'Read custom tables and their rows',
  'tables:write': 'Create and edit custom tables and add, edit or delete their rows',
  'segments:read': 'Read segments and the contacts that match them',
  'segments:write': 'Create, edit and delete segments',
  'forms:read': 'List forms and read their submissions',
  'forms:write': 'Submit leads to a form from your own server',
  'forms:manage': 'Create, edit, publish and archive forms and support buttons',
  'otp:send': 'Send verification codes over WhatsApp',
  'otp:verify': 'Check verification codes and read verification status',
  'keys:manage': 'Create and revoke API keys (a key can never grant more than it has itself)',
  'ai:read': 'Read AI agents, their knowledge sources, connected tools and AI usage',
  'ai:write': 'Create and edit AI agents and their knowledge, and choose the agent for a conversation',
  'workspace:read': 'Read this workspace, its team and pending invitations',
  'workspace:manage': 'Rename this workspace, invite people and change or remove members (never ownership)',
  'workspaces:manage': 'List the workspaces of the person who created the key and create new ones (only from Settings)',
};

/** Type-narrow an unknown value into a valid `ApiScope`. */
export function isApiScope(value: unknown): value is ApiScope {
  return (
    typeof value === 'string' &&
    (API_SCOPES as readonly string[]).includes(value)
  );
}

/**
 * Validate and de-duplicate a caller-supplied scope list. Returns
 * the cleaned list, or `null` if any entry is not a known scope
 * (callers turn that into a 400). An empty input is valid - it
 * yields a key that authenticates but can't do anything beyond the
 * scope-free endpoints (e.g. `GET /api/v1/me`).
 */
export function normalizeScopes(input: unknown): ApiScope[] | null {
  if (!Array.isArray(input)) return null;
  const out: ApiScope[] = [];
  for (const entry of input) {
    if (!isApiScope(entry)) return null;
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}

/**
 * True iff `granted` contains `required`. The single source of
 * truth for "is this key allowed to do X?" - both `requireApiKey`
 * and any future inline check should call this rather than poking
 * at the array directly.
 */
export function hasScope(
  granted: readonly string[],
  required: ApiScope
): boolean {
  return granted.includes(required);
}
