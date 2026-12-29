import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Mail, MessageSquare, Palette, Plus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { TemplateManager, type TemplateManagerHandle, type TemplateManagerState } from '@/components/settings/template-manager';
import { TemplatesTable } from '@/components/templates/templates-table';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Kind = 'whatsapp' | 'email' | 'sms';

/** One Templates page for every channel the workspace uses: one table, and one "Create template" button. */
export function TemplatesHub() {
  const t = useTranslations('TemplatesHub');
  const tw = useTranslations('Settings.templates');
  const router = useRouter();
  const featureOn = useFeatureGate();
  const { channels, canEditSettings, smsAvailable } = useAuth();
  // SMS shows when the platform offers it here: the list answering 403 (offered, then switched off) hides it for this visit.
  const [forcedOff, setForcedOff] = useState(false);
  const smsOn = smsAvailable === true && !forcedOff;
  // `channels` is null while loading: show WhatsApp then, as the rest of the app does.
  const whatsappOn = channels === null || channels.includes('whatsapp');
  const emailOn = Boolean(channels?.includes('email'));
  const kinds: Kind[] = [...(whatsappOn ? (['whatsapp'] as const) : []), ...(emailOn ? (['email'] as const) : []), ...(smsOn ? (['sms'] as const) : [])];
  const [dialog, setDialog] = useState(false);
  const [signal, setSignal] = useState(0);
  const handle = useRef<TemplateManagerHandle | null>(null);
  const [wa, setWa] = useState<TemplateManagerState>({ templates: [], loading: true, syncing: false });
  const choose: Record<Kind, string> = { whatsapp: t('chooseWhatsapp'), email: t('chooseEmail'), sms: t('chooseSms') };

  function create(kind: Kind) {
    setDialog(false);
    if (kind === 'sms' || kind === 'email') return router.push(`/message-templates/${kind}/new`);
    setSignal((n) => n + 1);
  }

  return (
    <div className="space-y-6">
      <TemplatesTable
        whatsapp={wa.loading ? null : wa.templates}
        whatsappOn={whatsappOn}
        emailOn={emailOn}
        smsOn={smsOn}
        onSmsUnavailable={() => setForcedOff(true)}
        handle={handle}
        reloadSignal={0}
        actions={
          canEditSettings ? (
            <>
              {whatsappOn ? (
                <Button variant="outline" disabled={wa.syncing} onClick={() => handle.current?.sync()}>
                  {wa.syncing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {tw('syncFromMeta')}
                </Button>
              ) : null}
              {emailOn && featureOn('settings.brandLibrary') ? (
                <Link href="/message-templates/brand" className={cn(buttonVariants({ variant: 'outline' }))}>
                  <Palette className="size-4" /> {t('brandLibrary')}
                </Link>
              ) : null}
              <Button onClick={() => setDialog(true)}>
                <Plus className="size-4" /> {t('create')}
              </Button>
            </>
          ) : null
        }
      />
      {/* After the table, so its empty box adds no space above the toolbar. */}
      {whatsappOn ? <TemplateManager embedded headless handle={handle} onState={setWa} createSignal={signal} /> : null}

      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('createTitle')}</DialogTitle>
            <DialogDescription>{t('createDescription')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            {kinds.map((k) => (
              <button key={k} type="button" onClick={() => create(k)} className="hover:bg-muted flex items-center gap-3 rounded-xl border p-4 text-left text-sm font-medium transition-colors">
                {k === 'email' ? <Mail className="size-5" /> : <MessageSquare className="size-5" />}
                {choose[k]}
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
