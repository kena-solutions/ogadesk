import { describe, expect, it } from 'vitest'

import { fillVariables, variableTag } from './variables'

describe('variables', () => {
  it('writes a tag with or without a fallback, and cleans the fallback', () => {
    expect(variableTag('first_name')).toBe('{{first_name}}')
    expect(variableTag('first_name', 'there')).toBe('{{first_name | default: "there"}}')
    expect(variableTag('name', 'a"}} <b>')).toBe('{{name | default: "a b"}}')
  })
  it('fills known variables, uses the fallback for empty ones and leaves the rest', () => {
    const text = 'Hi {{first_name | default: "there"}}, {{ name }} {{other}}'
    expect(fillVariables(text, { first_name: 'Amina', name: 'A B' })).toBe('Hi Amina, A B {{other}}')
    expect(fillVariables(text, {})).toBe('Hi there,  {{other}}')
  })
})
