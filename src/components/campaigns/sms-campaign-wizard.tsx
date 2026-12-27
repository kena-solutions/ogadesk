'use client';

import { useHandedOverContacts } from '@/hooks/use-handed-over-contacts';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Step2SelectAudience } from '@/components/broadcasts/step2-select-audience';
import { SmsCreditsBar } from '@/components/campaigns/sms-credits-bar';
import { STATUS_DOT } from '@/components/templates/sms-templates-list';
import { Button } from '@/components/ui/button';
import { isTooSoon, ScheduleField, toIso, useOpenedAt } from '@/components/campaigns/schedule-field';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useBroadcastSending } from '@/hooks/use-broadcast-sending';
import { serializeAudience, type AudienceConfig } from '@/lib/broadcast-audience';
import { estimate } from '@/lib/channels/sms/estimate';
import type { SmsTemplate } from '@/lib/templates/sms-templates';
import { cn } from '@/lib/utils';

type Info = { balance: number; free: number; sender: { id: string; value: string; kind: 'alphanumeric' | 'shortcode' } | null; creditsPerPart: number };
const ERRORS: Record<string, 'errNoRecipients' | 'errInvalid' | 'errNotFound' | 'errUnavailable' | 'smsErrNoSender' | 'errSchedule'> = {
  no_recipients: 'errNoRecipients', invalid_schedule: 'errSchedule', invalid: 'errInvalid', not_found: 'errNotFound', unavailable: 'errUnavailable', no_sender: 'smsErrNoSender',
};
const today = () => new Date().toISOString().slice(0, 10);

/** Three steps: pick a ready SMS template, pick who gets it, check and send. */
export function SmsCampaignWizard() {
  const t = useTranslations('EmailCampaigns');
  const router = useRouter();
  const { resolveAudience } = useBroadcastSending();
  const [step, setStep] = useState(0);
  const [templates, setTemplates] = useState<SmsTemplate[] | null>(null);
  const [template, setTemplate] = useState<SmsTemplate | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [audience, setAudience] = useState<AudienceConfig>({ type: 'all' });
  // "Send broadcast" from the Contacts bulk bar hands over the people it selected.
  useHandedOverContacts((ids) => setAudience({ type: 'contacts', contactIds: ids }));
  const [name, setName] = useState('');
  const [permission, setPermission] = useState(false);
  const [when, setWhen] = useState('');
  const openedAt = useOpenedAt();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/templates/sms', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ templates: SmsTemplate[] }>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setTemplates(d?.templates ?? []));
    void fetch('/api/channels/sms/info', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Info>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setInfo(d));
    return () => {
      cancelled = true;
    };
  }, []);

  // "Duplicate": /new?from=<campaign id> starts from that campaign's name and template. The audience is chosen again.
  useEffect(() => {
    const from = new URLSearchParams(window.location.search).get('from');
    if (!from || !templates) return;
    let cancelled = false;
    void fetch(`/api/campaigns/${from}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ campaign: { name: string; template_id: string | null; sms_template_id?: string | null } }>) : null))
      .catch(() => null)
      .then((d) => {
        if (cancelled || !d) return;
        const tpl = templates.find((x) => x.id === (d.campaign.sms_template_id));
        if (tpl) { setTemplate(tpl); setStep(1); }
        setName(t('copyName', { name: d.campaign.name }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates !== null]);

  const cost = useMemo(() => (template ? estimate(template.body, info?.creditsPerPart ?? 1) : null), [template, info]);

  async function send() {
    if (!template) return;
    setBusy(true);
    try {
      // A list pasted from a CSV only lives in this tab: save it as contacts and send to those.
      const chosen: AudienceConfig = audience.type === 'csv' ? { type: 'contacts', contactIds: (await resolveAudience(audience)).map((c) => c.id), excludeTagIds: audience.excludeTagIds } : audience;
      const r = await fetch('/api/campaigns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel: 'sms', name, templateId: template.id, permissionConfirmed: permission, scheduledAt: toIso(when) ?? undefined, audience: { ...serializeAudience(chosen), contactIds: chosen.contactIds } }),
      });
      const d = (await r.json().catch(() => null)) as { id?: string; scheduledAt?: string; recipients?: number; error?: string } | null;
      if (!r.ok || !d?.id) {
        setConfirm(false);
        return void toast.error(d?.error && ERRORS[d.error] ? t(ERRORS[d.error]) : t('errGeneric'));
      }
      toast.success(d.scheduledAt ? t('scheduledToast') : t('started', { count: d.recipients ?? 0 }));
      router.push(`/broadcasts/sms/${d.id}`);
    } finally {
      setBusy(false);
    }
  }

  const steps = [t('stepTemplate'), t('stepAudience'), t('stepReview')];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-3">
        <Link href="/broadcasts?channel=sms" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
          <ArrowLeft className="size-4" /> {t('back')}
        </Link>
        <h1 className="text-2xl font-semibold">{t('smsWizardTitle')}</h1>
        <ol className="flex items-center gap-2 text-sm">
          {steps.map((label, i) => (
            <li key={label} className="flex items-center gap-2">
              <span className={cn('flex size-6 items-center justify-center rounded-full border text-xs font-medium', i < step ? 'bg-primary text-primary-foreground border-primary' : i === step ? 'border-primary text-primary' : 'text-muted-foreground')}>
                {i < step ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cn(i === step ? 'font-medium' : 'text-muted-foreground')}>{label}</span>
              {i < steps.length - 1 ? <span className="bg-border mx-1 h-px w-6" /> : null}
            </li>
          ))}
        </ol>
      </div>

      {step === 0 ? (
        <div className="space-y-4">
          {!templates ? <Loader2 className="text-muted-foreground size-5 animate-spin" /> : null}
          {templates && templates.length === 0 ? (
            <div className="rounded-xl border border-dashed p-10 text-center">
              <p className="text-sm font-medium">{t('smsNoTemplates')}</p>
              <Link href="/message-templates/sms/new" className="text-primary mt-2 inline-block text-sm underline">{t('smsCreateTemplate')}</Link>
            </div>
          ) : null}
          {templates && templates.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-[260px_1fr]">
              <ul className="space-y-1">
                {templates.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      disabled={x.status !== 'ready'}
                      onClick={() => {
                        setTemplate(x);
                        setName((n) => n || `${x.name} · ${today()}`);
                      }}
                      className={cn('w-full rounded-lg border px-3 py-2 text-left text-sm disabled:opacity-60', template?.id === x.id ? 'border-primary bg-primary/5' : 'hover:bg-muted/60')}
                    >
                      <span className="block truncate font-medium">{x.name}</span>
                      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                        <span className={cn('inline-block size-2 rounded-full', STATUS_DOT[x.status])} />
                        {x.status === 'ready' ? t('templateReady') : t('templateNotReady')}
                      </span>
                    </button>
                  </li>
                ))}
                <li><Link href="/message-templates/sms/new" className="text-primary block px-1 pt-1 text-xs underline">{t('smsCreateTemplate')}</Link></li>
              </ul>
              <div>
                {template && cost ? (
                  <div className="space-y-2">
                    <p className="text-sm font-medium">{t('smsMessageLabel')}</p>
                    <p className="bg-muted/50 rounded-xl border p-3 text-sm whitespace-pre-wrap">{template.body}</p>
                    <p className="text-muted-foreground text-xs">{t('smsParts', { parts: cost.parts, credits: cost.credits })}</p>
                  </div>
                ) : <p className="text-muted-foreground text-sm">{t('pickTemplate')}</p>}
              </div>
            </div>
          ) : null}
          <div className="flex justify-end">
            <Button disabled={!template} onClick={() => setStep(1)}>{t('next')} <ArrowRight className="size-4" /></Button>
          </div>
        </div>
      ) : null}

      {step === 1 ? <Step2SelectAudience audience={audience} onUpdate={setAudience} onNext={() => setStep(2)} onBack={() => setStep(0)} /> : null}

      {step === 2 && template ? (
        <div className="space-y-5">
          <section className="bg-card space-y-4 rounded-xl border p-5">
            <label className="block space-y-1 text-sm font-medium">
              {t('campaignName')}
              <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="text-muted-foreground space-y-1 text-sm">
              <p><span className="text-foreground font-medium">{t('templateLabel')}:</span> {template.name}</p>
              <p><span className="text-foreground font-medium">{t('smsSenderLabel')}:</span> {info?.sender ? info.sender.value : t('smsNoSenderInfo')}</p>
              {cost ? <p>{t('smsParts', { parts: cost.parts, credits: cost.credits })}</p> : null}
            </div>
            <div className="space-y-1">
              <SmsCreditsBar />
              <p className="text-muted-foreground text-xs">{t('smsLowCreditsHint')}</p>
            </div>
            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Checkbox id="permission" checked={permission} onCheckedChange={(v) => setPermission(v === true)} className="mt-0.5" />
              <label htmlFor="permission" className="text-sm">
                <span className="font-medium">{t('smsPermission')}</span>
                <span className="text-muted-foreground block text-xs">{t('smsPermissionHint')}</span>
              </label>
            </div>
            <ScheduleField value={when} onChange={setWhen} openedAt={openedAt} />
          </section>
          <p className="text-muted-foreground text-xs">{t('smsFooterNote')}</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" onClick={() => setStep(1)}><ArrowLeft className="size-4" /> {t('backStep')}</Button>
            <Button disabled={!permission || !name.trim() || !info?.sender || isTooSoon(when, openedAt)} onClick={() => setConfirm(true)}>{when ? t('scheduleBtn') : t('sendNow')}</Button>
          </div>
        </div>
      ) : null}

      <Dialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('confirmTitle')}</DialogTitle>
            <DialogDescription>{t('smsConfirmBody')}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</Button>
            <Button disabled={busy} onClick={() => void send()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null} {when ? t('scheduleBtn') : t('confirmSend')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
