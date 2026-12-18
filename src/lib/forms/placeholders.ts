// Example text shown in an empty field. The built-in fields have a default (in the form's language); the owner can
// edit it per field, or hide it for one field, and the form-wide switch turns the defaults off.
import { examplePhone } from './phone'
import { stringsFor } from './public-strings'

/** The default example text for a field kind, or undefined when it has none (custom fields, choices...). */
export function defaultPlaceholder(kind: string, language: string | undefined | null, country = 'NG'): string | undefined {
  const t = stringsFor(language)
  switch (kind) {
    case 'name':
      return t.placeholderName
    case 'email':
      return t.placeholderEmail
    case 'company':
      return t.placeholderCompany
    case 'message':
      return t.placeholderMessage
    case 'phone':
      return examplePhone(country) || undefined
    default:
      return undefined
  }
}

/** What the visitor sees: hidden field -> nothing; the owner's own text wins; else the default when the form shows them. */
export function resolvePlaceholder(
  field: { kind: string; placeholder?: string; noPlaceholder?: boolean },
  formOn: boolean,
  language: string | undefined | null,
  country?: string,
): string | undefined {
  if (field.noPlaceholder) return undefined
  if (field.placeholder?.trim()) return field.placeholder
  return formOn ? defaultPlaceholder(field.kind, language, country) : undefined
}
