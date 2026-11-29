import { describe, expect, it, vi } from 'vitest'

import { chatLeadAnswers, recordChatLead, type ChatLeadInput } from './lead'

const input: ChatLeadInput = {
  accountId: 'acc-1', formId: 'form-1', formVersion: 3, contactId: 'c-1', visitorId: 'vis-12345678',
  fields: [{ kind: 'name', label: 'Your name' }, { kind: 'message' }],
  name: 'Ada', email: null, phone: null, message: 'Hello',
}

function dbWith(result: { error: { message: string } | null }) {
  const insert = vi.fn(async () => result)
  return { db: { from: vi.fn(() => ({ insert })) } as never, insert }
}

describe('recordChatLead', () => {
  it('writes an accepted submission with labelled answers', async () => {
    const { db, insert } = dbWith({ error: null })
    expect(await recordChatLead(db, input)).toBe(true)
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ form_id: 'form-1', account_id: 'acc-1', form_version: 3, contact_id: 'c-1', outcome: 'accepted', visitor_id: 'vis-12345678' }))
    const row = (insert.mock.calls[0] as unknown[])[0] as { answers: unknown }
    expect(row.answers).toEqual({ name: { label: 'Your name', value: 'Ada' }, message: { label: 'Message', value: 'Hello' } })
  })
  it('never throws: a database error just returns false', async () => {
    const { db } = dbWith({ error: { message: 'boom' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await recordChatLead(db, input)).toBe(false)
    spy.mockRestore()
  })
  it('skips empty answers', () => {
    expect(chatLeadAnswers({ ...input, name: null, message: 'x' })).toEqual({ message: { label: 'Message', value: 'x' } })
  })
})
