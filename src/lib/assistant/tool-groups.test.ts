import { describe, expect, it } from 'vitest'

import { domainOf, domainsFor, linkFor } from './tool-groups'

describe('domainOf', () => {
  it('groups real tool names', () => {
    expect(domainOf('create_form')).toBe('forms')
    expect(domainOf('list_form_submissions')).toBe('forms')
    expect(domainOf('create_ai_agent')).toBe('ai')
    expect(domainOf('update_automation')).toBe('automations')
    expect(domainOf('set_flow_status')).toBe('flows')
    expect(domainOf('create_deal')).toBe('pipelines')
    expect(domainOf('send_broadcast')).toBe('broadcasts')
    expect(domainOf('list_messages')).toBe('inbox')
    expect(domainOf('create_tag')).toBe('contacts')
    expect(domainOf('create_invitation')).toBe('workspace')
    expect(domainOf('update_member_role')).toBe('workspace')
    expect(domainOf('create_table_row')).toBe('data')
  })
  it('keeps core tools out of any domain', () => {
    for (const n of ['whoami', 'get_workspace', 'get_plan']) expect(domainOf(n)).toBeNull()
  })
})

describe('domainsFor', () => {
  it('reads the message and the page', () => {
    expect([...domainsFor('create a lead capture form')]).toContain('forms')
    expect([...domainsFor('invite sarah as an agent')]).toContain('workspace')
    expect([...domainsFor('hi', '/pipelines')]).toContain('pipelines')
  })
  it('falls back to the common ones', () => {
    expect([...domainsFor('hello')].sort()).toEqual(['contacts', 'inbox'])
  })
})

describe('linkFor', () => {
  it('links created items', () => {
    expect(linkFor('create_form', { data: { id: 'f1' } })).toBe('/forms/f1')
    expect(linkFor('create_flow', { data: { id: 'x' } })).toBe('/flows/x')
    expect(linkFor('list_contacts', {})).toBeNull()
  })
})
