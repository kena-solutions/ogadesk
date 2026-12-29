import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { listWelcomeEmailTemplates, prepare, saveEmailTemplate } from './email-templates'

function fakeDb() {
  const writes: { op: string; arg: Record<string, unknown> }[] = []
  const db = {
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        insert: (arg: Record<string, unknown>) => (writes.push({ op: 'insert', arg }), q),
        update: (arg: Record<string, unknown>) => (writes.push({ op: 'update', arg }), q),
        maybeSingle: async () => ({ data: writes.at(-1) ? { id: 'i', ...writes.at(-1)!.arg } : null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ count: 0, data: [], error: null }),
      }
      return q
    },
  }
  return { db: db as unknown as SupabaseClient, writes }
}

describe('prepare', () => {
  it('sanitises the html and derives the plain text', () => {
    const { fields, checked } = prepare({ name: ' A ', subject: 'Hi', editor: 'html', html: '<h1 onclick="x()">Hello</h1><script>x</script><a href="https://a.test">go</a>' })
    expect(fields).toMatchObject({ name: 'A', editor: 'html', html: '<h1>Hello</h1><a href="https://a.test" target="_blank" rel="noopener noreferrer">go</a>' })
    expect(fields.body).toBe('Hello\ngo (https://a.test)')
    expect(checked).toContain('https://a.test')
  })
  it('turns an older plain-text template into html', () => {
    const { fields } = prepare({ name: 'n', subject: 's', body: 'Hi <you>\n\nBye' })
    expect(fields).toMatchObject({ editor: 'simple', html: '<p>Hi &lt;you&gt;</p><p>Bye</p>', body: 'Hi <you>\n\nBye' })
  })
  it('refuses a missing name, subject or visible text, and huge html', () => {
    expect(() => prepare({ name: '', subject: 's', body: 'x' })).toThrow()
    expect(() => prepare({ name: 'n', subject: '', body: 'x' })).toThrow()
    expect(() => prepare({ name: 'n', subject: 's', html: '<script>x</script>' })).toThrow()
    expect(() => prepare({ name: 'n', subject: 's', html: `<p>${'a'.repeat(200_001)}</p>` })).toThrow()
  })
  it('keeps blocks only for the block editor and writes its html from them', () => {
    const doc = { style: {}, blocks: [{ id: 'a', type: 'text', text: 'Hello there' }] }
    expect(prepare({ name: 'n', subject: 's', html: '<p>x</p>', editor: 'html', blocks: doc }).fields.blocks).toBeNull()
    const out = prepare({ name: 'n', subject: 's', html: '<p>from the client</p>', editor: 'blocks', blocks: doc })
    expect(out.fields.blocks).toMatchObject({ blocks: [{ type: 'text', text: 'Hello there' }] })
    expect(out.fields.html).toContain('Hello there')
    expect(out.fields.html).not.toContain('from the client')
    expect(out.fields.body).toBe('Hello there')
    expect(() => prepare({ name: 'n', subject: 's', editor: 'blocks', blocks: 'nope' })).toThrow()
  })
})

describe('saveEmailTemplate', () => {
  it('checks the text, drops an earlier approval and stores the clean html', async () => {
    const { db, writes } = fakeDb()
    const check = vi.fn(async () => ({ verdict: 'review' as const, issues: ['odd'] }))
    const out = await saveEmailTemplate(db, 'acc', 'id', { name: 'n', subject: 's', html: '<p onclick="x">Hi</p>', editor: 'html' }, check)
    expect(check).toHaveBeenCalledWith(db, 'acc', 's', 'Hi')
    expect(writes[0]!.arg).toMatchObject({ html: '<p>Hi</p>', status: 'review', review_note: null, reviewed_by: null })
    expect(out.status).toBe('review')
  })
})

describe('listWelcomeEmailTemplates', () => {
  it('returns each ready template with its contact tags from every part, without the html', async () => {
    const row = { id: 't', name: 'Hi', category: 'marketing', status: 'ready', subject: 'Hi {{first_name | default: "there"}}', preview_text: '', body: 'Hello', html: '<p>{{company}}</p>', params: [] }
    const q: Record<string, unknown> = { select: () => q, eq: () => q, order: async () => ({ data: [row], error: null }) }
    const [t] = await listWelcomeEmailTemplates({ from: () => q } as unknown as SupabaseClient, 'a')
    expect(t!.contactTags).toEqual([{ key: 'first_name', fallback: 'there' }, { key: 'company' }])
    expect(t).not.toHaveProperty('html')
  })
})
