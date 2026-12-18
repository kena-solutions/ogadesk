// Editing the answers of a stored lead through the public API.
import { FormError } from '@/lib/forms/server'
import { parseFormFields, type FormRow } from '@/lib/forms/types'

type Answers = Record<string, { label: string; value: unknown }>

const isValue = (v: unknown) =>
  typeof v === 'string' ? v.length <= 5000
    : typeof v === 'number' || typeof v === 'boolean' || (Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string'))

/** Merge `{ <field id>: value }` into the stored answers. `null` removes an answer. */
export function editedAnswers(form: Pick<FormRow, 'fields'>, current: Answers, patch: unknown): Answers {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new FormError("'answers' must be an object of field id to value", 400)
  const fields = new Map(parseFormFields(form.fields).map((f) => [f.id, f]))
  const next: Answers = { ...current }
  for (const [id, value] of Object.entries(patch)) {
    const field = fields.get(id)
    if (!field && !(id in next)) throw new FormError(`'${id}' is not a field of this form`, 400)
    if (value === null) {
      delete next[id]
      continue
    }
    if (!isValue(value)) throw new FormError(`Invalid value for '${id}'`, 400)
    next[id] = { label: next[id]?.label ?? field?.label ?? id, value }
  }
  return next
}

/** The same columns `GET /forms/{id}/submissions` lists. */
export function serializeSubmission(sub: object) {
  const row = sub as Record<string, unknown>
  return Object.fromEntries(
    ['id', 'contact_id', 'answers', 'score', 'qualified', 'outcome', 'utm', 'country', 'referrer', 'created_at'].map((k) => [k, row[k] ?? null]),
  )
}
