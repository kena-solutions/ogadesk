import type { FieldPack } from './types'

/** Installed with Google Calendar: every booking becomes a row, and the contact shows their next appointment. */
export const APPOINTMENTS_PACK: FieldPack = {
  key: 'appointments',
  name: 'Appointments',
  fields: [
    { key: 'next_appointment', name: 'Next appointment', type: 'datetime', show_in_table: false, description: 'The start of their next booked appointment.' },
    { key: 'appointment_status', name: 'Appointment status', type: 'enum', options: { options: ['Pending', 'Accepted', 'Declined', 'Tentative', 'Cancelled', 'Completed'] }, description: 'Whether the customer accepted the latest invitation.' },
    { key: 'last_appointment', name: 'Last appointment', type: 'datetime', description: 'The start of their most recent past appointment.' },
    { key: 'appointments_booked', name: 'Appointments booked', type: 'number', options: { format: 'plain' }, description: 'How many appointments have been booked with them.' },
  ],
  tables: [
    {
      key: 'appointments',
      name: 'Appointments',
      label_field_key: 'title',
      columns: [
        { key: 'title', name: 'Title', type: 'text', required: true },
        { key: 'contact_name', name: 'Customer', type: 'text' },
        { key: 'contact_phone', name: 'Phone', type: 'phone' },
        { key: 'starts_at', name: 'Starts', type: 'datetime' },
        { key: 'ends_at', name: 'Ends', type: 'datetime' },
        { key: 'status', name: 'Status', type: 'enum', options: { options: ['Pending', 'Accepted', 'Declined', 'Tentative', 'Cancelled', 'Completed'] } },
        { key: 'meet_link', name: 'Meeting link', type: 'url' },
        { key: 'event_link', name: 'Calendar link', type: 'url' },
        { key: 'booked_by', name: 'Booked by', type: 'enum', options: { options: ['AI assistant', 'Teammate'] } },
        { key: 'responded_at', name: 'Responded at', type: 'datetime' },
        { key: 'last_update', name: 'Last update', type: 'text' },
        // Bookkeeping for the calendar sync (hidden; locked with the table).
        { key: 'event_id', name: 'Event id', type: 'text', hidden: true },
        { key: 'calendar_id', name: 'Calendar id', type: 'text', hidden: true },
        { key: 'attendee_email', name: 'Invitee email', type: 'email', hidden: true },
        { key: 'timezone', name: 'Time zone', type: 'text', hidden: true },
        { key: 'integration_id', name: 'Integration id', type: 'text', hidden: true },
        { key: 'conversation_id', name: 'Conversation id', type: 'text', hidden: true },
        { key: 'contact_id', name: 'Contact id', type: 'text', hidden: true },
        { key: 'last_checked_at', name: 'Last checked', type: 'datetime', hidden: true },
      ],
    },
  ],
}
