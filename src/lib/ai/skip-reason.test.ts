import { describe, expect, it, vi } from 'vitest'
import { noteAiSkip } from './skip-reason'

function fakeDb(result: { error: { message: string } | null } | 'throw') {
  const eq = vi.fn(async () => { if (result === 'throw') throw new Error('boom'); return result })
  const update = vi.fn(() => ({ eq }))
  return { db: { from: vi.fn(() => ({ update })) } as never, update, eq }
}

describe('noteAiSkip', () => {
  it('writes the reason on the conversation', async () => {
    const { db, update, eq } = fakeDb({ error: null })
    await noteAiSkip(db, 'c1', 'rate_limited')
    expect(update).toHaveBeenCalledWith({ ai_skip_reason: 'rate_limited' })
    expect(eq).toHaveBeenCalledWith('id', 'c1')
  })
  it('clears it with null', async () => {
    const { db, update } = fakeDb({ error: null })
    await noteAiSkip(db, 'c1', null)
    expect(update).toHaveBeenCalledWith({ ai_skip_reason: null })
  })
  it('never throws', async () => {
    await expect(noteAiSkip(fakeDb('throw').db, 'c1', 'error')).resolves.toBeUndefined()
    await expect(noteAiSkip(fakeDb({ error: { message: 'x' } }).db, 'c1', 'error')).resolves.toBeUndefined()
  })
})
