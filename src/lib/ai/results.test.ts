import { describe, expect, it } from 'vitest'
import { parseMinutesPerChat, resultsCsv, summarizeResults, type AgentResultRow, type AiResults } from './results'

const row = (o: Partial<AgentResultRow> = {}): AgentResultRow => ({
  agent_id: 'a1', handled: 0, resolved: 0, handed_off: 0, open: 0, reasons: {}, nudges: 0, actions: {}, up: 0, down: 0, tokens: 0, cost_usd: 0, ...o,
})

describe('summarizeResults', () => {
  it('rates count only finished chats; open ones are left out', () => {
    const t = summarizeResults([row({ handled: 10, resolved: 6, handed_off: 2, open: 2 })], 5)
    expect(t.resolutionRate).toBe(75)
    expect(t.handoffRate).toBe(25)
    expect(t.open).toBe(2)
  })
  it('has no rate before anything finished', () => {
    const t = summarizeResults([row({ handled: 3, open: 3 })], 5)
    expect(t.resolutionRate).toBeNull()
    expect(t.costPerResolved).toBeNull()
  })
  it('hours saved = resolved x minutes / 60, one decimal', () => {
    expect(summarizeResults([row({ resolved: 20 })], 6).hoursSaved).toBe(2)
    expect(summarizeResults([row({ resolved: 7 })], 5).hoursSaved).toBe(0.6)
  })
  it('falls back to the default minutes when the setting is bad', () => {
    expect(summarizeResults([row({ resolved: 12 })], 0).hoursSaved).toBe(1)
  })
  it('cost per resolved needs a platform cost; sums actions and agents', () => {
    const t = summarizeResults([row({ resolved: 2, cost_usd: 0.5, actions: { create_deal: 1, tag_contact: 2 } }), row({ agent_id: 'a2', resolved: 2, cost_usd: 0.5 })], 5)
    expect(t.costPerResolved).toBeCloseTo(0.25)
    expect(t.actions).toBe(3)
    expect(summarizeResults([row({ resolved: 2 })], 5).costPerResolved).toBeNull()
  })
})

describe('parseMinutesPerChat', () => {
  it('accepts whole numbers 1-240, numbers or numeric strings', () => {
    expect(parseMinutesPerChat(5)).toBe(5)
    expect(parseMinutesPerChat('12')).toBe(12)
    expect(parseMinutesPerChat(240)).toBe(240)
  })
  it('rejects everything else', () => {
    for (const v of [0, 241, 2.5, '', 'abc', null, undefined, NaN]) expect(parseMinutesPerChat(v)).toBeNull()
  })
})

describe('resultsCsv', () => {
  const results: AiResults = { minutes_per_chat: 5, series: [], agents: [row({ resolved: 12, handed_off: 4, handled: 16 })] }
  it('has a header and one line per agent, quoting names', () => {
    const lines = resultsCsv(results, () => 'Sales, "main"').split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[1].startsWith('"Sales, ""main"""')).toBe(true)
  })
  it('neutralises spreadsheet formulas in names', () => {
    expect(resultsCsv(results, () => '=HYPERLINK("x")').split('\n')[1]).toContain("'=HYPERLINK")
  })
})
