'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Mail, MessageCircle, MessageSquare } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import type { RowChannel } from '@/lib/broadcasts/rows';
import { cn } from '@/lib/utils';

const ROUTE: Record<RowChannel, string> = { whatsapp: '/broadcasts/new', email: '/broadcasts/email/new', sms: '/broadcasts/sms/new' };
const ICON = { whatsapp: MessageCircle, email: Mail, sms: MessageSquare } as const;
const TONE: Record<RowChannel, string> = { whatsapp: 'bg-[#25D366]/15 text-[#25D366]', email: 'bg-blue-500/15 text-blue-500', sms: 'bg-violet-500/15 text-violet-500' };

/** The channels this workspace can send a campaign on right now. */
export function useBroadcastChannels(): { channels: RowChannel[]; ready: boolean } {
  const { channels: enabled, smsAvailable } = useAuth();
  const gate = useFeatureGate();
  return useMemo(() => {
    const list: RowChannel[] = [];
    if (enabled === null || enabled.includes('whatsapp')) list.push('whatsapp');
    if (enabled !== null && enabled.includes('email') && gate('action.emailCampaign')) list.push('email');
    if (smsAvailable && gate('action.smsCampaign')) list.push('sms');
    return { channels: list, ready: smsAvailable !== null };
  }, [enabled, gate, smsAvailable]);
}

/**
 * The "where do you want to send" step: WhatsApp, email or SMS. `start()` opens the picker, or goes straight on when
 * only one channel is available. With `contacts` the wizards open with the people chosen in Contacts (handed over
 * through sessionStorage by the caller) and the picker says how many.
 */
export function useNewBroadcast(options: { contacts?: number } = {}): { start: (contacts?: number) => void; dialog: ReactNode } {
  const router = useRouter();
  const t = useTranslations('Broadcasts.list');
  const { channels, ready } = useBroadcastChannels();
  const [open, setOpen] = useState(false);
  // How many people were handed over: given when starting (one row, or the selection), else from the option.
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const count = picked ?? options.contacts;
  const suffix = count ? '?audience=contacts' : '';

  const go = (channel: RowChannel) => {
    setOpen(false);
    router.push(`${ROUTE[channel]}${suffix}`);
  };
  // While the SMS answer is still on its way the picker opens (and fills in), rather than skipping past a channel.
  const start = (contacts?: number) => {
    setPicked(contacts);
    // `go` reads the suffix of this render, so a single available channel is opened with the right one directly.
    if (ready && channels.length === 1) {
      setOpen(false);
      router.push(`${ROUTE[channels[0]!]}${(contacts ?? options.contacts) ? '?audience=contacts' : ''}`);
    } else setOpen(true);
  };

  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('createTitle')}</DialogTitle>
          <DialogDescription>{count ? t('createContacts', { count }) : t('createHint')}</DialogDescription>
        </DialogHeader>
        <div className={cn('grid gap-3', channels.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
          {channels.map((c) => {
            const Icon = ICON[c];
            return (
              <button
                key={c}
                type="button"
                onClick={() => go(c)}
                className="border-border hover:border-primary hover:bg-muted/50 focus-visible:ring-ring flex flex-col items-center gap-3 rounded-xl border p-5 text-center transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <span className={cn('flex size-14 items-center justify-center rounded-2xl', TONE[c])}>
                  <Icon className="size-7" aria-hidden />
                </span>
                <span className="text-sm font-semibold">{t(`channel_${c}`)}</span>
                <span className="text-muted-foreground text-xs">{t(`channelHint_${c}`)}</span>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );

  return { start, dialog };
}
