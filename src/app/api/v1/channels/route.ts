// GET /api/v1/channels (workspace:read) - where this workspace talks to customers: its WhatsApp connections (never their
// credentials). `phone` is what you pass as `from` to send from that number. Website live chat widgets are forms: use /forms.
import { requireApiKey } from '@/lib/auth/api-context'
import { fail, ok, toApiErrorResponse } from '@/lib/api/v1/respond'

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'workspace:read')
    const { data, error } = await ctx.supabase
      .from('whatsapp_config')
      .select('id, label, display_phone_number, verified_name, status, mode, signup_type, connected_at, last_registration_error')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: true })
    if (error) return fail('internal', 'Failed to list channels', 500)
    return ok({
      whatsapp: (data ?? []).map((c) => ({
        id: c.id, label: c.label ?? null, phone: c.display_phone_number ?? null, business_name: c.verified_name ?? null,
        status: c.status ?? null, mode: c.mode ?? null, connected_at: c.connected_at ?? null, problem: c.last_registration_error ?? null,
      })),
    })
  } catch (err) {
    return toApiErrorResponse(err)
  }
}
