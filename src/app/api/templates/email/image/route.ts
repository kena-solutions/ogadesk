// POST multipart `file` → { url }: a picture for an email template (admin+). Images only, 5 MB.

import { EmailDomainError } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { uploadTemplateImage } from '@/lib/templates/image-upload'

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  return withEmail('admin', async (accountId) => {
    if (!(file instanceof Blob)) throw new EmailDomainError('invalid', 400)
    return { url: await uploadTemplateImage(supabaseAdmin(), accountId, file) }
  })
}
