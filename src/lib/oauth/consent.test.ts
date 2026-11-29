import { describe, expect, it } from 'vitest'

import { availablePresets, consentScopes, isConsentPreset } from './consent'

describe('consent presets', () => {
  it('a viewer can only share read access', () => {
    expect(availablePresets('viewer')).toEqual(['read'])
    expect(consentScopes('full', 'viewer').every((s) => s.endsWith(':read'))).toBe(true)
  })
  it('an admin can share read, build or everything, never key management', () => {
    expect(availablePresets('admin')).toEqual(['read', 'builder', 'full'])
    expect(consentScopes('full', 'admin')).toEqual(expect.arrayContaining(['messages:send', 'broadcasts:send']))
    expect(consentScopes('full', 'owner')).not.toContain('keys:manage')
    expect(consentScopes('builder', 'admin')).not.toContain('messages:send')
  })
  it('an agent cannot hand over what their role lacks', () => {
    const s = consentScopes('full', 'agent')
    expect(s).toContain('messages:send')
    expect(s).not.toContain('ai:write')
    expect(s).not.toContain('workspace:manage')
  })
  it('validates the preset', () => {
    expect(isConsentPreset('full')).toBe(true)
    expect(isConsentPreset('root')).toBe(false)
  })
})
