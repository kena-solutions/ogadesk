import { describe, expect, it } from 'vitest'
import { isFeatureEnabled, pipelineKindsFor } from './use-cases'

describe('isFeatureEnabled', () => {
  it('shows everything when no use case is picked', () => {
    expect(isFeatureEnabled('action.createDeal', [])).toBe(true)
    expect(isFeatureEnabled('action.createDeal', null)).toBe(true)
  })
  it('shows untagged features always', () => {
    expect(isFeatureEnabled(undefined, ['developer'])).toBe(true)
  })
  it('gates by the picked use cases', () => {
    expect(isFeatureEnabled('action.createDeal', ['support'])).toBe(false)
    expect(isFeatureEnabled('action.createDeal', ['support', 'sales'])).toBe(true)
    expect(isFeatureEnabled('action.createTicket', ['support'])).toBe(true)
    expect(isFeatureEnabled('nav.aiAgents', ['developer'])).toBe(false)
    expect(isFeatureEnabled('nav.forms', ['developer'])).toBe(true)
  })
})

describe('developer-only workspaces', () => {
  const dev = ['developer']
  it('hide the inbox, flows and conversation widgets', () => {
    for (const f of ['nav.inbox', 'nav.flows', 'widget.team', 'widget.activity', 'widget.kpis', 'tile.inbox', 'setup.generic', 'action.createFlow'] as const) {
      expect(isFeatureEnabled(f, dev)).toBe(false)
    }
    expect(isFeatureEnabled('setup.developer', dev)).toBe(true)
  })
  it('keep them when another use case or none is picked', () => {
    expect(isFeatureEnabled('nav.inbox', ['developer', 'support'])).toBe(true)
    expect(isFeatureEnabled('nav.flows', [])).toBe(true)
  })
})

describe('pipelineKindsFor', () => {
  it('filters by sales-only or support-only, otherwise all', () => {
    expect(pipelineKindsFor(['sales'])).toEqual(['sales'])
    expect(pipelineKindsFor(['support', 'developer'])).toEqual(['support'])
    expect(pipelineKindsFor(['sales', 'support'])).toBeNull()
    expect(pipelineKindsFor([])).toBeNull()
    expect(pipelineKindsFor(['marketing'])).toBeNull()
  })
})

describe('repeating email and SMS broadcasts', () => {
  it('shows for marketing and sales, without needing WhatsApp', () => {
    expect(isFeatureEnabled('action.recurringEmailCampaign', ['marketing'], ['email'])).toBe(true)
    expect(isFeatureEnabled('action.recurringSmsCampaign', ['sales'], ['web_chat'])).toBe(true)
    expect(isFeatureEnabled('action.recurringEmailCampaign', ['marketing'], ['whatsapp'])).toBe(false)
    expect(isFeatureEnabled('action.recurringSmsCampaign', ['developer'], ['email'])).toBe(false)
  })
})

describe('the SMS and Email dashboard cards', () => {
  it('show for every use case', () => {
    for (const useCase of ['developer', 'support', 'sales', 'marketing']) {
      expect(isFeatureEnabled('widget.sms', [useCase])).toBe(true)
      expect(isFeatureEnabled('widget.email', [useCase])).toBe(true)
    }
  })
  it('hides the email card without the email channel', () => {
    expect(isFeatureEnabled('widget.email', ['sales'], ['whatsapp'])).toBe(false)
    expect(isFeatureEnabled('widget.email', ['sales'], ['email'])).toBe(true)
  })
})

describe('the template field picker and the contact ID', () => {
  it('offers the picker to the workspaces with an inbox, on WhatsApp', () => {
    expect(isFeatureEnabled('action.templateFieldPicker', ['support'], ['whatsapp'])).toBe(true)
    expect(isFeatureEnabled('action.templateFieldPicker', ['developer'], ['whatsapp'])).toBe(false)
    expect(isFeatureEnabled('action.templateFieldPicker', ['sales'], ['email'])).toBe(false)
  })
  it('shows the contact ID to everyone', () => {
    expect(isFeatureEnabled('card.contactId', ['developer'])).toBe(true)
  })
})

describe('template API button in the editors', () => {
  it('shows for developer workspaces and those with no use case, not for others', () => {
    expect(isFeatureEnabled('action.templateApi', ['developer'])).toBe(true)
    expect(isFeatureEnabled('action.templateApi', ['developer', 'sales'])).toBe(true)
    expect(isFeatureEnabled('action.templateApi', undefined)).toBe(true)
    expect(isFeatureEnabled('action.templateApi', ['sales'])).toBe(false)
    expect(isFeatureEnabled('action.templateApi', ['support', 'marketing'])).toBe(false)
  })
})
