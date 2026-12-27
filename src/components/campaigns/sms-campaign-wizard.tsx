'use client';

import { useHandedOverContacts } from '@/hooks/use-handed-over-contacts';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, Check, Loader2, Send, Users } from 'lucide-react';
import { toast } from 'sonner';

import { Step2SelectAudience } from '@/components/broadcasts/step2-select-audience';
import { SmsCreditsBar } from '@/components/campaigns/sms-credits-bar';
import { STATUS_DOT } from '@/components/templates/sms-templates-list';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { WhenPicker } from '@/components/broadcasts/when-picker';
import { defaultWhen, scheduledAtOf, whenProblem, type WhenState } from '@/lib/broadcasts/when';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useBroadcastSending } from '@/hooks/use-broadcast-sending';
import { countAudience, serializeAudience, type AudienceConfig } from '@/lib/broadcast-audience';
import { estimate } from '@/lib/channels/sms/estimate';
import type { SmsTemplate } from '@/lib/templates/sms-templates';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

type Info = { balance: number; free: number; sender: { id: string; value: string; kind: 'alphanumeric' | 'shortcode' } | null; creditsPerPart: number };
const ERRORS: Record<string, 'errNoRecipients' | 'errInvalid' | 'errNotFound' | 'errUnavailable' | 'smsErrNoSender' | 'errSchedule'> = {
  no_recipients: 'errNoRecipients', invalid_schedule: 'errSchedule', invalid: 'errInvalid', not_found: 'errNotFound', unavailable: 'errUnavailable', no_sender: 'smsErrNoSender',
};
const DRAFT_KEY = 'ogadesk:sms-draft';
const RESUME_PATH = '/broadcasts/sms/new?resume=1';
type Draft = { templateId: string; name: string; audience: AudienceConfig; when: WhenState };
const today = () => new Date().toISOString().slice(0, 10);

/** Three steps: pick a ready SMS template, pick who gets it, check and send. */
export function SmsCampaignWizard() {
  const t = useTranslations('EmailCampaigns');
  const tw = useTranslations('Broadcasts.wizard.scheduleSend');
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
  const [reach, setReach] = useState<number | null>(null);
  const { accountTimezone } = useAuth();
  const [when, setWhen] = useState<WhenState>(() => defaultWhen(accountTimezone));
  const whenBad = whenProblem(when, accountTimezone, new Date(), 5) !== null;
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

  // Buying credits leaves this page: the choices so far are kept for the way back (?resume=1) and put back here.
  function saveDraft() {
    if (!template) return;
    try {
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ templateId: template.id, name, audience, when } satisfies Draft));
    } catch {
      /* storage is off: the person starts the steps again */
    }
  }
  useEffect(() => {
    if (!templates || new URLSearchParams(window.location.search).get('resume') !== '1') return;
    try {
      const raw = window.sessionStorage.getItem(DRAFT_KEY);
      window.sessionStorage.removeItem(DRAFT_KEY);
      const d = raw ? (JSON.parse(raw) as Draft) : null;
      const tpl = d ? templates.find((x) => x.id === d.templateId) : null;
      if (!d || !tpl) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTemplate(tpl); setName(d.name); setAudience(d.audience); if (typeof d.when === 'object' && d.when) setWhen(d.when); setStep(2);
    } catch {
      /* unreadable draft: start from the first step */
    }
  }, [templates]);

  useEffect(() => {
    if (step !== 2) return;
    let cancelled = false;
    setReach(null);
    void countAudience(createClient(), audience)
      .catch(() => null)
      .then((n) => !cancelled && setReach(n ?? 0));
    return () => {
      cancelled = true;
    };
  }, [step, audience]);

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
        body: JSON.stringify({ channel: 'sms', name, templateId: template.id, permissionConfirmed: true, scheduledAt: scheduledAtOf(when, accountTimezone), audience: { ...serializeAudience(chosen), contactIds: chosen.contactIds } }),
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

  const audienceLabel =
    audience.type === 'all' ? tw('audienceAll')
    : audience.type === 'tags' ? tw('audienceTags')
    : audience.type === 'csv' ? tw('audienceCsv')
    : audience.type === 'segment' ? tw('audienceSegment')
    : audience.type === 'contacts' ? tw('audienceContacts')
    : tw('audienceField');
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
        <div className="space-y-6">
          <div>
            <h2 className="text-foreground text-lg font-semibold">{t('smsReviewTitle')}</h2>
            <p className="text-muted-foreground mt-1 text-sm">{t('smsReviewSubtitle')}</p>
          </div>

          <div>
            <label className="text-foreground mb-1.5 block text-sm font-medium">{t('campaignName')}</label>
            <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} className="border-border bg-muted text-foreground" />
          </div>

          <div className="border-border bg-card/50 space-y-3 rounded-xl border p-4">
            <p className="text-foreground text-sm font-medium">{tw('summary')}</p>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-muted-foreground text-xs">{t('templateLabel')}</p>
                <p className="text-foreground">{template.name}</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">{tw('audience')}</p>
                <p className="text-foreground">{audienceLabel}</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">{tw('estimatedReach')}</p>
                {reach === null ? (
                  <Loader2 className="text-primary size-3 animate-spin" />
                ) : (
                  <div className="flex items-center gap-1.5">
                    <Users className="text-primary size-3.5" />
                    <p className="text-foreground font-medium">{reach.toLocaleString()}</p>
                  </div>
                )}
              </div>
              <div>
                <p className="text-muted-foreground text-xs">{t('smsSenderLabel')}</p>
                <p className="text-foreground">{info?.sender ? info.sender.value : t('smsNoSenderInfo')}</p>
              </div>
              {cost ? (
                <div className="col-span-2">
                  <p className="text-muted-foreground text-xs">{t('smsCreditsNeeded')}</p>
                  <p className="text-foreground">{t('smsParts', { parts: cost.parts, credits: cost.credits })}</p>
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-1">
            <SmsCreditsBar returnTo={RESUME_PATH} onBeforeRedirect={saveDraft} />
            <p className="text-muted-foreground text-xs">{t('smsLowCreditsHint')}</p>
          </div>

          <WhenPicker value={when} onChange={setWhen} modes={['now', 'later']} timeZone={accountTimezone} minLeadMinutes={5} />

          <div className="border-border flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            <Button variant="outline" onClick={() => setStep(1)} className="border-border text-muted-foreground"><ArrowLeft className="size-4" /> {t('backStep')}</Button>
            <Button disabled={!name.trim() || !info?.sender || whenBad} onClick={() => setConfirm(true)}>
              <Send className="size-4" /> {when.mode === 'later' ? t('scheduleBtn') : t('sendNow')}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">{t('smsConsentNote')} {t('smsFooterNote')}</p>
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
              {busy ? <Loader2 className="size-4 animate-spin" /> : null} {when.mode === 'later' ? t('scheduleBtn') : t('confirmSend')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
