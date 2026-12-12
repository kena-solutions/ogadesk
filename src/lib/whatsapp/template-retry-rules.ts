// Pure rule (safe for client components): can this template be sent to WhatsApp again from what is stored?
//   * never reached Meta (a draft left by a failed submission) -> yes
//   * a rejected authentication template (its wording can't be edited) -> yes, it is replaced
export function canRetryTemplate(t: {
  status?: string | null
  meta_template_id?: string | null
  category?: string | null
}): boolean {
  const unsubmittedDraft = !t.meta_template_id && (t.status ?? 'DRAFT') === 'DRAFT'
  const rejectedAuth = t.status === 'REJECTED' && t.category === 'Authentication'
  return unsubmittedDraft || rejectedAuth
}
