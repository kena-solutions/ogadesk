import type { SupabaseClient } from '@supabase/supabase-js'

import { EmailDomainError } from '@/lib/channels/email/domains'

export const BUCKET = 'template-images'
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** The picture type, read from the file's own first bytes (the browser's label is not trusted). */
export function sniffImage(bytes: Uint8Array): { ext: string; type: string } | null {
  const is = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (is(0x89, 0x50, 0x4e, 0x47)) return { ext: 'png', type: 'image/png' }
  if (is(0xff, 0xd8, 0xff)) return { ext: 'jpg', type: 'image/jpeg' }
  if (is(0x47, 0x49, 0x46, 0x38)) return { ext: 'gif', type: 'image/gif' }
  if (is(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return { ext: 'webp', type: 'image/webp' }
  return null
}

/** Stores one picture for the workspace and returns its public https address. */
export async function uploadTemplateImage(db: SupabaseClient, accountId: string, file: Blob): Promise<string> {
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) throw new EmailDomainError('invalid', 400)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const kind = sniffImage(bytes)
  if (!kind) throw new EmailDomainError('invalid', 400)
  const path = `account-${accountId}/${crypto.randomUUID()}.${kind.ext}`
  const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: kind.type, cacheControl: '31536000', upsert: false })
  if (error) throw new Error(`Could not store the image: ${error.message}`)
  return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}
