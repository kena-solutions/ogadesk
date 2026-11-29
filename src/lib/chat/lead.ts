import type { SupabaseClient } from '@supabase/supabase-js'

// ============================================================
// A visitor who starts a live chat is a lead, like one who fills a lead form:
// record it as a form submission so the form's stats, Results tab and plan
// usage count it. Best effort: it must never get in the way of the chat.
// ============================================================

export interface ChatLeadInput {
  accountId: string
  formId: string
  formVersion: number
  contactId: string
  visitorId: string
  /** The widget's fields, for the labels. */
  fields: { kind?: string; label?: string }[]
  name: string | null
  email: string | null
  phone: string | null
  message: string
}

const DEFAULT_LABEL: Record<string, string> = { name: 'Name', email: 'Email', phone: 'Phone', message: 'Message' }

export function chatLeadAnswers(input: Pick<ChatLeadInput, 'fields' | 'name' | 'email' | 'phone' | 'message'>): Record<string, { label: string; value: string }> {
  const label = (kind: string) => input.fields.find((f) => f.kind === kind)?.label?.trim() || DEFAULT_LABEL[kind]
  const out: Record<string, { label: string; value: string }> = {}
  const add = (kind: string, value: string | null) => {
    if (value) out[kind] = { label: label(kind), value }
  }
  add('name', input.name)
  add('email', input.email)
  add('phone', input.phone)
  add('message', input.message)
  return out
}

/** Record the lead. Returns whether a row was written. Call only for a NEW contact, so a returning visitor is not counted twice. */
export async function recordChatLead(db: SupabaseClient, input: ChatLeadInput): Promise<boolean> {
  try {
    const { error } = await db.from('form_submissions').insert({
      form_id: input.formId,
      account_id: input.accountId,
      form_version: input.formVersion,
      contact_id: input.contactId,
      answers: chatLeadAnswers(input),
      outcome: 'accepted',
      visitor_id: input.visitorId,
    })
    if (error) throw new Error(error.message)
    return true
  } catch (err) {
    console.error('[chat/lead] could not record the lead:', err instanceof Error ? err.message : err)
    return false
  }
}
