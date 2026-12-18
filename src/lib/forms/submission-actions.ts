// What can be done to one stored lead, shared by the dashboard route and the public API.
import type { SupabaseClient } from '@supabase/supabase-js'

import { setContactBlocked } from '@/lib/contacts/block-write'
import { FORM_COLUMNS } from '@/lib/forms/public-config'
import { monthlyRoom } from '@/lib/forms/release'
import { FormError } from '@/lib/forms/server'
import { reprocessSubmission } from '@/lib/forms/submit'
import type { FormRow } from '@/lib/forms/types'

export type StoredSubmission = Parameters<typeof reprocessSubmission>[2] & {
  contact_id: string | null
  outcome: string
}

export async function loadSubmission(db: SupabaseClient, accountId: string, formId: string, sid: string) {
  const { data: form } = await db.from('forms').select(FORM_COLUMNS).eq('id', formId).eq('account_id', accountId).maybeSingle()
  if (!form) throw new FormError('Form not found', 404)
  const { data: sub } = await db
    .from('form_submissions')
    .select('*')
    .eq('id', sid)
    .eq('form_id', formId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!sub) throw new FormError('Submission not found', 404)
  return { form: form as FormRow, sub: sub as unknown as StoredSubmission }
}

export interface SubmissionAction {
  /** Writes made as the caller (row-level security applies in the dashboard). */
  db: SupabaseClient
  /** Service-role client for blocking and the follow-up work. */
  admin: SupabaseClient
  accountId: string
  userId: string | null
  form: FormRow
  sub: StoredSubmission
  action: unknown
  blockNumber?: boolean
  /** Refuse to release a held lead when the plan has no room left (the public API does this). */
  enforceQuota?: boolean
}

/** spam | retry | release. Returns the follow-up to run after the response, if there is one. */
export async function applySubmissionAction(a: SubmissionAction): Promise<(() => Promise<void>) | null> {
  const { db, admin, accountId, form, sub } = a
  if (a.action === 'spam') {
    await db.from('form_submissions').update({ outcome: 'spam', reject_reason: 'marked_spam' }).eq('id', sub.id).eq('account_id', accountId)
    if (a.blockNumber && sub.contact_id) {
      await setContactBlocked(admin, { accountId, contactId: sub.contact_id, blocked: true, reason: 'manual', userId: a.userId })
    }
    return null
  }

  if (a.action === 'retry' || a.action === 'release') {
    const release = a.action === 'release'
    if (release && sub.outcome !== 'held') throw new FormError('Only held leads can be released', 400)
    if (!release && sub.outcome !== 'accepted') throw new FormError('Only accepted leads can be retried', 400)
    if (release) {
      if (a.enforceQuota && (await monthlyRoom(admin, accountId)) === 0) {
        throw new FormError('Your plan has no room for more leads this month', 402)
      }
      await admin.from('form_submissions').update({ outcome: 'accepted' }).eq('id', sub.id).eq('account_id', accountId)
    }
    return async () => {
      try {
        await reprocessSubmission(admin, form, sub, { onlyFailed: !release })
      } catch (err) {
        console.error('[forms] reprocess failed:', err)
      }
    }
  }
  throw new FormError('Unknown action', 400)
}
