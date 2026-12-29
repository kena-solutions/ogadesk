import type { SupabaseClient } from '@supabase/supabase-js'

import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { MAX_ATTACHMENT_BYTES, type InboundEmail } from '@/lib/channels/email/inbound'
import { sniffImageType } from '@/lib/chat/upload'
import { isBlocked } from '@/lib/contacts/block-guard'
import { isUniqueViolation } from '@/lib/contacts/dedupe'
import { claimFirstInboundMessage } from '@/lib/conversations/first-inbound'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'

// ============================================================
// Inbound path for email (the twin of inbound/web-chat.ts): finds or creates the
// contact by address and their email thread, stores the message and attachments,
// bumps the thread. Automations (email-automations.ts) and then the AI (email-ai.ts) may answer, both with
// loop guards: an auto-responder on the other side would otherwise make a mail loop. Flows do not run on email.
// ============================================================

export interface MailboxRef {
  id: string
  accountId: string
}

interface Contact {
  id: string
  is_blocked?: boolean | null
}

async function resolveContact(db: SupabaseClient, accountId: string, email: InboundEmail, ownerUserId: string): Promise<Contact & { created?: boolean }> {
  // `_` and `%` are wildcards to ilike and common in addresses.
  const pattern = email.fromEmail.replace(/[\\%_]/g, '\\$&')
  const { data: found } = await db.from('contacts').select('*').eq('account_id', accountId).ilike('email', pattern).order('created_at', { ascending: true }).limit(1)
  const existing = (found as Contact[] | null)?.[0]
  if (existing) return existing
  const { data, error } = await db
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: ownerUserId,
      phone: '',
      name: email.fromName ?? email.fromEmail,
      email: email.fromEmail,
      lead_source: 'Email',
      first_seen_at: new Date().toISOString(),
    })
    .select('*')
    .single()
  if (error || !data) throw new Error(`contact create failed: ${error?.message ?? 'unknown'}`)
  return { ...(data as Contact), created: true }
}

type Thread = { id: string; status: string | null; first_inbound_at: string | null }

async function resolveThread(db: SupabaseClient, mailbox: MailboxRef, contactId: string, ownerUserId: string): Promise<Thread & { created: boolean }> {
  const select = 'id, status, first_inbound_at'
  const find = () => db.from('conversations').select(select).eq('account_id', mailbox.accountId).eq('contact_id', contactId).eq('channel', 'email').maybeSingle()
  const found = await find()
  if (found.data) {
    // Replies leave from the mailbox they last wrote to.
    await db.from('conversations').update({ email_mailbox_id: mailbox.id }).eq('id', (found.data as Thread).id)
    return { ...(found.data as Thread), created: false }
  }
  const { data, error } = await db
    .from('conversations')
    .insert({ account_id: mailbox.accountId, user_id: ownerUserId, contact_id: contactId, channel: 'email', email_mailbox_id: mailbox.id })
    .select(select)
    .single()
  if (data) return { ...(data as Thread), created: true }
  const raced = isUniqueViolation(error) ? (await find()).data : null
  if (!raced) throw new Error(`conversation create failed: ${error?.message ?? 'unknown'}`)
  return { ...(raced as Thread), created: false }
}

/** Only images and PDFs are stored: the bucket is public, so nothing a browser would run. */
function attachmentType(bytes: Uint8Array): { mime: string; ext: string; kind: 'image' | 'document' } | null {
  const image = sniffImageType(bytes)
  if (image) return { mime: image, ext: image.split('/')[1]!.replace('jpeg', 'jpg'), kind: 'image' }
  if (String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf', kind: 'document' }
  return null
}

export type InboundEmailResult =
  | { status: 'stored'; conversationId: string; contactId: string; messageId: string; contactCreated: boolean; isFirstInbound: boolean }
  | { status: 'duplicate' | 'blocked' }

export async function recordInboundEmail(db: SupabaseClient, mailbox: MailboxRef, email: InboundEmail): Promise<'stored' | 'duplicate' | 'blocked'> {
  return (await storeInboundEmail(db, mailbox, email)).status
}

/** Stores the email and says where it landed, so the caller can react to it (forward it, answer it). */
export async function storeInboundEmail(db: SupabaseClient, mailbox: MailboxRef, email: InboundEmail): Promise<InboundEmailResult> {
  const { accountId } = mailbox
  const ownerUserId = await resolveAuditUserId(db, accountId)
  const contact = await resolveContact(db, accountId, email, ownerUserId)
  if (isBlocked(contact as never)) return { status: 'blocked' }
  const thread = await resolveThread(db, mailbox, contact.id, ownerUserId)

  const skipped = [...email.skipped]
  const files: { name: string; url: string; mime: string; kind: 'image' | 'document' }[] = []
  for (const [i, a] of email.attachments.entries()) {
    const type = a.bytes.length <= MAX_ATTACHMENT_BYTES ? attachmentType(a.bytes) : null
    if (!type) {
      skipped.push(a.name)
      continue
    }
    const path = `account-${accountId}/email/${thread.id}/${crypto.randomUUID()}.${type.ext}`
    const { error } = await db.storage.from('chat-media').upload(path, a.bytes, { contentType: type.mime, upsert: false })
    if (error) {
      console.error('[email] attachment upload failed:', i, error.message)
      skipped.push(a.name)
      continue
    }
    files.push({ name: a.name, url: db.storage.from('chat-media').getPublicUrl(path).data.publicUrl, mime: type.mime, kind: type.kind })
  }

  const base = { conversation_id: thread.id, sender_type: 'customer', email_subject: email.subject || null, email_unverified: email.unverified }
  const text = [email.text, skipped.length ? `📎 ${skipped.join(', ')}` : ''].filter(Boolean).join('\n\n')
  const rows = [
    { ...base, content_type: 'text', content_text: text || email.subject || '(no text)', media_url: null, media_type: null, message_id: `email:${email.id}`, email_message_id: email.messageId },
    ...files.map((f, i) => ({ ...base, content_type: f.kind, content_text: f.name, media_url: f.url, media_type: f.mime, message_id: `email:${email.id}:${i}`, email_message_id: null })),
  ]
  const { data: inserted, error } = await db.from('messages').upsert(rows, { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }).select('id')
  if (error) throw new Error(`message insert failed: ${error.message}`)
  if (!inserted?.length) return { status: 'duplicate' }

  const preview = text.slice(0, 200) || email.subject || '[email]'
  const isFirstInbound = await claimFirstInboundMessage(db, thread, new Date().toISOString())
  const { error: bumpErr } = await db.rpc('bump_conversation_on_inbound', { p_conversation_id: thread.id, p_last_message_text: preview })
  if (bumpErr) console.error('[email] bump failed:', bumpErr.message)
  await reopenClosedConversation(db, thread)

  if (thread.created) {
    await dispatchWebhookEvent(db, accountId, 'conversation.created', { conversation_id: thread.id, contact_id: contact.id, channel: 'email' })
  }
  await dispatchWebhookEvent(db, accountId, 'message.received', {
    conversation_id: thread.id,
    contact_id: contact.id,
    channel: 'email',
    message_type: 'text',
    text: email.text,
    subject: email.subject,
  })
  return { status: 'stored', conversationId: thread.id, contactId: contact.id, messageId: `email:${email.id}`, contactCreated: contact.created === true, isFirstInbound }
}
