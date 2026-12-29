'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { appVisitorId, platformFrameUrl } from '@/lib/platform-forms'
import { PlatformFrame } from './platform-frame'

export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('Header')
  const { user, profile } = useAuth()
  // Built once when the dialog opens, so a profile refresh does not reload a half-written form.
  const [src] = useState(() => platformFrameUrl('feedback', { name: profile?.full_name, email: profile?.email, phone: profile?.phone, visitorId: user ? appVisitorId(localStorage, user.id) : null }))
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('menuFeedback')}</DialogTitle>
        </DialogHeader>
        <PlatformFrame src={src} title={t('menuFeedback')} />
      </DialogContent>
    </Dialog>
  )
}
