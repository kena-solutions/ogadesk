import { renderToString } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it } from 'vitest'

import en from '../../../messages/en.json'

import { VariableMappingCard } from './variable-mapping-card'

const render = (props: Partial<React.ComponentProps<typeof VariableMappingCard>>) =>
  renderToString(
    <NextIntlClientProvider locale="en" messages={en}>
      <VariableMappingCard placeholder="" mapping={{ type: 'field', value: '' }} onChange={() => undefined} language="en" customFields={[]} loadingFields={false} tags={[]} smart template {...props} />
    </NextIntlClientProvider>,
  )

const paramOptions = [{ value: 'param:+', label: '+ New parameter' }, { value: 'param:code', label: 'Your parameter: code' }]

describe('VariableMappingCard parameters', () => {
  it('shows Parameter as its own type when the template has parameters', () => {
    const html = render({ paramOptions, paramSelected: 'param:code', onParamPick: () => undefined })
    expect(html).toContain('Parameter')
    expect(html).toContain('Your parameter: code')
  })
  it('keeps parameters out of the contact field list, and has no Parameter type without them', () => {
    const html = render({})
    expect(html).not.toContain('Parameter')
    expect(html).toContain('Contact Field')
    expect(render({ paramOptions, onParamPick: () => undefined })).not.toContain('Your parameter')
  })
})
