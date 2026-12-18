// What happens when something notable occurs in a workspace. Callers invoke these
// from request handlers; every one is safe to await (it never throws) and does
// its slow work after the response has been sent.

import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { crmSyncAccount, crmTrack } from '@/lib/crm'
import { queueWhatsAppConnectedEmails } from '@/lib/email/queue'

function later(label: string, fn: () => Promise<unknown>) {
  const run = () =>
    fn().catch((err) => console.error(`[onboarding] ${label} failed:`, err instanceof Error ? err.message : err))
  try {
    after(run)
  } catch {
    // Outside a request (script/test): run it now.
    return run()
  }
}

/** A WhatsApp number was connected (manually or through Embedded Signup). */
export async function onWhatsAppConnected(
  accountId: string,
  configId: string,
  properties: Record<string, string | number | boolean> = {},
) {
  await crmTrack('whatsapp_connected', { accountId, properties })
  emailConnected(accountId, configId)
}

/** A number the workspace already had was connected again: same email, but it is not a new connection. */
export function onWhatsAppReconnected(accountId: string, configId: string) {
  emailConnected(accountId, configId)
}

function emailConnected(accountId: string, configId: string) {
  later('connected email', () => queueWhatsAppConnectedEmails(supabaseAdmin(), accountId, configId))
}

export async function onWhatsAppDisconnected(accountId: string) {
  await crmTrack('whatsapp_disconnected', { accountId })
}

export async function onApiKeyCreated(accountId: string, userId: string) {
  await crmTrack('api_key_created', { userId, accountId })
}

/** Team or plan facts changed: refresh everyone in the workspace. */
export async function onWorkspaceChanged(accountId: string) {
  await crmSyncAccount(accountId)
}
