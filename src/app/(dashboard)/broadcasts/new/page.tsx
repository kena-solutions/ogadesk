'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BROADCAST_CONTACTS_KEY } from '@/lib/contacts/bulk';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { toast } from 'sonner';
import { MessageTemplate } from '@/types';
import { Step1ChooseTemplate } from '@/components/broadcasts/step1-choose-template';
import { Step2SelectAudience } from '@/components/broadcasts/step2-select-audience';
import { Step3Personalize } from '@/components/broadcasts/step3-personalize';
import { Step4ScheduleSend } from '@/components/broadcasts/step4-schedule-send';
import { useBroadcastSending } from '@/hooks/use-broadcast-sending';
import { parseStoredAudience, serializeAudience, type AudienceConfig } from '@/lib/broadcast-audience';
import { TestSend } from '@/components/broadcasts/test-send';
import { scheduleRequest, useScheduleError } from '@/components/broadcasts/schedule-api';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { handlePlanLimit } from '@/lib/billing/plan-limit';
import type { VariableMapping } from '@/lib/broadcasts/params';
import { defaultWhen, whenFromSchedule, whenFromScheduled, whenPayload, type WhenState } from '@/lib/broadcasts/when';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';

const steps = [
  { label: 'template', key: 'template' },
  { label: 'audience', key: 'audience' },
  { label: 'personalize', key: 'personalize' },
  { label: 'send', key: 'send' },
] as const;

export default function NewBroadcastPage() {
  const router = useRouter();
  const t = useTranslations('Broadcasts.new');
  const ts = useTranslations('Broadcasts.schedule');
  const { accountId, accountTimezone } = useAuth();
  const gate = useFeatureGate();
  const scheduleError = useScheduleError();
  const { createAndSendBroadcast, resolveAudience, isProcessing, progress } = useBroadcastSending();
  /** What ?edit=<id> points at. */
  const [editing, setEditing] = useState<{ id: string; kind: 'later' | 'repeat' } | null>(null);
  const [whenState, setWhen] = useState<WhenState | null>(null);
  const [skipRecentDays, setSkipRecentDays] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const when = whenState ?? defaultWhen(accountTimezone);
  const modes: WhenState['mode'][] = editing
    ? [editing.kind]
    : ['now', ...(gate('action.scheduleBroadcast') ? (['later'] as const) : []), ...(gate('action.recurringBroadcast') ? (['repeat'] as const) : [])];

  const [currentStep, setCurrentStep] = useState(0);
  const [template, setTemplate] = useState<MessageTemplate | null>(null);
  const [audience, setAudience] = useState<AudienceConfig>({ type: 'all' });
  const [variables, setVariables] = useState<
    Record<string, { type: 'static' | 'field' | 'custom_field'; value: string }>
  >({});
  const [headerMediaUrl, setHeaderMediaUrl] = useState('');
  const [name, setName] = useState('');
  const [whatsappConfigId, setWhatsappConfigId] = useState<string | null>(null);

  // "Send template" from the Contacts bulk bar hands over the selected ids.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('audience') !== 'contacts') return;
    try {
      const raw = window.sessionStorage.getItem(BROADCAST_CONTACTS_KEY);
      window.sessionStorage.removeItem(BROADCAST_CONTACTS_KEY);
      const ids: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(ids) && ids.length > 0) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setAudience({ type: 'contacts', contactIds: ids.filter((x): x is string => typeof x === 'string') });
      }
    } catch {
      /* no selection handed over: keep the default audience */
    }
  }, []);

  // Edit reopens the wizard on its last step with everything filled in.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('edit');
    if (!id || !accountId) return;
    const kind = params.get('kind') === 'repeat' ? 'repeat' : 'later';
    void (async () => {
      const db = createClient();
      const { data: row } = await db.from(kind === 'repeat' ? 'broadcast_schedules' : 'broadcasts').select('*').eq('id', id).maybeSingle();
      if (!row || (kind === 'later' && row.status !== 'scheduled')) {
        toast.error(ts(row ? 'errLocked' : 'errNotFound'));
        router.replace('/broadcasts');
        return;
      }
      let query = db.from('message_templates').select('*').eq('name', row.template_name).eq('language', row.template_language);
      if (row.whatsapp_config_id) query = query.or(`whatsapp_config_id.is.null,whatsapp_config_id.eq.${row.whatsapp_config_id}`);
      const { data: tpl } = await query.limit(1).maybeSingle();
      setEditing({ id, kind });
      setName(row.name);
      setTemplate((tpl as MessageTemplate | null) ?? null);
      setAudience({ ...parseStoredAudience(row.audience_filter), contactIds: row.audience_contact_ids ?? undefined });
      setVariables((row.template_variables as Record<string, VariableMapping>) ?? {});
      setHeaderMediaUrl(row.header_media_url ?? '');
      setWhatsappConfigId(row.whatsapp_config_id ?? null);
      setSkipRecentDays(row.skip_recent_days ?? null);
      setWhen(kind === 'repeat' ? whenFromSchedule(row, accountTimezone) : whenFromScheduled(row.scheduled_at, accountTimezone));
      if (tpl) setCurrentStep(3);
      else toast.error(ts('errTemplate'));
    })();
  }, [accountId, accountTimezone, router, ts]);

  async function handleSchedule() {
    if (!template) return;
    setSaving(true);
    try {
      // A CSV list only lives in this tab: save it as contacts and schedule those.
      const chosen: AudienceConfig =
        audience.type === 'csv'
          ? { type: 'contacts', contactIds: (await resolveAudience(audience)).map((c) => c.id), excludeTagIds: audience.excludeTagIds }
          : audience;
      const body = {
        name,
        templateName: template.name,
        templateLanguage: template.language ?? 'en_US',
        variables,
        headerMediaUrl,
        whatsappConfigId,
        audience: chosen,
        skipRecentDays,
        when: whenPayload(when),
      };
      const repeating = when.mode === 'repeat';
      if (editing) await scheduleRequest(`/api/broadcasts/${editing.kind === 'repeat' ? 'repeats' : 'scheduled'}/${editing.id}`, 'PATCH', body);
      else await scheduleRequest('/api/broadcasts/scheduled', 'POST', body);
      toast.success(ts(editing ? 'toastSaved' : repeating ? 'toastRepeating' : 'toastScheduled'));
      router.push(`/broadcasts?tab=${repeating ? 'repeating' : 'scheduled'}`);
    } catch (err) {
      scheduleError(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleSend() {
    if (!template) return;
    if (when.mode !== 'now') return handleSchedule();

    try {
      const { broadcastId, interruption, blockedSkipped, unreachableSkipped, recentSkipped } = await createAndSendBroadcast({
        name,
        template,
        audience,
        variables,
        headerMediaUrl,
        whatsappConfigId,
        skipRecentDays,
      });
      if (recentSkipped) toast.info(ts('toastRecentSkipped', { count: recentSkipped }));
      if (blockedSkipped) toast.info(t('toastBlockedSkipped', { count: blockedSkipped }));
      if (unreachableSkipped) toast.info(t('toastUnreachableSkipped', { count: unreachableSkipped }));
      if (interruption === 'lease_lost') toast.warning(t('toastSendTakenOver'));
      if (interruption === 'lease_error') toast.error(t('toastSendInterrupted'));
      router.push(`/broadcasts/${broadcastId}`);
    } catch (err) {
      // Previously swallowed with console.error - the wizard would
      // just no-op, leaving the user confused. Surface the reason.
      const message = err instanceof Error ? err.message : t('broadcastFailed');
      console.error('Broadcast failed:', err);
      if (!handlePlanLimit(err)) toast.error(message);
    }
  }

  /**
   * Writes a draft broadcast row - no recipients, no sending. The user
   * can revisit it via the list page to finish the flow later. We
   * don't persist the in-progress audience/variable config here
   * because the current schema doesn't carry it past `audience_filter`
   * and `template_variables`; those are enough for the user to
   * recognize the draft but not to exactly round-trip into the wizard.
   * A full resume-draft UX is a future polish.
   */
  async function handleSaveDraft() {
    if (!template || !name.trim()) {
      toast.error(t('toastGiveName'));
      return;
    }
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error(t('toastNotSignedIn'));
      return;
    }
    if (!accountId) {
      toast.error(t('toastNotLinked'));
      return;
    }

    const { error } = await supabase.from('broadcasts').insert({
      user_id: user.id,
      account_id: accountId,
      name: name.trim(),
      template_name: template.name,
      template_language: template.language ?? 'en_US',
      template_variables: variables,
      whatsapp_config_id: whatsappConfigId,
      audience_filter: serializeAudience(audience),
      status: 'draft',
      total_recipients: 0,
      sent_count: 0,
      delivered_count: 0,
      read_count: 0,
      replied_count: 0,
      failed_count: 0,
    });

    if (error) {
      toast.error(t('toastFailedDraft', { error: error.message }));
      return;
    }
    toast.success(t('toastDraftSaved'));
    router.push('/broadcasts');
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-foreground">{editing ? ts('editTitle') : t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('subtitle')}
        </p>
      </div>

      {/* Step Indicator */}
      <div className="flex items-center justify-between">
        {steps.map((step, index) => {
          const isActive = index === currentStep;
          const isCompleted = index < currentStep;

          return (
            <div key={step.key} className="flex flex-1 items-center">
              <div className="flex items-center gap-2">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium transition-all ${
                    isCompleted
                      ? 'bg-primary text-primary-foreground'
                      : isActive
                        ? 'border-2 border-primary bg-primary/10 text-primary'
                        : 'border border-border bg-muted text-muted-foreground'
                  }`}
                >
                  {isCompleted ? <Check className="h-4 w-4" /> : index + 1}
                </div>
                <span
                  className={`hidden text-sm font-medium sm:block ${
                    isActive ? 'text-foreground' : isCompleted ? 'text-primary' : 'text-muted-foreground'
                  }`}
                >
                  {t(`steps.${step.label}`)}
                </span>
              </div>
              {index < steps.length - 1 && (
                <div
                  className={`mx-3 h-px flex-1 ${
                    index < currentStep ? 'bg-primary' : 'bg-muted'
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Step Content */}
      <div className="relative min-h-[400px]">
        <div
          className="transition-all duration-300 ease-in-out"
          style={{
            opacity: isProcessing ? 0.6 : 1,
            pointerEvents: isProcessing ? 'none' : 'auto',
          }}
        >
          {currentStep === 0 && (
            <Step1ChooseTemplate
              selectedTemplate={template}
              onSelect={setTemplate}
              whatsappConfigId={whatsappConfigId}
              onConfigChange={setWhatsappConfigId}
              onNext={() => setCurrentStep(1)}
              onBack={() => router.push('/broadcasts')}
            />
          )}
          {currentStep === 1 && (
            <Step2SelectAudience
              audience={audience}
              onUpdate={setAudience}
              onNext={() => setCurrentStep(2)}
              onBack={() => setCurrentStep(0)}
            />
          )}
          {currentStep === 2 && template && (
            <Step3Personalize
              template={template}
              audience={audience}
              variables={variables}
              onUpdate={setVariables}
              headerMediaUrl={headerMediaUrl}
              onHeaderMediaUrlChange={setHeaderMediaUrl}
              onNext={() => setCurrentStep(3)}
              onBack={() => setCurrentStep(1)}
            />
          )}
          {currentStep === 3 && template && (
            <Step4ScheduleSend
              name={name}
              onNameChange={setName}
              template={template}
              audience={audience}
              onSend={handleSend}
              onSaveDraft={handleSaveDraft}
              onBack={() => setCurrentStep(2)}
              isProcessing={isProcessing || saving}
              progress={progress}
              when={{ ...when, mode: editing?.kind ?? when.mode }}
              onWhenChange={setWhen}
              modes={modes}
              timeZone={accountTimezone}
              skipRecentDays={skipRecentDays}
              onSkipRecentDaysChange={setSkipRecentDays}
              editing={editing !== null}
              testSend={
                <TestSend
                  template={template}
                  audience={audience}
                  variables={variables}
                  headerMediaUrl={headerMediaUrl}
                  whatsappConfigId={whatsappConfigId}
                />
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
