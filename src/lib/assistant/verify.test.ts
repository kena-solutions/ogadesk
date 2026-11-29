import { describe, expect, it, vi } from 'vitest'

import { hasVerifier, verifyCall, type Reader } from './verify'

const reader = (map: Record<string, { isError?: boolean; json?: unknown }>): Reader =>
  vi.fn(async (tool) => ({ isError: map[tool]?.isError ?? false, json: map[tool]?.json ?? null }))

describe('verifyCall', () => {
  it('create_form: reads the new form back by id and checks the name', async () => {
    const read = reader({ get_form: { json: { data: { id: 'f1', name: 'Contact form', status: 'draft' } } } })
    expect(await verifyCall('create_form', { name: 'Contact form' }, { data: { id: 'f1' } }, read)).toMatchObject({ ok: true })
    expect(read).toHaveBeenCalledWith('get_form', { form_id: 'f1' })
    expect(await verifyCall('create_form', { name: 'Other' }, { data: { id: 'f1' } }, read)).toMatchObject({ ok: false })
  })

  it('the incident: publishing is only verified when the form really is active', async () => {
    const live = reader({ get_form: { json: { data: { id: 'f1', name: 'x', status: 'active' } } } })
    expect(await verifyCall('update_form', { form_id: 'f1', status: 'active' }, {}, live)).toMatchObject({ ok: true })
    const stillDraft = reader({ get_form: { json: { data: { id: 'f1', name: 'x', status: 'draft' } } } })
    const v = await verifyCall('update_form', { form_id: 'f1', status: 'active' }, {}, stillDraft)
    expect(v).toMatchObject({ ok: false })
    expect(v?.note).toContain('status is "draft", expected "active"')
  })

  it('flows nest the item under flow, automations under automation', async () => {
    expect(await verifyCall('set_flow_status', { id: 'fl', status: 'active' }, {}, reader({ get_flow: { json: { data: { flow: { id: 'fl', status: 'active' }, nodes: [] } } } }))).toMatchObject({ ok: true })
    expect(await verifyCall('update_automation', { id: 'a', is_active: true }, {}, reader({ get_automation: { json: { data: { automation: { id: 'a', is_active: false } } } } }))).toMatchObject({ ok: false })
  })

  it('AI agent: auto-reply flag is checked', async () => {
    expect(await verifyCall('update_ai_agent', { id: 'g', auto_reply_enabled: true }, {}, reader({ get_ai_agent: { json: { data: { id: 'g', auto_reply_enabled: true } } } }))).toMatchObject({ ok: true })
  })

  it('deletes are verified by the item being gone', async () => {
    expect(await verifyCall('archive_form', { form_id: 'f1' }, {}, reader({ get_form: { isError: true } }))).toMatchObject({ ok: true })
    expect(await verifyCall('delete_flow', { id: 'x' }, {}, reader({ get_flow: { json: { data: { flow: { id: 'x' } } } } }))).toMatchObject({ ok: false })
  })

  it('invitations and members', async () => {
    expect(await verifyCall('create_invitation', {}, { data: { id: 'i1' } }, reader({ list_invitations: { json: { data: [{ id: 'i1' }] } } }))).toMatchObject({ ok: true })
    expect(await verifyCall('create_invitation', {}, { data: { id: 'i1' } }, reader({ list_invitations: { json: { data: [] } } }))).toMatchObject({ ok: false })
    expect(await verifyCall('update_member_role', { user_id: 'u', role: 'agent' }, {}, reader({ list_team_members: { json: { data: [{ user_id: 'u', role: 'agent' }] } } }))).toMatchObject({ ok: true })
    expect(await verifyCall('remove_member', { user_id: 'u' }, {}, reader({ list_team_members: { json: { data: [{ user_id: 'u', role: 'agent' }] } } }))).toMatchObject({ ok: false })
  })

  it('has no opinion about tools it does not know, and never fails a success because a check could not run', async () => {
    expect(await verifyCall('create_tag', { name: 'x' }, {}, reader({}))).toBeNull()
    expect(await verifyCall('update_form', { form_id: 'f1', status: 'active' }, {}, async () => { throw new Error('network') })).toBeNull()
    expect(hasVerifier('update_form')).toBe(true)
    expect(hasVerifier('create_tag')).toBe(false)
  })
})
