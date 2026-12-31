import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: (s: string) => s, decrypt: (s: string) => s }))
vi.mock('@/lib/api-keys/secrets', () => ({ readKeySecret: vi.fn(async () => 'ogadesk_live_stored'), storeKeySecret: vi.fn(async () => true) }))

import { insertTools, ogadeskToolRows, type ToolRowInput } from './manage'
import { listOgadeskTools, OGADESK_DEFAULT_ON } from './ogadesk'
import { MAX_ENABLED_TOOLS, MAX_STORED_TOOLS } from './tool-limits'

// The workspace already has its hidden key; `enabled` is how many tools are switched on.
function fakeDb(enabled = 0) {
  const inserted: { name: string; enabled: boolean }[] = []
  const from = (table: string) => {
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'is', 'update']) chain[m] = () => chain
    chain.maybeSingle = async () => ({ data: table === 'api_keys' ? { id: 'k1', scopes: [] } : null, error: null })
    chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: null, count: table === 'integration_tools' ? enabled : 0, error: null }).then(res)
    chain.insert = async (rows: { name: string; enabled: boolean }[]) => { inserted.push(...rows); return { error: null } }
    return chain
  }
  return { db: { from } as unknown as SupabaseClient, inserted }
}

describe('built-in OgaDesk tools', () => {
  it('lists every workspace tool and switches on only the ones that hold no personal data', async () => {
    const rows = ogadeskToolRows(await listOgadeskTools(fakeDb().db, 'acc'))
    expect(rows.length).toBeGreaterThan(64)
    expect(rows.length).toBeLessThan(MAX_STORED_TOOLS) // at the cap, some would be silently left out
    expect(rows.filter((r) => r.enabled).map((r) => r.name).sort()).toEqual([...OGADESK_DEFAULT_ON].sort())
    for (const name of ['list_contacts', 'list_conversations', 'list_messages', 'get_workspace', 'get_form', 'get_plan', 'send_message']) {
      expect(rows.find((r) => r.name === name), name).toMatchObject({ enabled: false })
    }
    // Anything that changes data needs a teammate's approval.
    expect(rows.find((r) => r.name === 'send_message')).toMatchObject({ kind: 'action' })
    expect(rows.find((r) => r.name === 'list_forms')).toMatchObject({ kind: 'read' })
  })
})

describe('switched-on tool limit', () => {
  const tool = (name: string): ToolRowInput => ({ name, title: null, description: '', input_schema: {}, kind: 'read', source: 'discovered', config: {} })

  it('switches new tools on only while there is room', async () => {
    const { db, inserted } = fakeDb(MAX_ENABLED_TOOLS - 1)
    await insertTools(db, 'acc', 'i1', [tool('a'), tool('b')])
    expect(inserted.map((r) => r.enabled)).toEqual([true, false])
  })
})
