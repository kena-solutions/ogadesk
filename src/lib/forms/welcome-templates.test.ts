import { describe, expect, it } from 'vitest'
import { welcomeTemplateOptions } from './welcome-templates'

const numbers = [{ id: 'a', name: 'Sales' }, { id: 'b', name: 'Support' }]
const templates = [
  { name: 'hello', language: 'en', configId: 'a' },
  { name: 'hello', language: 'en', configId: 'b' },
  { name: 'promo', language: 'en_US', configId: 'b' },
  { name: 'old', language: 'en', configId: null },
]

describe('welcomeTemplateOptions', () => {
  it('offers only the chosen number\u2019s templates', () => {
    expect(welcomeTemplateOptions(templates, numbers, 'a').map((t) => t.name)).toEqual(['hello', 'old'])
  })
  it('lists each once and says which numbers have it when none is chosen', () => {
    const all = welcomeTemplateOptions(templates, numbers, undefined)
    expect(all.map((t) => [t.name, t.numbers])).toEqual([['hello', 'Sales, Support'], ['promo', 'Support'], ['old', '']])
  })
})
