'use client';

import { useHandedOverContacts } from '@/hooks/use-handed-over-contacts';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { AddressCheck } from '@/components/campaigns/address-check';
import { Step2SelectAudience } from '@/components/broadcasts/step2-select-audience';
import { EmailPreview } from '@/components/templates/email-preview';
import { STATUS_DOT } from '@/components/templates/status-dot';
import { Button } from '@/components/ui/button';
import { SenderPicker } from '@/components/email/sender-picker';
import { useAuth } from '@/hooks/use-auth';
import { WhenPicker } from '@/components/broadcasts/when-picker';
import { scheduleRequest, useScheduleError } from '@/components/broadcasts/schedule-api';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { defaultWhen, scheduledAtOf, whenFromSchedule, whenPayload, whenProblem, type WhenState } from '@/lib/broadcasts/when';
import type { ScheduleRow } from '@/lib/broadcasts/scheduler';
import { createClient } from '@/lib/supabase/client';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useBroadcastSending } from '@/hooks/use-broadcast-sending';
import { parseStoredAudience, serializeAudience, type AudienceConfig } from '@/lib/broadcast-audience';
import { isFeatureEnabled } from '@/lib/features/use-cases';
import type { EmailTemplate, EmailTemplateSummary } from '@/lib/templates/email-templates';
import { cn } from '@/lib/utils';

const ERRORS: Record<string, 'errNoRecipients' | 'errNoMailbox' | 'errInvalid' | 'errNotFound' | 'errUnavailable' | 'errLimit' | 'errSchedule'> = {
  no_recipients: 'errNoRecipients', invalid_schedule: 'errSchedule', no_mailbox: 'errNoMailbox', invalid: 'errInvalid', not_found: 'errNotFound', unavailable: 'errUnavailable', limit: 'errLimit',
};
const today = () => new Date().toISOString().slice(0, 10);

/** Three steps: pick a ready template, pick who gets it, check and send. */
export function EmailCampaignWizard() {
  const t = useTranslations('EmailCampaigns');
  const ts = useTranslations('Broadcasts.schedule');
  const router = useRouter();
  const gate = useFeatureGate();
  const scheduleError = useScheduleError();
  /** The repeat being changed (?edit=<id>). */
  const [editing, setEditing] = useState<string | null>(null);
  const { resolveAudience } = useBroadcastSending();
  const [step, setStep] = useState(0);
  const [templates, setTemplates] = useState<EmailTemplateSummary[] | null>(null);
  const [template, setTemplate] = useState<EmailTemplate | null>(null);
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [audience, setAudience] = useState<AudienceConfig>({ type: 'all' });
  // "Send broadcast" from the Contacts bulk bar hands over the people it selected.
  useHandedOverContacts((ids) => setAudience({ type: 'contacts', contactIds: ids }));
  const [name, setName] = useState('');
  const [emailSenderId, setEmailSenderId] = useState('');
  const [permission, setPermission] = useState(false);
  const { accountId, accountTimezone, useCases } = useAuth();
  const checksAddresses = isFeatureEnabled('action.emailAddressCheck', useCases);
  const [skipBad, setSkipBad] = useState(true);
  const [when, setWhen] = useState<WhenState>(() => defaultWhen(accountTimezone));
  const whenBad = whenProblem(when, accountTimezone, new Date(), 5) !== null;
  const repeating = when.mode === 'repeat';
  const modes: WhenState['mode'][] = editing ? ['repeat'] : ['now', 'later', ...(gate('action.recurringEmailCampaign') ? (['repeat'] as const) : [])];
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/templates/email', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ templates: EmailTemplateSummary[] }>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setTemplates(d?.templates ?? []));
    return () => {
      cancelled = true;
    };
  }, []);

  async function pick(summary: EmailTemplateSummary) {
    if (summary.status !== 'ready') return;
    setLoadingTemplate(true);
    const r = await fetch(`/api/templates/email?id=${summary.id}`, { cache: 'no-store' }).catch(() => null);
    setLoadingTemplate(false);
    if (!r?.ok) return void toast.error(t('loadFailed'));
    const full = ((await r.json()) as { template: EmailTemplate }).template;
    setTemplate(full);
    setName((n) => n || `${full.name} · ${today()}`);
    setEmailSenderId(full.email_sender_id ?? '');
  }

  async function sendTest() {
    if (!template) return;
    setTesting(true);
    try {
      const r = await fetch('/api/templates/email/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: template.id }) });
      const d = (await r.json().catch(() => null)) as { sentTo?: string; error?: string } | null;
      if (r.ok && d?.sentTo) toast.success(t('testSent', { email: d.sentTo }));
      else toast.error(d?.error === 'limit' ? t('errTestLimit') : t('errGeneric'));
    } finally {
      setTesting(false);
    }
  }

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
        const tpl = templates.find((x) => x.id === (d.campaign.template_id));
        if (tpl) void pick(tpl);
        setName(t('copyName', { name: d.campaign.name }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates !== null]);

  // Editing a repeat reopens the last step with everything filled in.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('edit');
    if (!id || !templates || !accountId) return;
    let cancelled = false;
    void createClient().from('broadcast_schedules').select('*').eq('id', id).eq('channel', 'email').maybeSingle().then(async ({ data }) => {
      if (cancelled) return;
      const row = data as ScheduleRow | null;
      if (!row) {
        toast.error(ts('errNotFound'));
        return router.replace('/broadcasts');
      }
      setEditing(id);
      setName(row.name);
      setAudience({ ...parseStoredAudience(row.audience_filter), contactIds: row.audience_contact_ids ?? undefined });
      setSkipBad((row.audience_filter as { skipBadEmails?: boolean } | null)?.skipBadEmails === true);
      setPermission(true); // given when the repeat was set up
      setWhen(whenFromSchedule(row, accountTimezone));
      const tpl = templates.find((x) => x.id === row.email_template_id && x.status === 'ready');
      if (!tpl) return void toast.error(ts('errTemplate'));
      await pick(tpl);
      setEmailSenderId(row.email_sender_id ?? '');
      setStep(2);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates !== null, accountId]);

  async function send() {
    if (!template) return;
    setBusy(true);
    try {
      // A list pasted from a CSV only lives in this tab: save it as contacts and send to those.
      const chosen: AudienceConfig = audience.type === 'csv' ? { type: 'contacts', contactIds: (await resolveAudience(audience)).map((c) => c.id), excludeTagIds: audience.excludeTagIds } : audience;
      if (repeating) {
        const body = {
          channel: 'email', name, templateId: template.id, permissionConfirmed: true, audience: chosen,
          emailSenderId: emailSenderId || null, skipBadAddresses: checksAddresses && skipBad,
        };
        try {
          if (editing) await scheduleRequest(`/api/broadcasts/repeats/${editing}`, 'PATCH', { ...body, when: whenPayload(when) });
          else await scheduleRequest('/api/campaigns', 'POST', { ...body, repeat: whenPayload(when) });
        } catch (err) {
          setConfirm(false);
          return void scheduleError(err);
        }
        toast.success(ts(editing ? 'toastSaved' : 'toastRepeating'));
        return void router.push('/broadcasts?tab=repeating');
      }
      const r = await fetch('/api/campaigns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, templateId: template.id, emailSenderId: emailSenderId || null, permissionConfirmed: permission, skipBadAddresses: checksAddresses && skipBad, scheduledAt: scheduledAtOf(when, accountTimezone), audience: { ...serializeAudience(chosen), contactIds: chosen.contactIds } }),
      });
      const d = (await r.json().catch(() => null)) as { id?: string; scheduledAt?: string; recipients?: number; skipped?: number; error?: string } | null;
      if (!r.ok || !d?.id) {
        setConfirm(false);
        return void toast.error(d?.error && ERRORS[d.error] ? t(ERRORS[d.error]) : t('errGeneric'));
      }
      toast.success(d.scheduledAt ? t('scheduledToast') : t('started', { count: d.recipients ?? 0 }));
      router.push(`/broadcasts/email/${d.id}`);
    } finally {
      setBusy(false);
    }
  }

  const steps = [t('stepTemplate'), t('stepAudience'), t('stepReview')];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-3">
        <Link href="/broadcasts" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
          <ArrowLeft className="size-4" /> {t('back')}
        </Link>
        <h1 className="text-2xl font-semibold">{editing ? ts('editTitle') : t('wizardTitle')}</h1>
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
              <p className="text-sm font-medium">{t('noTemplates')}</p>
              <Link href="/message-templates/email/new" className="text-primary mt-2 inline-block text-sm underline">{t('createTemplate')}</Link>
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
                      onClick={() => void pick(x)}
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
                <li><Link href="/message-templates/email/new" className="text-primary block px-1 pt-1 text-xs underline">{t('createTemplate')}</Link></li>
              </ul>
              <div>
                {loadingTemplate ? <Loader2 className="text-muted-foreground size-5 animate-spin" /> : template ? (
                  <div className="space-y-2">
                    <p className="text-sm"><span className="font-medium">{t('subjectLabel')}:</span> {template.subject}</p>
                    <EmailPreview html={template.html} />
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

      {step === 1 ? (
        <Step2SelectAudience audience={audience} onUpdate={setAudience} onNext={() => setStep(2)} onBack={() => setStep(0)} />
      ) : null}

      {step === 2 && template ? (
        <div className="space-y-5">
          <section className="bg-card space-y-4 rounded-xl border p-5">
            <label className="block space-y-1 text-sm font-medium">
              {t('campaignName')}
              <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="block space-y-1 text-sm font-medium">
              {t('sendFrom')}
              <SenderPicker value={emailSenderId} onChange={setEmailSenderId} label={t('sendFrom')} />
            </div>
            <div className="text-muted-foreground space-y-1 text-sm">
              <p><span className="text-foreground font-medium">{t('templateLabel')}:</span> {template.name}</p>
              <p><span className="text-foreground font-medium">{t('subjectLabel')}:</span> {template.subject}</p>
            </div>
            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Checkbox id="permission" checked={permission} onCheckedChange={(v) => setPermission(v === true)} className="mt-0.5" />
              <label htmlFor="permission" className="text-sm">
                <span className="font-medium">{t('permission')}</span>
                <span className="text-muted-foreground block text-xs">{t('permissionHint')}</span>
              </label>
            </div>
            {checksAddresses ? <AddressCheck audience={audience} skip={skipBad} onSkipChange={setSkipBad} /> : null}
            <WhenPicker value={when} onChange={setWhen} modes={modes} timeZone={accountTimezone} minLeadMinutes={5} />
          </section>
          <p className="text-muted-foreground text-xs">{t('footerNote')}</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" onClick={() => setStep(1)}><ArrowLeft className="size-4" /> {t('backStep')}</Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={testing} onClick={() => void sendTest()}>
                {testing ? <Loader2 className="size-4 animate-spin" /> : null} {t('sendTest')}
              </Button>
              <Button disabled={busy || !permission || !name.trim() || whenBad} onClick={() => (repeating ? void send() : setConfirm(true))}>
                {busy && repeating ? <Loader2 className="size-4 animate-spin" /> : null} {repeating ? ts(editing ? 'save' : 'startRepeat') : when.mode === 'later' ? t('scheduleBtn') : t('sendNow')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <Dialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('confirmTitle')}</DialogTitle>
            <DialogDescription>{t('confirmBody')}</DialogDescription>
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
