import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { submitTemplateForAccount } from '@/lib/whatsapp/template-submit'
import { deleteTemplateForAccount } from '@/lib/whatsapp/template-delete'
import { canRetryTemplate } from '@/lib/whatsapp/template-retry-rules'
import type { TemplatePayload } from '@/lib/whatsapp/template-validators'

// Try a template that did not make it to WhatsApp again, from what is already stored:
//   * never reached Meta (a draft with a submission error)         -> submit it again
//   * an authentication template Meta rejected (its wording can't be edited) -> remove it and submit a fresh one
// (the rule itself lives in template-retry-rules.ts so the UI can share it)
// Anything else is edited from the Templates page (rejected / paused) or needs no retry.

type Row = {
  id: string; name: string; category: string; language: string; status: string | null; meta_template_id: string | null
  whatsapp_config_id: string | null; header_type: string | null; header_content: string | null; header_media_url: string | null
  header_handle: string | null; body_text: string; footer_text: string | null; buttons: unknown; sample_values: unknown; auth_config: unknown
}

export async function retryTemplateForAccount(db: SupabaseClient, accountId: string, userId: string, id: string): Promise<Response> {
  const { data } = await db.from('message_templates').select('*').eq('id', id).eq('account_id', accountId).maybeSingle()
  const row = data as Row | null
  if (!row) return NextResponse.json({ error: 'Template not found.' }, { status: 404 })
  if (!canRetryTemplate(row)) {
    return NextResponse.json({ error: 'This template was already sent to WhatsApp. Edit it from the Templates page instead.' }, { status: 400 })
  }

  if (row.meta_template_id) {
    // Rejected authentication template: Meta won't take an edit, so replace it.
    const del = await deleteTemplateForAccount(db, accountId, id)
    if (!del.ok) return NextResponse.json({ error: del.message }, { status: del.status })
  }

  // Authentication templates have fixed wording: the stored footer / button / body are what WhatsApp's rules produced
  // from auth_options, and sending them back is rejected. Resubmit from the options alone.
  const payload = (row.category === 'Authentication'
    ? {
        name: row.name,
        category: row.category,
        language: row.language,
        body_text: '',
        auth_options: row.auth_config ?? undefined,
        whatsapp_config_id: row.whatsapp_config_id ?? undefined,
      }
    : {
        name: row.name,
        category: row.category,
        language: row.language,
        header_type: row.header_type ?? undefined,
        header_content: row.header_content ?? undefined,
        header_media_url: row.header_media_url ?? undefined,
        header_handle: row.header_handle ?? undefined,
        body_text: row.body_text,
        footer_text: row.footer_text ?? undefined,
        buttons: row.buttons ?? undefined,
        sample_values: row.sample_values ?? undefined,
        whatsapp_config_id: row.whatsapp_config_id ?? undefined,
      }) as unknown as TemplatePayload
  return submitTemplateForAccount(db, accountId, userId, payload)
}
