// "Appointment" and "Payment" quick filters for the Inbox and Contacts, shown only when the matching integration is
// connected. Each one is a contact custom field the integration writes (see the Appointments / Payments packs):
// `appointment_status` (Google Calendar) and `last_payment_status` (Paystack).

import { isGroup, type FilterGroup, type FilterRule } from '@/lib/segments/types'

export type StatusFilterKind = 'appointment' | 'payment'

export interface StatusFilterDef {
  kind: StatusFilterKind
  /** Key of the contact custom field. */
  fieldKey: string
  /** Which connected integration turns it on (see /api/integrations/summary). */
  needs: 'calendar' | 'payments'
  /** Stored values, in the order shown. Translated under IntegrationFilters.values. */
  values: string[]
}

export const STATUS_FILTERS: StatusFilterDef[] = [
  { kind: 'appointment', fieldKey: 'appointment_status', needs: 'calendar', values: ['Pending', 'Accepted', 'Tentative', 'Declined', 'Cancelled', 'Completed'] },
  { kind: 'payment', fieldKey: 'last_payment_status', needs: 'payments', values: ['Pending', 'Paid', 'Failed', 'Abandoned'] },
]

export const statusFilter = (kind: StatusFilterKind) => STATUS_FILTERS.find((f) => f.kind === kind)!

const isRuleFor = (r: FilterRule | FilterGroup, fieldId: string): r is FilterRule => !isGroup(r) && r.field === `cf:${fieldId}`

/** The value currently chosen for this field in a filter (the top-level "is" rule), or null. */
export function currentStatus(filter: FilterGroup, fieldId: string): string | null {
  const rule = filter.rules.find((r) => isRuleFor(r, fieldId))
  return rule && !isGroup(rule) && typeof rule.value === 'string' ? rule.value : null
}

/** The filter with this field's quick rule set to `value` (or removed when null). Other rules are left alone. */
export function withStatus(filter: FilterGroup, fieldId: string, value: string | null): FilterGroup {
  const rules = filter.rules.filter((r) => !isRuleFor(r, fieldId))
  if (value) rules.push({ field: `cf:${fieldId}`, operator: 'is', value })
  return { ...filter, rules }
}
