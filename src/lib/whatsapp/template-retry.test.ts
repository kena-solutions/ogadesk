import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ submit: vi.fn(), del: vi.fn() }))
vi.mock('@/lib/whatsapp/template-submit', () => ({ submitTemplateForAccount: h.submit }))
vi.mock('@/lib/whatsapp/template-delete', () => ({ deleteTemplateForAccount: h.del }))

import { retryTemplateForAccount } from './template-retry'

const authRow = {
  id: 't1', name: 'otp_verification', category: 'Authentication', language: 'en_US', status: 'DRAFT', meta_template_id: null,
  whatsapp_config_id: 'cfg-2', header_type: null, header_content: null, header_media_url: null, header_handle: null,
  body_text: '{{1}} is your verification code.', footer_text: 'This code expires in 10 minutes.',
  buttons: [{ type: 'OTP', text: 'Copy code', otp_type: 'COPY_CODE' }], sample_values: { body: ['123456'] },
  auth_config: { code_expiration_minutes: 10, otp_type: 'COPY_CODE' },
}
const db = (row: unknown) =>
  ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) }) as never

describe('retryTemplateForAccount', () => {
  beforeEach(() => h.submit.mockReset().mockResolvedValue(new Response('{}')))

  it('resubmits an authentication template from its options only (no stored footer, button or body)', async () => {
    await retryTemplateForAccount(db(authRow), 'acc', 'u1', 't1')
    const payload = h.submit.mock.calls[0][3]
    expect(payload).toMatchObject({ category: 'Authentication', auth_options: authRow.auth_config, whatsapp_config_id: 'cfg-2' })
    expect(payload.footer_text).toBeUndefined()
    expect(payload.buttons).toBeUndefined()
    expect(payload.body_text).toBe('')
  })
})
