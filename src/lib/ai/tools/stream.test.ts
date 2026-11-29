import { describe, expect, it, vi } from 'vitest'

import { callModelWithTools, parseOpenAiStream } from './provider-tools'

const sse = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(c) { const e = new TextEncoder(); chunks.forEach((x) => c.enqueue(e.encode(x))); c.close() },
})
const ev = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`

describe('parseOpenAiStream', () => {
  it('passes text through as it arrives and returns the whole reply with usage', async () => {
    const stream = { delta: vi.fn(), reset: vi.fn() }
    const r = await parseOpenAiStream(sse([
      ev({ choices: [{ delta: { content: 'Hel' } }] }),
      ev({ choices: [{ delta: { content: 'lo' } }] }),
      ev({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }),
      'data: [DONE]\n\n',
    ]), stream)
    expect(stream.delta.mock.calls.map((c) => c[0])).toEqual(['Hel', 'lo'])
    expect(r.text).toBe('Hello')
    expect(r.toolCalls).toEqual([])
    expect(r.usage?.totalTokens).toBe(12)
  })

  it('joins tool-call argument fragments, even when an event is split across reads', async () => {
    const full = ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'create_form', arguments: '{"name":"Le' } }] } }] })
    const r = await parseOpenAiStream(sse([
      full.slice(0, 20), full.slice(20),
      ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ads"}' } }] } }] }),
      ev({ choices: [{ delta: { tool_calls: [{ index: 1, id: 'c2', function: { name: 'list_forms', arguments: '{}' } }] } }] }),
    ]), undefined)
    expect(r.toolCalls).toEqual([
      { id: 'c1', name: 'create_form', arguments: { name: 'Leads' } },
      { id: 'c2', name: 'list_forms', arguments: {} },
    ])
  })

  it('ignores junk lines', async () => {
    const r = await parseOpenAiStream(sse([': keep-alive\n\n', 'data: not json\n\n', ev({ choices: [{ delta: { content: 'ok' } }] })]), undefined)
    expect(r.text).toBe('ok')
  })
})

describe('callModelWithTools streaming', () => {
  const args = { apiKey: 'k', model: 'm', baseUrl: null, timeoutMs: 1000, systemPrompt: 's', messages: [{ role: 'user' as const, content: 'hi' }], turns: [], tools: [] }
  it('asks the provider to stream, resets first, and streams the text', async () => {
    const stream = { delta: vi.fn(), reset: vi.fn() }
    const fetchImpl = vi.fn().mockResolvedValue(new Response(sse([ev({ choices: [{ delta: { content: 'Hi' } }] })]), { status: 200 }))
    const r = await callModelWithTools('openai', { ...args, stream }, fetchImpl as unknown as typeof fetch)
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ stream: true, stream_options: { include_usage: true } })
    expect(stream.reset).toHaveBeenCalledTimes(1)
    expect(stream.delta).toHaveBeenCalledWith('Hi')
    expect(r.text).toBe('Hi')
  })
  it('does not stream (and sends no stream flag) when nobody is watching', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: 'Plain' } }] }))
    const r = await callModelWithTools('openai', args, fetchImpl as unknown as typeof fetch)
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).stream).toBeUndefined()
    expect(r.text).toBe('Plain')
  })
})
