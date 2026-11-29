import { describe, expect, it } from 'vitest'

import { classifyTool, describeCall, redactArgs } from './risk'

describe('classifyTool', () => {
  it('lets reads and draft creation run on their own', () => {
    for (const n of ['list_contacts', 'get_workspace', 'create_form', 'create_ai_agent', 'create_automation', 'create_flow', 'create_pipeline', 'update_contact']) {
      expect(classifyTool(n, {})).toBe('safe')
    }
  })

  it('waits for approval on anything outward-facing, access-related or destructive', () => {
    for (const n of ['send_message', 'send_broadcast', 'create_invitation', 'update_member_role', 'remove_member', 'update_workspace', 'create_api_key', 'delete_flow', 'delete_ai_agent', 'archive_form', 'revoke_invitation', 'import_contacts']) {
      expect(classifyTool(n, {})).toBe('confirm')
    }
  })

  it('confirms switching something live, not editing it', () => {
    expect(classifyTool('update_automation', { id: 'a', is_active: true })).toBe('confirm')
    expect(classifyTool('update_automation', { id: 'a', name: 'x' })).toBe('safe')
    expect(classifyTool('update_automation', { id: 'a', is_active: false })).toBe('safe')
    expect(classifyTool('set_flow_status', { id: 'f', status: 'active' })).toBe('confirm')
    expect(classifyTool('set_flow_status', { id: 'f', status: 'draft' })).toBe('safe')
  })
})

describe('AI agents that answer customers', () => {
  it('turning auto-reply on needs approval; editing the prompt does not', () => {
    expect(classifyTool('update_ai_agent', { id: 'a', auto_reply_enabled: true })).toBe('confirm')
    expect(classifyTool('create_ai_agent', { name: 'Shop', auto_reply_enabled: true })).toBe('confirm')
    expect(classifyTool('update_ai_agent', { id: 'a', system_prompt: 'Be kind' })).toBe('safe')
    expect(classifyTool('create_ai_agent', { name: 'Shop' })).toBe('safe')
  })
})

describe('describeCall / redactArgs', () => {
  it('describes a call in plain words with its label', () => {
    expect(describeCall('create_invitation', { email: 'a@b.co' })).toBe('Invite a teammate: a@b.co')
    expect(describeCall('delete_flow', {})).toContain('Delete')
  })

  it('redacts secrets and truncates long values', () => {
    const out = redactArgs({ name: 'x', api_key: 'wacrm_live_abc', nested: { token: 't', ok: 1 }, long: 'y'.repeat(600) }) as Record<string, unknown>
    expect(out.api_key).toBe('[redacted]')
    expect((out.nested as Record<string, unknown>).token).toBe('[redacted]')
    expect((out.nested as Record<string, unknown>).ok).toBe(1)
    expect((out.long as string).length).toBeLessThan(510)
  })
})
