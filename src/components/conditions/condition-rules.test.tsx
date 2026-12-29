import { NextIntlClientProvider } from 'next-intl'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import messages from '@app-messages'
import type { FilterRule } from '@/lib/segments/types'
import { ConditionRulesEditor } from './condition-rules'

vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountTimezone: 'Africa/Lagos' }) }))

const render = (rules: FilterRule[]) => {
  const errors: unknown[] = []
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} onError={(e) => errors.push(e)} timeZone="UTC">
      <ConditionRulesEditor value={{ filter: { version: 1, op: 'and', rules } }} onChange={() => {}} answers={['budget']} replies={[{ value: 'y', label: 'Yes please' }]} messageFields />
    </NextIntlClientProvider>,
  )
  expect(errors).toEqual([])
  return html
}

describe('the condition rule builder', () => {
  it('draws each kind of rule with its own comparison and value', () => {
    const html = render([
      { field: 'tags', operator: 'has_any', value: [] },
      { field: 'msg.text', operator: 'contains_all', value: ['price'] },
      { field: 'var:budget', operator: 'gt', value: '500' },
      { field: 'assignee', operator: 'is_empty' },
      { field: 'reply', operator: 'is_any_of', value: ['y'] },
      { field: 'time.clock', operator: 'between', value: ['09:00', '17:00'] },
      { field: 'time.weekday', operator: 'is_any_of', value: ['1'] },
      { field: 'time.date', operator: 'between', value: ['today', '+7d'] },
      { field: 'channel', operator: 'is_none_of', value: ['email'] },
    ])
    for (const label of ['Message text', 'contains all of', 'price', 'is nobody', 'Yes please', 'Mon', 'Website chat', 'Time zone', 'Loading…']) {
      expect(html).toContain(label)
    }
  })
})
