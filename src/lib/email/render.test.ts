import { describe, expect, it } from 'vitest'
import { renderEmail } from './render'

describe('renderEmail', () => {
  it('renders the unseen chat alert in every language, once and as a reminder', async () => {
    for (const l of ['en', 'fr', 'es', 'pt', 'ko', 'ar', 'hi', 'id', 'sw']) {
      const one = await renderEmail('chat_unseen', l, { name: 'Jide', contact: 'Ada', preview: 'Need help', count: 1, chatPath: '/inbox?c=1' })
      expect(one.subject).toContain('Ada')
      expect(one.html).toContain('Need help')
      expect(one.html).toContain('/inbox?c=1')
      expect(one.html).not.toMatch(/\{(count|contact|name|preview)/)
    }
    const many = await renderEmail('chat_unseen', 'en', { name: 'Jide', contact: '', preview: 'hi', count: 3, chatPath: '/inbox?c=1' })
    expect(many.html).toContain('A visitor sent 3 messages')
  })

  it('renders the welcome email for the first picked use case, listing the rest', async () => {
    const r = await renderEmail('welcome', 'en', { name: 'Jane', useCases: ['sales', 'developer'] })
    expect(r.subject).toBe('Welcome to OgaDesk')
    expect(r.html).toContain('Welcome to OgaDesk, Jane')
    expect(r.html).toContain('Open the API docs') // developer outranks sales for the call to action
    expect(r.html).toContain('/docs')
    expect(r.text).toContain('Sales: Add your contacts')
    expect(r.text).toContain('Developer API: Connect a number')
  })

  it('falls back to a support welcome when no use case was picked', async () => {
    const r = await renderEmail('welcome', 'en', { name: '', useCases: [] })
    expect(r.html).toContain('Connect WhatsApp')
    expect(r.html).toContain('Welcome to OgaDesk, there')
  })

  it("speaks the recipient's language and falls back to English for unknown ones", async () => {
    expect((await renderEmail('welcome', 'fr', { name: 'Jane', useCases: ['developer'] })).subject).toBe('Bienvenue sur OgaDesk')
    expect((await renderEmail('welcome', 'ko', { name: 'Jane', useCases: [] })).subject).toContain('OgaDesk')
    expect((await renderEmail('welcome', 'xx', { name: 'Jane', useCases: [] })).subject).toBe('Welcome to OgaDesk')
    expect((await renderEmail('welcome', null, { name: 'Jane', useCases: [] })).subject).toBe('Welcome to OgaDesk')
  })

  it('renders the usage alerts with the real numbers', async () => {
    const r80 = await renderEmail('quota_80', 'en', { name: 'Jane', planName: 'Free', used: 800, limit: 1000 })
    expect(r80.subject).toContain('80%')
    expect(r80.text).toContain('Free plan includes 1,000 messages')
    expect(r80.text).toContain('used 800')
    const r100 = await renderEmail('quota_100', 'es', { name: 'Jane', planName: 'Free', used: 1000, limit: 1000 })
    expect(r100.subject).toContain('límite')
    expect(r100.html).toContain('tab=billing')
  })

  it('escapes anything that could carry markup', async () => {
    const r = await renderEmail('welcome', 'en', { name: '<img src=x onerror=alert(1)>', useCases: [] })
    expect(r.html).not.toContain('<img src=x')
    expect(r.html).toContain('&lt;img')
  })
})

describe('form_code email', () => {
  it('shows the code, names the form, and has its own footer in every language', async () => {
    const { renderEmail } = await import('./render')
    for (const locale of ['en', 'es', 'fr', 'pt', 'ko']) {
      const r = await renderEmail('form_code', locale, { code: '482913', formName: 'Spring promo', minutes: 5 })
      expect(r.subject, locale).toContain('482913')
      expect(r.html, locale).toContain('482913')
      expect(r.text, locale).toContain('Spring promo')
      expect(r.text, locale).not.toMatch(/Emails\.|formCode\./) // no raw translation keys
    }
    // Not the "you have an account" service footer: the reader is a form visitor.
    const en = await renderEmail('form_code', 'en', { code: '1', formName: 'F', minutes: 5 })
    expect(en.text).not.toContain('you have an OgaDesk account')
  })
})

describe('renderEmail: free trial', () => {
  const LOCALES = ['en', 'fr', 'es', 'pt', 'ko', 'ar', 'hi', 'id', 'sw']
  it('says how many days are left and links to Billing', async () => {
    const r = await renderEmail('trial_ending', 'en', { name: 'Jane', planName: 'Pro', days: 3 })
    expect(r.subject).toBe('Your Pro trial ends in 3 days')
    expect(r.html).toContain('Hi Jane, your free Pro trial ends in 3 days.')
    expect(r.html).toContain('/settings?tab=billing')
    expect((await renderEmail('trial_ending', 'en', { name: 'Jane', planName: 'Pro', days: 1 })).subject).toBe('Your Pro trial ends in 1 day')
  })
  it('tells them they are back on Free, and that nothing was deleted', async () => {
    const r = await renderEmail('trial_ended', 'en', { name: '', planName: 'Pro' })
    expect(r.subject).toBe('Your Pro trial has ended')
    expect(r.text).toContain('Hi there')
    expect(r.text).toContain('Nothing is deleted')
  })
  it('welcomes them to the trial, and says so when the default plan was applied', async () => {
    const chosen = await renderEmail('trial_started', 'en', { name: 'Jane', planName: 'Pro', days: 14 })
    expect(chosen.subject).toBe('Your 14-day Pro trial has started')
    expect(chosen.text).not.toContain("didn't choose a plan")
    const def = await renderEmail('trial_started', 'en', { name: 'Jane', planName: 'Pro', days: 14, isDefault: true })
    expect(def.text).toContain("you didn't choose a plan")
  })
  it('wording follows what happens when the trial ends: another plan, or blocked until they pay', async () => {
    const moved = await renderEmail('trial_ended', 'en', { name: 'Jane', planName: 'Pro', action: 'fallback', fallbackPlan: 'Starter' })
    expect(moved.text).toContain("you're now on the Starter plan")
    const blocked = await renderEmail('trial_ended', 'en', { name: 'Jane', planName: 'Pro', action: 'block' })
    expect(blocked.text).toContain('paused until you choose a plan')
    expect((await renderEmail('trial_ending', 'en', { name: 'Jane', planName: 'Pro', days: 2, action: 'block' })).text).toContain('Nothing is deleted')
  })
  it('exists in every language with the real values filled in (no raw placeholders)', async () => {
    for (const l of LOCALES) {
      for (const kind of ['trial_started', 'trial_ending', 'trial_ended'] as const) {
        const r = await renderEmail(kind, l, { name: 'Jane', planName: 'Pro', days: 3, fallbackPlan: 'Starter', action: 'fallback', isDefault: true })
        for (const part of [r.subject, r.html, r.text]) {
          expect(part, `${l} ${kind}`).not.toMatch(/\{(name|plan|days|fallback)\}|undefined|\{[a-z]+, plural/)
        }
        expect(r.subject, `${l} ${kind}`).toContain('Pro')
      }
    }
  })
})
