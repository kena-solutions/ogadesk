import type { Conversation, Contact, Tag } from "@/types";
import { channelOf, type ChannelId } from "@/lib/channels/registry";

/**
 * Conversation select that embeds the contact plus its tags, so the Inbox
 * can filter conversations by contact tag without a second round-trip.
 * `contact_tags(tags(*))` returns the join rows; {@link normalizeConversation}
 * flattens them onto `contact.tags`.
 */
export const CONVERSATION_SELECT =
  "*, contact:contacts(*, contact_tags(tags(*)))";

/** Raw shape returned by {@link CONVERSATION_SELECT} before flattening. */
type RawContact = Contact & { contact_tags?: { tags: Tag | null }[] };
type RawConversation = Omit<Conversation, "contact"> & {
  contact?: RawContact | null;
};

/**
 * Flatten the embedded `contact_tags(tags(*))` join into `contact.tags`.
 * Safe to call on rows fetched with {@link CONVERSATION_SELECT}; a row with
 * no contact (e.g. a freshly-inserted conversation) passes through untouched.
 */
export function normalizeConversation(raw: RawConversation): Conversation {
  const rawContact = raw.contact;
  if (!rawContact) return raw as Conversation;

  const { contact_tags, ...contact } = rawContact;
  return {
    ...raw,
    contact: {
      ...contact,
      tags: (contact_tags ?? [])
        .map((ct) => ct.tags)
        .filter((t): t is Tag => t != null),
    },
  };
}

export function normalizeConversations(
  rows: RawConversation[],
): Conversation[] {
  return rows.map(normalizeConversation);
}

export interface ContactFilters {
  /** Tag ids; a conversation matches if its contact has ANY of them (OR). */
  tagIds: string[];
  /** Exact company match, or null for no company filter. */
  company: string | null;
}

/**
 * Channel filter: empty selection = every channel. Rows without a channel
 * (pre-086) count as WhatsApp.
 */
export function matchesChannelFilter(
  conversation: Conversation,
  channels: readonly ChannelId[],
): boolean {
  if (channels.length === 0) return true;
  return channels.includes(channelOf(conversation));
}

/**
 * What the Channel filter has selected. `channels` = a whole channel (every thread on it); `sourceIds` = one connection
 * of a channel (a WhatsApp number's `whatsapp_config` id, a live-chat widget's form id, ...).
 */
export interface ChannelSelection {
  channels: readonly ChannelId[];
  sourceIds: readonly string[];
}

/** The connection a thread belongs to: its WhatsApp number or its live-chat widget; null when none is recorded. */
export function sourceIdOf(conversation: Conversation): string | null {
  return channelOf(conversation) === "whatsapp"
    ? (conversation.whatsapp_config_id ?? null)
    : (conversation.form_id ?? null);
}

/**
 * Channel filter with connections. Selections are a UNION: a thread shows if its whole channel is selected OR its own
 * connection is. (Different channels are different things, so picking Live chat and a WhatsApp number shows both.)
 * An empty selection shows everything.
 */
export function matchesChannelSelection(conversation: Conversation, sel: ChannelSelection): boolean {
  if (sel.channels.length === 0 && sel.sourceIds.length === 0) return true;
  if (sel.channels.includes(channelOf(conversation))) return true;
  const source = sourceIdOf(conversation);
  return !!source && sel.sourceIds.includes(source);
}

/**
 * Whether a conversation passes the contact-based Inbox filters (issue #272).
 * Empty `tagIds` and null `company` are no-ops, so the default (no filters)
 * always matches. Tags use OR logic, consistent with Broadcast audiences.
 */
export function matchesContactFilters(
  conversation: Conversation,
  { tagIds, company }: ContactFilters,
): boolean {
  if (tagIds.length > 0) {
    const contactTagIds = conversation.contact?.tags ?? [];
    if (!contactTagIds.some((t) => tagIds.includes(t.id))) return false;
  }

  if (company !== null && conversation.contact?.company?.trim() !== company) {
    return false;
  }

  return true;
}
