// ============================================================
// /api/templates/email/saved - blocks and sections saved from the email editor.
//
//   GET                  → { saved }                 (any member)
//   POST { name, blocks } → { saved }                (admin+)
//   DELETE ?id=          → { ok }                    (admin+)
// ============================================================

import { rowId } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { listSavedBlocks, removeSavedBlocks, saveBlocks } from '@/lib/templates/saved-blocks'

export async function GET() {
  return withEmail('viewer', async (accountId) => ({ saved: await listSavedBlocks(supabaseAdmin(), accountId) }))
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { name?: unknown; blocks?: unknown } | null
  return withEmail('admin', async (accountId, userId) => ({ saved: await saveBlocks(supabaseAdmin(), accountId, userId, body?.name, body?.blocks) }))
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id')
  return withEmail('admin', async (accountId) => {
    await removeSavedBlocks(supabaseAdmin(), accountId, rowId(id))
    return { ok: true }
  })
}
