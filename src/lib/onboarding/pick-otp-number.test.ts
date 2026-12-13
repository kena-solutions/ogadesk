import { describe, expect, it } from 'vitest'
import { pickOtpNumber } from './otp-template'
import { isMetaAuthNotEnabled, isMetaPermissionError } from '@/lib/whatsapp/template-submit'
import { MetaApiError } from '@/lib/whatsapp/meta-api'

function db(connected: string[], templates: { whatsapp_config_id: string; status: string; meta_template_id: string | null }[]) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        order: () => b,
        then: (resolve: (r: unknown) => unknown) =>
          resolve({ data: table === 'whatsapp_config' ? connected.map((id) => ({ id })) : templates, error: null }),
      }
      return b
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

describe('pickOtpNumber', () => {
  it('uses a chosen connected number, rejects a foreign one', async () => {
    expect(await pickOtpNumber(db(['a', 'b'], []), 'acc', 'b')).toBe('b')
    expect(await pickOtpNumber(db(['a', 'b'], []), 'acc', 'zzz')).toBe('invalid')
  })
  it('skips a number whose template failed', async () => {
    const tpl = [{ whatsapp_config_id: 'a', status: 'DRAFT', meta_template_id: null }]
    expect(await pickOtpNumber(db(['a', 'b'], tpl), 'acc', null)).toBe('b')
  })
  it('falls back to the first when all failed, and null when none connected', async () => {
    const tpl = [
      { whatsapp_config_id: 'a', status: 'DRAFT', meta_template_id: null },
      { whatsapp_config_id: 'b', status: 'DRAFT', meta_template_id: null },
    ]
    expect(await pickOtpNumber(db(['a', 'b'], tpl), 'acc', null)).toBe('a')
    expect(await pickOtpNumber(db([], []), 'acc', null)).toBeNull()
  })
})

describe('isMetaPermissionError', () => {
  it('recognises Meta permission errors', () => {
    expect(isMetaPermissionError(new Error('Application does not have permission for this action'))).toBe(true)
    expect(isMetaPermissionError(new MetaApiError('x', { code: 10, httpStatus: 400 }))).toBe(true)
    expect(isMetaPermissionError(new MetaApiError('x', { code: 190, httpStatus: 400 }))).toBe(true)
    expect(isMetaPermissionError(new Error("Unsupported post request. Object with ID '1' does not exist, cannot be loaded due to missing permissions, or does not support this operation."))).toBe(true)
    expect(isMetaPermissionError(new Error('Invalid parameter'))).toBe(false)
  })
})

describe('isMetaAuthNotEnabled', () => {
  it('recognises WhatsApp not enabling verification-code templates', () => {
    expect(isMetaAuthNotEnabled(new MetaApiError('x', { code: 10, subcode: 2388185, httpStatus: 400 }))).toBe(true)
    expect(isMetaAuthNotEnabled(new Error('This WhatsApp Business account does not have permission to create message template'))).toBe(true)
    expect(isMetaAuthNotEnabled(new MetaApiError('Application does not have permission for this action', { code: 10, httpStatus: 400 }))).toBe(false)
  })
})
