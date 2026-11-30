import { describe, expect, it } from 'vitest'

import { validateFieldOptions } from '@/lib/custom-fields/coerce'
import { FIELD_TYPES } from '@/lib/custom-fields/types'
import { APPOINTMENTS_PACK } from './appointments'
import { PAYMENTS_PACK } from './payments'
import { APPOINTMENT_STATUS } from '@/lib/calendar/bookings'

describe.each([APPOINTMENTS_PACK, PAYMENTS_PACK])('$key pack', (pack) => {
  it('keeps bookkeeping columns hidden and the label column visible', () => {
    for (const t of pack.tables ?? []) {
      const label = t.columns.find((c) => c.key === t.label_field_key)!
      expect(label.hidden).toBeFalsy()
      for (const c of t.columns.filter((x) => /_id$|^last_checked_at$|^gateway_response$|^timezone$|^attendee_email$/.test(x.key))) expect(c.hidden).toBe(true)
    }
  })
  it('uses real field types with valid options, and unique keys', () => {
    const all = [...pack.fields, ...(pack.tables ?? []).flatMap((t) => t.columns)]
    for (const f of all) {
      expect(FIELD_TYPES).toContain(f.type)
      expect(validateFieldOptions(f.type, f.options ?? {}).ok).toBe(true)
    }
    expect(new Set(pack.fields.map((f) => f.key)).size).toBe(pack.fields.length)
    for (const t of pack.tables ?? []) {
      expect(new Set(t.columns.map((c) => c.key)).size).toBe(t.columns.length)
      expect(t.columns.map((c) => c.key)).toContain(t.label_field_key)
    }
  })
})

describe('appointment statuses', () => {
  it('are all offered by the Appointments status column', () => {
    const col = APPOINTMENTS_PACK.tables![0]!.columns.find((c) => c.key === 'status')!
    for (const label of Object.values(APPOINTMENT_STATUS)) expect(col.options!.options).toContain(label)
  })
})
