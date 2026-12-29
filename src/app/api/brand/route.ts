// ============================================================
// /api/brand - the workspace's brand (Brand Library).
//
//   GET          → { brand }   (any member; null when none is saved)
//   PUT { brand } → { brand }  (admin+; colours, https links and fonts are checked)
// ============================================================

import { withEmail } from '@/lib/channels/email/route-helpers'
import { getBrand, saveBrand } from '@/lib/brand/store'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  return withEmail('viewer', async (accountId) => ({ brand: await getBrand(supabaseAdmin(), accountId) }), { read: true })
}

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => null)) as { brand?: unknown } | null
  return withEmail('admin', async (accountId) => ({ brand: await saveBrand(supabaseAdmin(), accountId, body?.brand) }))
}
