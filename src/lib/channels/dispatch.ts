import type { SupabaseClient } from '@supabase/supabase-js'

import { onTeammateReply } from '@/lib/chat/offline-alerts'

import { getEntitlements } from '@/lib/billing/entitlements'
import { sendMarker } from '@/lib/channels/email/marker'
import { platformPostShiba } from '@/lib/channels/email/postshiba'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { enqueueOutbound, hasQueuedAhead, reserveOutbound, sendQueuedEmail, settleOutbound, updateOutbound, type EmailPayload, type OutboundRow, type Outcome } from '@/lib/outbound/queue'
import { metaValue } from '@/lib/platform-config'

import { channelCapabilities, type ChannelId } from '@/lib/channels/registry'
import { CHAT_MESSAGE_COLUMNS, loadSenderNames, toChatMessageView, type ChatMessageRow } from '@/lib/chat/message-view'
import { pushToRoom } from '@/lib/chat/room'
import { interactivePayloadPreviewText } from '@/lib/whatsapp/interactive'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'

// ============================================================
// Outbound for channels other than WhatsApp. WhatsApp keeps its own path in
// src/lib/whatsapp/send-message.ts (it talks to Meta); a channel here is
// "persist the message, then push it to wherever the contact is listening".
// ============================================================

export class ChannelSendError extends Error {
  constructor(
    readonly code: 'bad_request' | 'channel_not_supported' | 'db_error' | 'limit_reached' | 'send_failed',
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ChannelSendError'
  }
}

export interface ChannelSendParams {
  messageType: string
  contentText?: string | null
  mediaUrl?: string | null
  interactivePayload?: InteractiveMessagePayload | null
  senderId?: string | null
  /** Set for automated senders (flows, AI); a human leaves it false. */
  bot?: boolean
  aiGenerated?: boolean
  aiAgentId?: string | null
  aiSources?: unknown[] | null
  /** Email only: a machine wrote this, so other auto-responders must not answer it. */
  autoSubmitted?: boolean
}

/** Send into a website live-chat conversation: store it, bump the thread, push it to the visitor. */
export async function sendWebChatMessage(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  params: ChannelSendParams,
): Promise<{ messageId: string; externalId: string }> {
  const caps = channelCapabilities('web_chat' satisfies ChannelId)
  const type = params.messageType
  if (type === 'template') {
    throw new ChannelSendError('channel_not_supported', 'Templates are WhatsApp only.', 400)
  }
  if (type === 'interactive') {
    if (!caps.interactive || !params.interactivePayload) throw new ChannelSendError('bad_request', 'Interactive messages need a payload.', 400)
  } else if (type === 'image') {
    if (!params.mediaUrl) throw new ChannelSendError('bad_request', 'An image needs a media URL.', 400)
  } else if (type === 'text') {
    if (!params.contentText?.trim()) throw new ChannelSendError('bad_request', 'A text message needs content.', 400)
  } else {
    throw new ChannelSendError('channel_not_supported', 'Website chat carries text and images.', 400)
  }

  // The first time a teammate replies in this chat, say so in the timeline ("Jide just joined the chat").
  if (!params.bot && params.senderId) await announceAgentJoined(db, accountId, conversationId, params.senderId)

  const text = type === 'interactive' ? params.interactivePayload!.body : (params.contentText ?? null)
  const { data, error } = await db
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_type: params.bot ? 'bot' : 'agent',
      sender_id: params.senderId ?? null,
      content_type: type,
      content_text: text,
      media_url: type === 'image' ? params.mediaUrl : null,
      interactive_payload: type === 'interactive' ? params.interactivePayload : null,
      ai_generated: params.aiGenerated === true,
      ai_agent_id: params.aiAgentId ?? null,
      ...(params.aiSources && params.aiSources.length > 0 ? { ai_sources: params.aiSources } : {}),
      // Our own id, so the flow / automation engines can find the row they just sent.
      message_id: `web:out:${crypto.randomUUID()}`,
      status: 'sent',
    })
    .select(`${CHAT_MESSAGE_COLUMNS}, message_id`)
    .single()
  if (error || !data) throw new ChannelSendError('db_error', `Failed to save the message: ${error?.message ?? 'unknown'}`, 500)
  const row = data as ChatMessageRow & { message_id: string }

  const preview = type === 'interactive' ? interactivePayloadPreviewText(params.interactivePayload!) : text || `[${type}]`
  await db
    .from('conversations')
    .update({ last_message_text: preview, last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', conversationId)
    .eq('account_id', accountId)

  const names = await loadSenderNames(db, accountId, [row])
  const delivered = await pushToRoom(conversationId, { type: 'message', message: toChatMessageView(row, row.sender_id ? names.get(row.sender_id) : null) }, 'visitor')
  // A teammate's reply the visitor is not there to read is emailed to them (at once, then reminders).
  if (!params.bot && params.senderId) await onTeammateReply(db, { accountId, conversationId, teammateId: params.senderId, text, delivered })
  return { messageId: row.id, externalId: row.message_id }
}

/** One centred "<name> just joined the chat" line per teammate per conversation. Best-effort: never blocks the reply. */
async function announceAgentJoined(db: SupabaseClient, accountId: string, conversationId: string, agentId: string): Promise<void> {
  try {
    const { data: prior } = await db
      .from('messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .eq('content_type', 'event')
      .eq('sender_id', agentId)
      .limit(1)
    if ((prior?.length ?? 0) > 0) return
    const { data: profile } = await db.from('workspace_members').select('full_name').eq('account_id', accountId).eq('user_id', agentId).maybeSingle()
    const name = ((profile as { full_name?: string | null } | null)?.full_name ?? '').trim().split(/\s+/)[0]
    if (!name) return
    const { data } = await db
      .from('messages')
      .insert({ conversation_id: conversationId, sender_type: 'bot', sender_id: agentId, content_type: 'event', content_text: name, status: 'sent' })
      .select(CHAT_MESSAGE_COLUMNS)
      .single()
    if (data) await pushToRoom(conversationId, { type: 'message', message: toChatMessageView(data as ChatMessageRow) }, 'visitor')
  } catch (err) {
    console.error('[web-chat] join event failed:', err instanceof Error ? err.message : err)
  }
}

/**
 * Reply to an email thread from the mailbox it came in on: check the plan's caps, send through
 * PostShiba with the right threading headers, then store it. When PostShiba says to slow down the
 * reply stays pending and the queue sends it (src/lib/outbound).
 */
export async function sendEmailMessage(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  params: ChannelSendParams,
  /** The queue row already taken for the caller's Idempotency-Key. */
  reservationId?: string,
): Promise<{ messageId: string; externalId: string; queued?: boolean }> {
  const text = params.contentText?.trim()
  if (params.messageType !== 'text' || !text) throw new ChannelSendError('channel_not_supported', 'Email replies are text only for now.', 400)

  const { data: conv } = await db
    .from('conversations')
    .select('email_mailbox_id, contact:contacts(email)')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle()
  const thread = conv as unknown as { email_mailbox_id: string | null; contact: { email: string | null } | null } | null
  const to = thread?.contact?.email?.trim()
  if (!to) throw new ChannelSendError('bad_request', 'This contact has no email address.', 400)
  if (!thread?.email_mailbox_id) throw new ChannelSendError('bad_request', 'The mailbox for this thread was removed.', 409)

  // The account is established by the lookup above (the caller's own client). The mail tables and the
  // send counter are service-only.
  const admin = supabaseAdmin()
  const { data: box } = await admin
    .from('email_mailboxes')
    .select('local_part, host, address, sender_name, domain:email_sending_domains(domain, sending_allowed)')
    .eq('id', thread.email_mailbox_id)
    .eq('account_id', accountId)
    .maybeSingle()
  const mailbox = box as unknown as { local_part: string; host: string; address: string; sender_name: string | null; domain: { domain: string; sending_allowed: boolean } | null } | null
  if (!mailbox?.domain?.sending_allowed) throw new ChannelSendError('bad_request', 'Your email domain is not connected.', 409)

  const [client, { data: tenantRow }, { data: senderRow }, { data: account }, { data: last }] = await Promise.all([
    platformPostShiba(admin),
    admin.from('email_tenants').select('postshiba_tenant_id').eq('account_id', accountId).maybeSingle(),
    admin.from('email_senders').select('name, domain:email_sending_domains!inner(domain)').eq('account_id', accountId).eq('local_part', mailbox.local_part).eq('domain.domain', mailbox.domain.domain).maybeSingle(),
    db.from('accounts').select('name').eq('id', accountId).maybeSingle(),
    db.from('messages').select('email_subject, email_message_id').eq('conversation_id', conversationId).eq('sender_type', 'customer').not('email_message_id', 'is', null).order('created_at', { ascending: false }).limit(1),
  ])
  const tenant = (tenantRow as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (!client || !tenant) throw new ChannelSendError('bad_request', 'Email is not set up yet.', 503)

  const { limits, planName } = await getEntitlements(admin, accountId)
  const cap = (k: 'emails_per_day' | 'emails_per_month') => (typeof limits[k] === 'number' ? (limits[k] as number) : null)
  const { data: claim, error: claimError } = await admin.rpc('claim_email_send', { p_account: accountId, p_daily: cap('emails_per_day'), p_monthly: cap('emails_per_month') })
  if (claimError) throw new ChannelSendError('db_error', `Could not check the email limit: ${claimError.message}`, 500)
  if (claim !== 'ok' && claim !== 'credit') {
    throw new ChannelSendError('limit_reached', `You've reached your ${claim === 'day' ? 'daily' : 'monthly'} email limit on the ${planName} plan.`, 402)
  }

  const previous = (last as { email_subject: string | null; email_message_id: string }[] | null)?.[0]
  const about = previous?.email_subject ?? ''
  const subject = !about ? 'Your message' : /^re:/i.test(about) ? about : `Re: ${about}`
  const name = (mailbox.sender_name || (senderRow as { name?: string } | null)?.name || (account as { name?: string } | null)?.name || '').replace(/[\p{Cc}<>"]/gu, '').trim()
  // A mailbox on a subdomain cannot send as itself: send from the connected domain and point replies back.
  const fromAddress = mailbox.host === mailbox.domain.domain ? mailbox.address : `${mailbox.local_part}@${mailbox.domain.domain}`
  const messageId = `<${crypto.randomUUID()}@${mailbox.domain.domain}>`
  const headers: Record<string, string> = { 'Message-ID': messageId }
  if (previous) Object.assign(headers, { 'In-Reply-To': previous.email_message_id, References: previous.email_message_id })
  if (params.autoSubmitted) headers['Auto-Submitted'] = 'auto-replied'

  // The row's id travels with the email, so delivery reports find their way back to it.
  const rowId = crypto.randomUUID()
  // Not sent: the allowance (or the bought credit) goes back.
  const release = () => admin.rpc('release_email_send', { p_account: accountId, p_claim: claim })
  const clusterId = (await metaValue('POSTSHIBA_CLUSTER_ID', admin)) || null
  const payload: EmailPayload = {
    body: JSON.stringify({
      from: name ? `"${name}" <${fromAddress}>` : fromAddress,
      to: [to],
      subject,
      text,
      ...(fromAddress === mailbox.address ? {} : { reply_to: mailbox.address }),
      headers,
      tenant,
      unique_args: { ogadesk_message: rowId, ogadesk_sig: sendMarker(rowId) },
    }),
    clusterId,
    safeRetry: Boolean(clusterId),
    claim: claim as string,
  }

  let outboundId = reservationId
  if (!outboundId) {
    const reserved = await reserveOutbound(admin, { accountId, channel: 'email', conversationId, key: `msg:${rowId}` })
    if ('existing' in reserved) throw new ChannelSendError('db_error', 'Could not queue the message.', 500)
    outboundId = reserved.id
  }
  await updateOutbound(admin, outboundId, { payload })

  const messageRowId = `email:out:${crypto.randomUUID()}`
  const { data, error } = await db
    .from('messages')
    .insert({
      id: rowId,
      conversation_id: conversationId,
      sender_type: params.bot ? 'bot' : 'agent',
      sender_id: params.senderId ?? null,
      content_type: 'text',
      content_text: text,
      email_subject: subject,
      email_message_id: messageId,
      message_id: messageRowId,
      status: 'sending',
      ai_generated: params.aiGenerated === true,
      ai_agent_id: params.aiAgentId ?? null,
      ...(params.aiSources && params.aiSources.length > 0 ? { ai_sources: params.aiSources } : {}),
    })
    .select('id, message_id')
    .single()
  if (error || !data) {
    await release()
    await updateOutbound(admin, outboundId, { status: 'failed', last_error: error?.message ?? 'unknown', payload: {} })
    throw new ChannelSendError('db_error', `Failed to save the message: ${error?.message ?? 'unknown'}`, 500)
  }
  await updateOutbound(admin, outboundId, { message_id: rowId })

  const entry: OutboundRow = {
    id: outboundId, account_id: accountId, channel: 'email', conversation_id: conversationId, message_id: rowId,
    payload: { ...payload }, status: 'sending', attempts: 1, throttled: 0, expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
  }
  const outcome: Outcome = (await hasQueuedAhead(admin, conversationId, outboundId))
    ? { state: 'queued', waitMs: 0, throttled: false, error: 'Waiting behind an earlier message' }
    : await sendQueuedEmail(client, outboundId, payload)

  if (outcome.state === 'failed') {
    // Refused outright: no bubble, the sender sees the error and can fix it.
    await admin.from('messages').delete().eq('id', rowId)
    await settleOutbound(admin, { ...entry, message_id: null }, outcome)
    console.error('[email] send failed:', outcome.error)
    if (/bounced or complained/.test(outcome.error)) throw new ChannelSendError('bad_request', outcome.error, 409)
    throw new ChannelSendError('send_failed', 'The email could not be sent. Try again.', 502)
  }
  const state = await settleOutbound(admin, entry, outcome)
  if (state === 'queued' && outcome.state === 'queued') await enqueueOutbound(outboundId, outcome.waitMs)

  await db
    .from('conversations')
    .update({ last_message_text: text.slice(0, 200), last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', conversationId)
  const row = data as { id: string; message_id: string }
  return { messageId: row.id, externalId: row.message_id, ...(state === 'sent' ? {} : { queued: true }) }
}
