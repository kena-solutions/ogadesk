import type { FieldPack } from './types'

/** Installed with Paystack: every payment link becomes a row with its reference and status; contacts show what they paid. */
export const PAYMENTS_PACK: FieldPack = {
  key: 'payments',
  name: 'Payments',
  fields: [
    { key: 'total_paid', name: 'Total paid', type: 'number', options: { format: 'plain' }, show_in_table: false, description: 'Sum of their successful payments.' },
    { key: 'last_payment_at', name: 'Last payment', type: 'datetime', description: 'When they last paid.' },
    { key: 'last_payment_status', name: 'Last payment status', type: 'enum', options: { options: ['Pending', 'Paid', 'Failed', 'Abandoned'] } },
  ],
  tables: [
    {
      key: 'payments',
      name: 'Payments',
      label_field_key: 'reference',
      columns: [
        { key: 'reference', name: 'Reference', type: 'text', required: true },
        { key: 'contact_name', name: 'Customer', type: 'text' },
        { key: 'contact_phone', name: 'Phone', type: 'phone' },
        { key: 'description', name: 'For', type: 'text' },
        { key: 'amount', name: 'Amount', type: 'number', options: { format: 'plain' } },
        { key: 'currency', name: 'Currency', type: 'text' },
        { key: 'status', name: 'Status', type: 'enum', options: { options: ['Pending', 'Paid', 'Failed', 'Abandoned'] } },
        { key: 'paid_at', name: 'Paid at', type: 'datetime' },
        { key: 'channel', name: 'Channel', type: 'text' },
        { key: 'checkout_url', name: 'Checkout link', type: 'url' },
        { key: 'created_by', name: 'Created by', type: 'enum', options: { options: ['AI assistant', 'Teammate'] } },
        // Bookkeeping for payment detection (hidden; locked with the table).
        { key: 'integration_id', name: 'Integration id', type: 'text', hidden: true },
        { key: 'conversation_id', name: 'Conversation id', type: 'text', hidden: true },
        { key: 'contact_id', name: 'Contact id', type: 'text', hidden: true },
        { key: 'gateway_response', name: 'Gateway response', type: 'text', hidden: true },
        { key: 'last_checked_at', name: 'Last checked', type: 'datetime', hidden: true },
      ],
    },
  ],
}
