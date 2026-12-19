// ============================================================
// Channels: where a conversation lives. One entry per channel drives the inbox
// (badge, filter, composer controls) and the send engines (what a channel can
// carry). Adding a channel = a new id here, a CHECK widening migration, and a
// sender in src/lib/channels/dispatch.ts.
// ============================================================

export const CHANNEL_IDS = ['whatsapp', 'web_chat', 'email'] as const
export type ChannelId = (typeof CHANNEL_IDS)[number]
export const DEFAULT_CHANNEL: ChannelId = 'whatsapp'

export type ChannelMediaKind = 'image' | 'video' | 'audio' | 'document'

export interface ChannelCapabilities {
  /** Pre-approved message templates (WhatsApp only). */
  templates: boolean
  /** Interactive buttons / lists. */
  interactive: boolean
  /** Recorded voice notes. */
  voiceNotes: boolean
  /** Emoji reactions on a message. */
  reactions: boolean
  /** Hours after the customer's last message during which free-form replies are allowed; null = no limit. */
  replyWindowHours: number | null
  /** Media kinds a message can carry. */
  mediaKinds: readonly ChannelMediaKind[]
}

export interface ChannelDef {
  id: ChannelId
  /** i18n key under the `Channels` namespace. */
  labelKey: string
  capabilities: ChannelCapabilities
}

export const CHANNELS: Record<ChannelId, ChannelDef> = {
  whatsapp: {
    id: 'whatsapp',
    labelKey: 'whatsapp',
    capabilities: {
      templates: true,
      interactive: true,
      voiceNotes: true,
      reactions: true,
      replyWindowHours: 24,
      mediaKinds: ['image', 'video', 'audio', 'document'],
    },
  },
  web_chat: {
    id: 'web_chat',
    labelKey: 'web_chat',
    capabilities: {
      templates: false,
      interactive: true,
      voiceNotes: false,
      reactions: false,
      replyWindowHours: null,
      mediaKinds: ['image'],
    },
  },
  // Mail to a workspace's mailbox lands here; teammates reply in text.
  email: {
    id: 'email',
    labelKey: 'email',
    capabilities: {
      templates: false,
      interactive: false,
      voiceNotes: false,
      reactions: false,
      replyWindowHours: null,
      // Replies are text only for now; attachments are received.
      mediaKinds: [],
    },
  },
}

// ------------------------------------------------------------
// Opt-in: which channels a workspace can pick, and which it sees
// ------------------------------------------------------------

/** What a workspace that has not picked yet gets. Email is never implied. */
export const DEFAULT_WORKSPACE_CHANNELS: readonly ChannelId[] = ['whatsapp', 'web_chat']

/** A channel can be picked when it has shipped, the platform offers it and the plan includes it. */
export function pickableChannels(input: {
  available: readonly ChannelId[]
  offered: readonly ChannelId[]
  inPlan: readonly ChannelId[]
}): ChannelId[] {
  return CHANNEL_IDS.filter((c) => input.available.includes(c) && input.offered.includes(c) && input.inPlan.includes(c))
}

/**
 * A workspace sees what it picked (while still pickable) plus whatever it has
 * connected, so switching a channel off never hides one that is receiving messages.
 */
export function visibleChannels(input: {
  picked: readonly string[]
  pickable: readonly ChannelId[]
  connected: readonly ChannelId[]
}): ChannelId[] {
  const picked: readonly string[] = input.picked.length > 0 ? input.picked : DEFAULT_WORKSPACE_CHANNELS
  return CHANNEL_IDS.filter((c) => input.connected.includes(c) || (picked.includes(c) && input.pickable.includes(c)))
}

/** Parse a list of channel ids from a request body: at least one, all known. */
export function parseChannels(raw: unknown): { ok: true; channels: ChannelId[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "'channels' must be a non-empty array" }
  const unknown = raw.find((v) => !isChannelId(v))
  if (unknown !== undefined) return { ok: false, error: `Unknown channel '${String(unknown)}'` }
  return { ok: true, channels: CHANNEL_IDS.filter((c) => raw.includes(c)) }
}

export function isChannelId(value: unknown): value is ChannelId {
  return typeof value === 'string' && (CHANNEL_IDS as readonly string[]).includes(value)
}

/** The channel of a conversation row; rows that predate channels are WhatsApp. */
export function channelOf(conversation: { channel?: string | null } | null | undefined): ChannelId {
  const c = conversation?.channel
  return isChannelId(c) ? c : DEFAULT_CHANNEL
}

export function channelCapabilities(
  conversationOrId: { channel?: string | null } | ChannelId | null | undefined,
): ChannelCapabilities {
  const id = typeof conversationOrId === 'string' ? conversationOrId : channelOf(conversationOrId)
  return CHANNELS[isChannelId(id) ? id : DEFAULT_CHANNEL].capabilities
}
