'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Mail, MessageSquare, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';

import { EmailTemplates } from '@/components/settings/email-templates';
import { TemplateManager } from '@/components/settings/template-manager';
import { SmsTemplatesList } from '@/components/templates/sms-templates-list';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';

type Kind = 'whatsapp' | 'email' | 'sms';

function WhatsAppGlyph({ className }: { className?: string }) {
  return <MessageSquare className={className} />;
}

/** One Templates page for every channel the workspace uses: a tab each, and one "Create template" button. */
export function TemplatesHub() {
  const t = useTranslations('TemplatesHub');
  const router = useRouter();
  const { channels, canEditSettings } = useAuth();
  // SMS shows only while the platform offers it: its list answers 403 when it does not.
  const [smsOn, setSmsOn] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/templates/sms', { cache: 'no-store' })
      .then((r) => !cancelled && setSmsOn(r.ok))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  // `channels` is null while loading: show WhatsApp then, as the rest of the app does.
  const kinds: Kind[] = [
    ...(channels === null || channels.includes('whatsapp') ? (['whatsapp'] as const) : []),
    ...(channels?.includes('email') ? (['email'] as const) : []),
    ...(smsOn ? (['sms'] as const) : []),
  ];
  const [picked, setPicked] = useState<Kind>('whatsapp');
  const tab: Kind = kinds.includes(picked) ? picked : (kinds[0] ?? 'whatsapp');
  const [dialog, setDialog] = useState(false);
  const [signals, setSignals] = useState({ whatsapp: 0, email: 0 });
  const label: Record<Kind, string> = { whatsapp: t('tabWhatsapp'), email: t('tabEmail'), sms: t('tabSms') };
  const choose: Record<Kind, string> = { whatsapp: t('chooseWhatsapp'), email: t('chooseEmail'), sms: t('chooseSms') };

  function create(kind: Kind) {
    setDialog(false);
    if (kind === 'sms') return router.push('/message-templates/sms/new');
    setPicked(kind);
    setSignals((s) => ({ ...s, [kind]: s[kind] + 1 }));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {canEditSettings ? (
          <Button onClick={() => setDialog(true)}>
            <Plus className="size-4" /> {t('create')}
          </Button>
        ) : null}
      </div>

      {kinds.length > 1 ? (
        <div role="tablist" className="flex gap-1 border-b">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setPicked(k)}
              className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors', tab === k ? 'border-primary text-primary' : 'text-muted-foreground hover:text-foreground border-transparent')}
            >
              {label[k]}
            </button>
          ))}
        </div>
      ) : null}

      {tab === 'whatsapp' ? <TemplateManager embedded createSignal={signals.whatsapp} /> : null}
      {tab === 'email' ? <EmailTemplates canEdit={canEditSettings} createSignal={signals.email} /> : null}
      {tab === 'sms' ? <SmsTemplatesList onUnavailable={() => setSmsOn(false)} /> : null}

      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('createTitle')}</DialogTitle>
            <DialogDescription>{t('createDescription')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            {kinds.map((k) => (
              <button key={k} type="button" onClick={() => create(k)} className="hover:bg-muted flex items-center gap-3 rounded-xl border p-4 text-left text-sm font-medium transition-colors">
                {k === 'email' ? <Mail className="size-5" /> : k === 'sms' ? <MessageSquare className="size-5" /> : <WhatsAppGlyph className="size-5" />}
                {choose[k]}
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
