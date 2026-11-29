import { describe, expect, it } from 'vitest'

import { domainOf, domainsFor, isFollowUp, linkFor } from './tool-groups'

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

describe('sticky routing (follow-ups keep their context)', () => {
  const recent = { texts: ['create a form called Contact form', 'created it as a draft'], toolNames: ['list_forms', 'create_form'] }

  it('the incident: "publish" on the contacts page, after a forms conversation, still loads forms tools', () => {
    for (const msg of ['publish', 'do it now', '1']) {
      expect([...domainsFor(msg, '/contacts', recent)]).toContain('forms')
    }
  })

  it('"publish" alone implies the areas that can be published', () => {
    const d = domainsFor('publish it', null)
    expect([...d]).toEqual(expect.arrayContaining(['forms', 'flows', 'automations']))
  })

  it('tools already used keep their area loaded for later messages', () => {
    expect([...domainsFor('what else can you do for me please today', null, { texts: [], toolNames: ['create_form'] })]).toContain('forms')
  })

  it('a short follow-up inherits what the last messages were about', () => {
    expect([...domainsFor('yes', null, { texts: ['set up an ai agent for my shop'], toolNames: [] })]).toContain('ai')
  })

  it('a fresh unrelated chat is not widened', () => {
    expect([...domainsFor('hello', '/contacts', { texts: [], toolNames: [] })]).toEqual(['contacts'])
    expect([...domainsFor('hello', null, { texts: [], toolNames: [] })].sort()).toEqual(['contacts', 'inbox'])
  })

  it('long messages do not inherit old topics from text', () => {
    const d = domainsFor('please tell me about the price of whatsapp messages in nigeria today', null, { texts: ['create a form'], toolNames: [] })
    expect([...d]).not.toContain('forms')
  })

  it('isFollowUp is about length', () => {
    expect(isFollowUp('1')).toBe(true)
    expect(isFollowUp('do it now')).toBe(true)
    expect(isFollowUp('create a lead capture form for my shop')).toBe(false)
  })
})
