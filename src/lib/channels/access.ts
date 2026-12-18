import type { SupabaseClient } from '@supabase/supabase-js'

import { getEntitlements } from '@/lib/billing/entitlements'
import { DEFAULT_ON_FEATURES } from '@/lib/billing/plans'
import { catalogItem } from '@/lib/integrations/catalog'
import { flagKey, isLive } from '@/lib/integrations/live'
import { metaValue } from '@/lib/platform-config'

import { CHANNEL_IDS, DEFAULT_WORKSPACE_CHANNELS, pickableChannels, visibleChannels, type ChannelId } from './registry'

// Server side of the opt-in channel rules (the pure rules live in registry.ts).
// Every function takes the service-role client and an account id the caller has
// already been authorised for.

/** Shipped, per the integrations catalog. */
function availableChannels(): ChannelId[] {
  return CHANNEL_IDS.filter((c) => catalogItem(c)?.status === 'available')
}

/** The admin console's on/off switch (Integrations → Channels). No value = on. */
async function offeredChannels(db: SupabaseClient): Promise<ChannelId[]> {
  const on = await Promise.all(CHANNEL_IDS.map(async (c) => isLive(await metaValue(flagKey(c), db).catch(() => undefined))))
  return CHANNEL_IDS.filter((_, i) => on[i])
}

/** Preselected at onboarding: the admin's choice, else WhatsApp and website chat. */
export async function defaultChannels(db: SupabaseClient): Promise<ChannelId[]> {
  const flags = await Promise.all(
    CHANNEL_IDS.map((c) => metaValue(`INTEGRATION_DEFAULT_${c.toUpperCase()}`, db).catch(() => undefined)),
  )
  return CHANNEL_IDS.filter((c, i) => (flags[i] ? flags[i] === 'true' : DEFAULT_WORKSPACE_CHANNELS.includes(c)))
}

async function planChannels(db: SupabaseClient, accountId: string): Promise<ChannelId[]> {
  const { features } = await getEntitlements(db, accountId)
  return CHANNEL_IDS.filter((c) => features[`channel_${c}`] ?? DEFAULT_ON_FEATURES.includes(`channel_${c}`))
}

/** Channels with something set up on them, which must stay visible. */
export async function connectedChannels(db: SupabaseClient, accountId: string): Promise<ChannelId[]> {
  const [{ count }, { data: forms }, { data: domain }] = await Promise.all([
    db.from('whatsapp_config').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
    db.from('forms').select('settings').eq('account_id', accountId).eq('kind', 'support').eq('status', 'active').is('archived_at', null),
    db.from('email_sending_domains').select('id').eq('account_id', accountId).maybeSingle(),
  ])
  const liveChat = ((forms ?? []) as { settings: { widget?: { mode?: string } } | null }[]).some(
    (f) => f.settings?.widget?.mode === 'live_chat',
  )
  return [...((count ?? 0) > 0 ? (['whatsapp'] as const) : []), ...(liveChat ? (['web_chat'] as const) : []), ...(domain ? (['email'] as const) : [])]
}

export interface ChannelState {
  /** What the workspace saved (empty = not picked yet). */
  picked: ChannelId[]
  pickable: ChannelId[]
  connected: ChannelId[]
  visible: ChannelId[]
}

export async function channelState(db: SupabaseClient, accountId: string): Promise<ChannelState> {
  const [{ data }, offered, inPlan, connected] = await Promise.all([
    db.from('accounts').select('channels').eq('id', accountId).maybeSingle(),
    offeredChannels(db),
    planChannels(db, accountId),
    connectedChannels(db, accountId),
  ])
  const picked = ((data as { channels?: ChannelId[] | null } | null)?.channels ?? []) as ChannelId[]
  const pickable = pickableChannels({ available: availableChannels(), offered, inPlan })
  // Early access: a channel still marked "coming soon" shows for a workspace we ticked it for in the admin console
  // (customers cannot pick it themselves), as long as it is switched on and in their plan.
  const early = picked.filter((c) => !availableChannels().includes(c) && offered.includes(c) && inPlan.includes(c))
  return { picked, pickable, connected, visible: visibleChannels({ picked, pickable: [...pickable, ...early], connected }) }
}

export class ChannelUnavailableError extends Error {
  readonly status = 403 as const
  constructor(readonly channel: ChannelId) {
    super(`${catalogItem(channel)?.name ?? channel} isn't available on your workspace.`)
    this.name = 'ChannelUnavailableError'
  }
}

/** For connect routes: refuse a NEW connection on a channel that is switched off or not in the plan. */
export async function assertCanConnectChannel(db: SupabaseClient, accountId: string, channel: ChannelId): Promise<void> {
  const [offered, inPlan] = await Promise.all([offeredChannels(db), planChannels(db, accountId)])
  if (!offered.includes(channel) || !inPlan.includes(channel)) throw new ChannelUnavailableError(channel)
}

export type SaveChannelsResult =
  | { ok: true; channels: ChannelId[] }
  | { ok: false; reason: 'unavailable' | 'connected'; channel: ChannelId }

/** Save the workspace's pick. A connected channel cannot be removed, and only pickable ones can be added. */
export async function saveChannels(db: SupabaseClient, accountId: string, channels: ChannelId[]): Promise<SaveChannelsResult> {
  const state = await channelState(db, accountId)
  const stillConnected = state.connected.find((c) => !channels.includes(c))
  if (stillConnected) return { ok: false, reason: 'connected', channel: stillConnected }
  const current: readonly ChannelId[] = state.picked.length > 0 ? state.picked : DEFAULT_WORKSPACE_CHANNELS
  const blocked = channels.find((c) => !state.pickable.includes(c) && !current.includes(c) && !state.connected.includes(c))
  if (blocked) return { ok: false, reason: 'unavailable', channel: blocked }
  const { error } = await db.from('accounts').update({ channels }).eq('id', accountId)
  if (error) throw new Error(`Could not save channels: ${error.message}`)
  return { ok: true, channels }
}
