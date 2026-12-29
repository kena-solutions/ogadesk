'use client';

import { useFeatureGate } from '@/hooks/use-feature-gate';
import { welcomeTemplateOptions } from '@/lib/forms/welcome-templates';
import { ImagePicker } from '@/components/media/image-picker';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { UrlInput } from '@/components/ui/url-input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { CountrySelect } from '@/components/country-select';
import { DEFAULT_COUNTRY, normalizeFormPhone, splitInternational } from '@/lib/forms/countries';
import type { FormField, FormKind, FormSettings } from '@/lib/forms/types';
import type { VerifyAvailability } from '@/lib/forms/verify';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import type { FormEditorData } from './use-form-data';
import { DesignPanel } from './design-panel';
import { Row, selectCls } from './settings-row';
import { TagMultiPicker } from './tag-multi-picker';
import { CustomFieldPicker } from './custom-field-picker';
import { TemplatePreview, WelcomeParams, paramChoices } from './welcome-params';
import { ResourceSelect } from '@/components/automations/resource-select';
import { useReadyTemplates } from './use-ready-templates';
import { ChannelWelcome } from './welcome-channel';

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: FormKind;
  /** The form's name; its slug is the suggested tag. */
  formName?: string;
  settings: FormSettings;
  data: FormEditorData;
  canEdit: boolean;
  /** Plan has forms_advanced. */
  advanced: boolean;
  /** Which verification codes can work for this account (null while loading). */
  verifyAvailability?: VerifyAvailability | null;
  /** The form has a required email field (needed for email codes). */
  hasRequiredEmail?: boolean;
  /** Called after the code template was submitted, so the status refreshes. */
  onVerifyTemplateCreated?: () => void;
  /** Support button in Live chat mode: only the settings the chat uses. */
  liveChat?: boolean;
  /** The form's fields: a welcome template's variables are mapped to them. */
  fields?: FormField[];
  patch: (p: Record<string, unknown>) => void;
}

/** "Contact us" -> "contact-us" (accents stripped). */
function tagSuggestion(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

const MANUAL = '__manual__';

/** "Continue in WhatsApp": which connected number the visitor's chat opens, or a number typed by hand. */
function ChatNumberPicker({
  disabled,
  connections,
  configId,
  number,
  onChange,
}: {
  disabled: boolean;
  connections: FormEditorData['connections'];
  configId?: string;
  number?: string;
  onChange: (v: { whatsappConfigId?: string; whatsappNumber?: string }) => void;
}) {
  const t = useTranslations('Forms.settings');
  const initial = number ? splitInternational(`+${number}`) : null;
  const [manual, setManual] = useState(Boolean(number));
  const [iso, setIso] = useState(initial?.iso ?? DEFAULT_COUNTRY);
  const [text, setText] = useState(initial?.national ?? '');
  const [invalid, setInvalid] = useState(false);

  function typed(nextText: string, nextIso: string) {
    setText(nextText);
    setIso(nextIso);
    const e164 = nextText.trim() ? normalizeFormPhone(nextText, nextIso) : null;
    setInvalid(Boolean(nextText.trim()) && !e164);
    onChange({ whatsappConfigId: undefined, whatsappNumber: e164 ? e164.slice(1) : undefined });
  }

  return (
    <Row label={t('chatWith')} hint={manual ? t('chatWithManualHint') : t('chatWithHint')}>
      <select
        className={selectCls}
        disabled={disabled}
        value={manual ? MANUAL : (configId ?? '')}
        onChange={(e) => {
          const v = e.target.value;
          if (v === MANUAL) {
            setManual(true);
            onChange({ whatsappConfigId: undefined, whatsappNumber: undefined });
            return;
          }
          setManual(false);
          setText('');
          setInvalid(false);
          onChange({ whatsappConfigId: v || undefined, whatsappNumber: undefined });
        }}
      >
        <option value="">{t('chatWithDefault')}</option>
        {connections.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value={MANUAL}>{t('chatWithOther')}</option>
      </select>
      {manual && (
        <div className="mt-2 space-y-1">
          <div className="flex gap-2">
            <CountrySelect value={iso} onChange={(next) => typed(text, next)} disabled={disabled} />
            <Input
              type="tel"
              inputMode="tel"
              disabled={disabled}
              value={text}
              placeholder={t('chatNumberPlaceholder')}
              aria-invalid={invalid}
              onChange={(e) => typed(e.target.value, iso)}
            />
          </div>
          {invalid && <p className="text-xs text-destructive">{t('chatNumberInvalid')}</p>}
        </div>
      )}
    </Row>
  );
}

/** One side sheet, grouped into tabs: Submit, Qualify, Design (Support only), Limits, Share. */
export function SettingsSheet({ open, onOpenChange, kind, formName = '', settings, data, canEdit, advanced, verifyAvailability = null, hasRequiredEmail = false, onVerifyTemplateCreated, liveChat = false, fields, patch }: Props) {
  const featureOn = useFeatureGate();
  const t = useTranslations('Forms.settings');
  const { smsAvailable } = useAuth();
  const s = settings;
  const a = s.assignment;
  // The welcome message's channel comes first; the template is then one of that channel's.
  const savedChannel = s.welcomeTemplate ? (s.welcomeTemplate.channel ?? 'whatsapp') : null;
  const [pickedChannel, setPickedChannel] = useState<'whatsapp' | 'sms' | 'email' | null>(null);
  const channelOptions = [
    ...(featureOn('form.whatsapp') || savedChannel === 'whatsapp' ? (['whatsapp'] as const) : []),
    ...(smsAvailable === true || savedChannel === 'sms' ? (['sms'] as const) : []),
    ...(featureOn('form.welcomeEmail') || savedChannel === 'email' ? (['email'] as const) : []),
  ];
  const welcomeChannel = pickedChannel ?? (savedChannel ?? channelOptions[0] ?? 'whatsapp');
  // Asked for as soon as the sheet opens, so the list is there by the time the dropdown is reached.
  const smsTemplates = useReadyTemplates('sms', open && !liveChat && channelOptions.includes('sms'));
  const emailTemplates = useReadyTemplates('email', open && !liveChat && channelOptions.includes('email'));
  const toggleAgent = (id: string) => {
    const cur = a.agentIds ?? [];
    patch({ assignment: { agentIds: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] } });
  };
  const lead = kind === 'lead';
  const showLimits = !liveChat || lead;
  const panel = 'min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 pb-8';
  const trigger = 'data-active:bg-muted data-active:text-primary text-muted-foreground';

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t('title')}</SheetTitle>
        </SheetHeader>

        <Tabs defaultValue="submit" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="bg-muted/50 border-border mx-4 mt-1 h-auto flex-wrap border-b">
            <TabsTrigger value="submit" className={trigger}>{t('tabs.submit')}</TabsTrigger>
            {lead && <TabsTrigger value="qualify" className={trigger}>{t('tabs.qualify')}</TabsTrigger>}
            {!lead && <TabsTrigger value="design" className={trigger}>{t('tabs.design')}</TabsTrigger>}
            {!liveChat && <TabsTrigger value="notifications" className={trigger}>{t('tabs.notifications')}</TabsTrigger>}
            {showLimits && <TabsTrigger value="limits" className={trigger}>{t('tabs.limits')}</TabsTrigger>}
            {lead && <TabsTrigger value="share" className={trigger}>{t('tabs.share')}</TabsTrigger>}
          </TabsList>

          {/* Submit */}
          <TabsContent value="submit" className={panel}>
            <p className="text-sm text-muted-foreground">{liveChat ? t('subtitleLiveChat') : t('subtitle')}</p>
          {!liveChat && (
            <>
          {/* 1. After submit */}
          <Row label={t('afterSubmit')}>
            <select
              className={selectCls}
              disabled={!canEdit}
              value={s.success.action}
              onChange={(e) => patch({ success: { action: e.target.value } })}
            >
              <option value="message">{t('actionMessage')}</option>
              <option value="whatsapp">{t('actionWhatsapp')}</option>
              {kind === 'lead' && <option value="redirect">{t('actionRedirect')}</option>}
            </select>
          </Row>
          {s.success.action === 'message' && (
            <Row label={t('thankYou')}>
              <Textarea rows={2} disabled={!canEdit} value={s.success.message ?? ''} onChange={(e) => patch({ success: { message: e.target.value } })} />
            </Row>
          )}
          {s.success.action === 'redirect' && (
            <Row label={t('redirectUrl')} hint={t('redirectHint')}>
              <UrlInput disabled={!canEdit} value={s.success.redirectUrl ?? ''} onChange={(v) => patch({ success: { redirectUrl: v || undefined } })} />
            </Row>
          )}
          {s.success.action === 'whatsapp' && (
            <>
              <Row label={t('whatsappText')} hint={t('whatsappHint', { name: '{{name}}', message: '{{message}}' })}>
                <Textarea rows={3} disabled={!canEdit} value={s.success.whatsappText ?? ''} onChange={(e) => patch({ success: { whatsappText: e.target.value } })} />
              </Row>
              <ChatNumberPicker
                disabled={!canEdit}
                connections={data.connections}
                configId={s.success.whatsappConfigId}
                number={s.success.whatsappNumber}
                onChange={(v) => patch({ success: v })}
              />
              <label className="flex items-center gap-2 text-sm">
                <Switch disabled={!canEdit} checked={s.success.followUpLine !== false} onCheckedChange={(on) => patch({ success: { followUpLine: on } })} />
                {t('followUp')}
              </label>
            </>
          )}

            </>
          )}
          {/* 2. Tag */}
          <Row label={t('tag')} hint={t('tagHint')}>
            <Input
              disabled={!canEdit}
              value={s.autoTag ?? ''}
              placeholder={tagSuggestion(formName) || t('tagPlaceholder')}
              onChange={(e) => patch({ autoTag: e.target.value === '' ? null : e.target.value })}
            />
          </Row>
          {/* Existing tags to add to every lead as well (pick as many as you like) */}
          <Row label={t('tagExisting')} hint={t('tagExistingHint')}>
            <TagMultiPicker value={s.tagIds ?? []} disabled={!canEdit} onChange={(ids) => patch({ tagIds: ids })} />
          </Row>
          {!liveChat && (
            <>
          {/* 3. Assign */}
          <Row label={t('assign')}>
            <select className={selectCls} disabled={!canEdit} value={a.mode} onChange={(e) => patch({ assignment: { mode: e.target.value } })}>
              <option value="none">{t('assignNone')}</option>
              <option value="agent">{t('assignAgent')}</option>
              <option value="round_robin">{t('assignRoundRobin')}</option>
            </select>
            {a.mode !== 'none' && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.agents.map((g) => {
                  const on = (a.agentIds ?? []).includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      disabled={!canEdit}
                      aria-pressed={on}
                      onClick={() => toggleAgent(g.id)}
                      className={cn('rounded-full border px-2.5 py-1 text-xs', on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}
                    >
                      {g.name}
                    </button>
                  );
                })}
              </div>
            )}
          </Row>

            </>
          )}
          {!liveChat && (
            <>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch disabled={!canEdit} checked={s.rules.saveMessageAsNote !== false} onCheckedChange={(on) => patch({ rules: { saveMessageAsNote: on } })} />
                    {t('messageAsNote')}
                  </label>
                  {data.connections.length > 1 && (
                    <Row label={t('connection')} hint={t('connectionHint')}>
                      <select className={selectCls} disabled={!canEdit} value={s.whatsappConfigId ?? ''} onChange={(e) => patch({ whatsappConfigId: e.target.value || undefined })}>
                        <option value="">{t('connectionDefault')}</option>
                        {data.connections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </Row>
                  )}
            </>
          )}
          {lead && (
            <label className="flex items-center gap-2 text-sm">
              <Switch disabled={!canEdit} checked={s.placeholders !== false} onCheckedChange={(on) => patch({ placeholders: on })} />
              {t('placeholders')}
            </label>
          )}
          {lead && (
            <>
                    <Row label={t('pipeline')} hint={t('pipelineHint')}>
                      <select
                        className={selectCls}
                        disabled={!canEdit}
                        value={s.pipeline ? `${s.pipeline.pipelineId}:${s.pipeline.stageId}` : ''}
                        onChange={(e) => {
                          const [pipelineId, stageId] = e.target.value.split(':');
                          patch({ pipeline: e.target.value ? { pipelineId, stageId } : undefined });
                        }}
                      >
                        <option value="">{t('pipelineNone')}</option>
                        {data.pipelines.flatMap((p) =>
                          p.stages.map((st) => (
                            <option key={st.id} value={`${p.id}:${st.id}`}>
                              {p.name} / {st.name}
                            </option>
                          )),
                        )}
                      </select>
                    </Row>
                    {(channelOptions.length > 0 || s.welcomeTemplate) && (<Row label={t('welcome')} hint={t('welcomeHint')}>
                      {channelOptions.length > 1 && (
                        <select
                          className={cn(selectCls, 'mb-2')}
                          aria-label={t('welcomeChannel')}
                          disabled={!canEdit}
                          value={welcomeChannel}
                          onChange={(e) => {
                            setPickedChannel(e.target.value as 'whatsapp' | 'sms' | 'email');
                            patch({ welcomeTemplate: undefined });
                          }}
                        >
                          {channelOptions.map((c) => (
                            <option key={c} value={c}>{t(c === 'whatsapp' ? 'welcomeChannelWhatsapp' : c === 'sms' ? 'welcomeChannelSms' : 'welcomeChannelEmail')}</option>
                          ))}
                        </select>
                      )}
                      {welcomeChannel !== 'whatsapp' ? (
                        <ChannelWelcome
                          channel={welcomeChannel}
                          templates={welcomeChannel === 'sms' ? smsTemplates : emailTemplates}
                          value={s.welcomeTemplate}
                          choices={paramChoices(fields ?? [], data.customFields, (k) => k.charAt(0).toUpperCase() + k.slice(1))}
                          disabled={!canEdit}
                          hasPhone={(fields ?? []).some((f) => f.kind === 'phone')}
                          hasEmail={(fields ?? []).some((f) => f.kind === 'email')}
                          onChange={(next) => patch({ welcomeTemplate: next })}
                        />
                      ) : (<>
                      <ResourceSelect
                        resource={{ items: data.templates, loading: data.loading || data.refreshing, loaded: !data.loading, failed: false, reload: data.reload }}
                        label={t('welcome')}
                        placeholder={t('welcomeNone')}
                        value={s.welcomeTemplate ? `${s.welcomeTemplate.name}|${s.welcomeTemplate.language}` : ''}
                        options={welcomeTemplateOptions(data.templates, data.connections, s.whatsappConfigId).map((tp) => ({
                          value: `${tp.name}|${tp.language}`,
                          label: `${tp.name} (${tp.language})${tp.numbers ? ` · ${tp.numbers}` : ''}`,
                        }))}
                        disabled={!canEdit}
                        onChange={(picked) => {
                          const [name, language] = picked.split('|');
                          const vars = data.templates.find((tp) => tp.name === name && tp.language === language)?.variables ?? [];
                          // Start with the first variable on the visitor's name; the rest are picked below.
                          const same = s.welcomeTemplate?.name === name && s.welcomeTemplate?.language === language;
                          patch({ welcomeTemplate: picked ? { name, language, params: same ? s.welcomeTemplate?.params ?? [] : vars.map((_, i) => (i === 0 ? '{{name}}' : '')) } : undefined });
                        }}
                      />
                      {s.welcomeTemplate &&
                        (() => {
                          const tpl = welcomeTemplateOptions(data.templates, data.connections, s.whatsappConfigId).find((tp) => tp.name === s.welcomeTemplate?.name && tp.language === s.welcomeTemplate?.language);
                          // Only approved templates are listed, so a saved one that is missing can no longer be sent.
                          if (!tpl) return data.loading ? null : <p className="mt-2 text-xs text-amber-600">{t('welcomeNotApproved')}</p>;
                          const choices = paramChoices(fields ?? [], data.customFields, (k) => k.charAt(0).toUpperCase() + k.slice(1));
                          const params = s.welcomeTemplate.params ?? [];
                          return (
                            <>
                              <TemplatePreview template={tpl} params={params} choices={choices} />
                              <WelcomeParams variables={tpl.variables} params={params} choices={choices} disabled={!canEdit} onChange={(next) => patch({ welcomeTemplate: { ...s.welcomeTemplate, params: next } })} />
                            </>
                          );
                        })()}
                      </>)}
                      {s.welcomeTemplate && !(fields ?? []).some((f) => f.kind === 'consent') && (
                        <p className="mt-2 text-xs text-amber-600">{t('welcomeNeedsConsent')}</p>
                      )}
                    </Row>)}
            </>
          )}
          </TabsContent>

          {/* Qualify */}
          {lead && (
            <TabsContent value="qualify" className={panel}>
          {kind === 'lead' && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch disabled={!canEdit} checked={s.qualification.enabled} onCheckedChange={(on) => patch({ qualification: { enabled: on } })} />
                {t('qualify')}
              </label>
              {s.qualification.enabled && (
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <p className="text-xs text-muted-foreground">{t('qualifyHint')}</p>
                  <Row label={t('threshold')}>
                    <Input type="number" min={0} disabled={!canEdit} value={s.qualification.threshold} onChange={(e) => patch({ qualification: { threshold: Math.max(0, Number(e.target.value) || 0) } })} />
                  </Row>
                  <Row label={t('tagsQualified')}>
                    <TagMultiPicker value={s.tagIdsQualified ?? []} disabled={!canEdit} onChange={(ids) => patch({ tagIdsQualified: ids })} />
                    <LegacyTags names={s.tagsQualified} disabled={!canEdit} t={t} onClear={() => patch({ tagsQualified: [] })} />
                  </Row>
                  <Row label={t('whenNot')}>
                    <div className="space-y-2" role="radiogroup" aria-label={t('whenNot')}>
                      {(['save', 'block'] as const).map((mode) => (
                        <div key={mode} className={cn('space-y-2 rounded-lg border p-2.5', s.qualification.onUnqualified === mode ? 'border-primary/60 bg-primary/5' : 'border-border')}>
                          <label className="flex cursor-pointer items-start gap-2 text-sm">
                            <input
                              type="radio"
                              name="when-not-qualified"
                              className="mt-1 accent-[var(--primary)]"
                              disabled={!canEdit}
                              checked={s.qualification.onUnqualified === mode}
                              onChange={() => patch({ qualification: { onUnqualified: mode } })}
                            />
                            <span>
                              <span className="font-medium">{t(mode === 'save' ? 'whenNotSave' : 'whenNotBlock')}</span>
                              <span className="block text-xs text-muted-foreground">{t(mode === 'save' ? 'whenNotSaveHint' : 'whenNotBlockHint')}</span>
                            </span>
                          </label>
                          {s.qualification.onUnqualified === mode && mode === 'save' && (
                            <div className="space-y-1 pl-6">
                              <span className="text-xs text-muted-foreground">{t('tagsNotQualified')}</span>
                              <TagMultiPicker value={s.tagIdsNotQualified ?? []} disabled={!canEdit} onChange={(ids) => patch({ tagIdsNotQualified: ids })} />
                              <LegacyTags names={s.tagsNotQualified} disabled={!canEdit} t={t} onClear={() => patch({ tagsNotQualified: [] })} />
                            </div>
                          )}
                          {s.qualification.onUnqualified === mode && mode === 'block' && (
                            <div className="space-y-1 pl-6">
                              <span className="text-xs text-muted-foreground">{t('blockMessage')}</span>
                              <Textarea rows={2} disabled={!canEdit} value={s.qualification.blockMessage ?? ''} onChange={(e) => patch({ qualification: { blockMessage: e.target.value } })} />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </Row>
                </div>
              )}
            </div>
          )}
              <p className="text-xs text-muted-foreground">{t('qualifyPointsHint')}</p>
                    <Row label={t('scoreField')} hint={t('scoreFieldHint')}>
                      <CustomFieldPicker
                        data={data}
                        types={['number']}
                        createType="number"
                        disabled={!canEdit}
                        value={s.scoreFieldId}
                        onChange={(id) => patch({ scoreFieldId: id })}
                        placeholder={t('scoreFieldNone')}
                        noneLabel={t('scoreFieldNone')}
                      />
                    </Row>
            </TabsContent>
          )}

          {/* Design */}
          {!lead && (
            <TabsContent value="design" className={panel}>
              <DesignPanel kind={kind} settings={s} canEdit={canEdit} liveChat={liveChat} patch={patch} />
            </TabsContent>
          )}

          {/* Notifications */}
          {!liveChat && (
            <TabsContent value="notifications" className={panel}>
              <p className="text-sm text-muted-foreground">{t('notificationsSubtitle')}</p>
              <EmailDigestCard t={t} canEdit={canEdit} email={s.notify.email} onChange={(email) => patch({ notify: { email } })} />
          <Row label={t('notify')} hint={t('notifyHint')}>
            <select className={selectCls} disabled={!canEdit} value={s.notify.mode} onChange={(e) => patch({ notify: { mode: e.target.value } })}>
              <option value="all">{t('notifyAll')}</option>
              <option value="selected">{t('notifySelected')}</option>
            </select>
            {s.notify.mode === 'selected' && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.agents.map((g) => {
                  const cur = s.notify.agentIds ?? [];
                  const on = cur.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      disabled={!canEdit}
                      aria-pressed={on}
                      onClick={() => patch({ notify: { agentIds: on ? cur.filter((x) => x !== g.id) : [...cur, g.id] } })}
                      className={cn('rounded-full border px-2.5 py-1 text-xs', on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}
                    >
                      {g.name}
                    </button>
                  );
                })}
              </div>
            )}
          </Row>

            </TabsContent>
          )}

          {/* Limits */}
          {showLimits && (
            <TabsContent value="limits" className={panel}>
                  {!liveChat && (
                    <>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch disabled={!canEdit} checked={!!s.rules.onePerPhone} onCheckedChange={(on) => patch({ rules: { onePerPhone: on } })} />
                    {t('onePerPhone')}
                  </label>
                  <Row label={t('repeatWindow')} hint={t('repeatHint')}>
                    <Input type="number" min={0} disabled={!canEdit} value={s.rules.repeatWindowHours ?? 24} onChange={(e) => patch({ rules: { repeatWindowHours: Math.max(0, Number(e.target.value) || 0) } })} />
                  </Row>
                  <Row label={t('maxSubmissions')}>
                    <Input type="number" min={1} disabled={!canEdit} value={s.rules.maxSubmissions ?? ''} onChange={(e) => patch({ rules: { maxSubmissions: e.target.value ? Math.max(1, Number(e.target.value)) : undefined } })} />
                  </Row>
                    </>
                  )}
                  {kind === 'lead' && (
                  <div className="space-y-3 rounded-lg border border-border p-3">
                    <div>
                      <p className="text-sm font-medium">{t('schedule')}</p>
                      <p className="text-xs text-muted-foreground">{t('scheduleHint')}</p>
                    </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Row label={t('opensAt')}>
                      <DateTimePicker disabled={!canEdit} value={toLocal(s.rules.opensAt)} onChange={(v) => patch({ rules: { opensAt: fromLocal(v) } })} />
                    </Row>
                    <Row label={t('closesAt')}>
                      <DateTimePicker disabled={!canEdit} value={toLocal(s.rules.closesAt)} onChange={(v) => patch({ rules: { closesAt: fromLocal(v) } })} />
                    </Row>
                  </div>
                  {(s.rules.opensAt || s.rules.closesAt) && (
                    <Row label={t('closedMessage')}>
                      <Input disabled={!canEdit} value={s.rules.closedMessage ?? ''} onChange={(e) => patch({ rules: { closedMessage: e.target.value } })} />
                    </Row>
                  )}
                  </div>
                  )}
              {!liveChat && (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch disabled={!canEdit} checked={!!s.rules.turnstile} onCheckedChange={(on) => patch({ rules: { turnstile: on } })} />
                    {t('turnstile')}
                  </label>
                  {kind === 'lead' && (
                    <VerifyRow
                      t={t}
                      canEdit={canEdit}
                      advanced={advanced}
                      mode={(s.rules.verify ?? 'off') as 'off' | 'whatsapp' | 'email' | 'both'}
                      avail={verifyAvailability}
                      hasRequiredEmail={hasRequiredEmail}
                      onChange={(verify) => patch({ rules: { verify } })}
                      onTemplateCreated={onVerifyTemplateCreated}
                    />
                  )}
                  <Row label={t('retention')} hint={t('retentionHint')}>
                    <Input type="number" min={1} max={3650} disabled={!canEdit} value={s.rules.retentionDays ?? ''} placeholder={t('retentionForever')} onChange={(e) => patch({ rules: { retentionDays: e.target.value ? Math.min(3650, Math.max(1, Number(e.target.value))) : undefined } })} />
                  </Row>
                </>
              )}
            </TabsContent>
          )}

          {/* Share */}
          {lead && (
            <TabsContent value="share" className={panel}>
                    <Row label={t('ogTitle')}>
                      <Input disabled={!canEdit} value={s.ogTitle ?? ''} onChange={(e) => patch({ ogTitle: e.target.value })} />
                    </Row>
                    <Row label={t('ogDescription')}>
                      <Input disabled={!canEdit} value={s.ogDescription ?? ''} onChange={(e) => patch({ ogDescription: e.target.value })} />
                    </Row>
                    <Row label={t('ogImage')}>
                      <ImagePicker disabled={!canEdit} value={s.ogImage} shape="wide" onChange={(url) => patch({ ogImage: url ?? undefined })} />
                    </Row>
                    <label className="flex items-center gap-2 text-sm">
                      <Switch disabled={!canEdit} checked={s.noindex !== false} onCheckedChange={(on) => patch({ noindex: on })} />
                      {t('noindex')}
                    </label>
            </TabsContent>
          )}
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}

type DigestSettings = { enabled?: boolean; to?: string; every?: number } | undefined;

/** "Email me when a link brings in N more leads": on by default, to the workspace email unless another is typed. */
function EmailDigestCard({ t, canEdit, email, onChange }: { t: ReturnType<typeof useTranslations>; canEdit: boolean; email: DigestSettings; onChange: (e: { enabled: boolean; to?: string; every: number }) => void }) {
  const enabled = email?.enabled !== false;
  const every = email?.every ?? 10;
  // The workspace email (the owner's) is filled in so you can see where mail goes; edit it to send elsewhere.
  const { accountId } = useAuth();
  const [workspaceEmail, setWorkspaceEmail] = useState('');
  useEffect(() => {
    if (!accountId) return;
    void createClient()
      .from('profiles')
      .select('email')
      .eq('account_id', accountId)
      .eq('account_role', 'owner')
      .not('email', 'is', null)
      .limit(1)
      .then(({ data }) => setWorkspaceEmail(((data?.[0] as { email?: string } | undefined)?.email ?? '').trim()));
  }, [accountId]);
  // Typed freely; only a valid address is saved, so a half-typed one never breaks the settings.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? email?.to ?? workspaceEmail;
  const valid = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
  const bad = shown.trim() !== '' && !valid(shown);
  const emit = (next: { enabled?: boolean; to?: string; every?: number }) =>
    onChange({ enabled: next.enabled ?? enabled, to: 'to' in next ? next.to : email?.to, every: next.every ?? every });

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <Switch disabled={!canEdit} checked={enabled} onCheckedChange={(on) => emit({ enabled: on })} />
        {t('emailDigest')}
      </label>
      {enabled && (
        <>
          <Row label={t('emailEvery')} hint={t('emailEveryHint', { count: every })}>
            <Input type="number" min={1} max={100} disabled={!canEdit} value={every} onChange={(e) => emit({ every: Math.min(100, Math.max(1, Number(e.target.value) || 1)) })} />
          </Row>
          <Row label={t('emailTo')} hint={bad ? undefined : email?.to ? t('emailToHint') : t('emailToDefaultHint')}>
            <Input
              type="email"
              disabled={!canEdit}
              value={shown}
              aria-invalid={bad}
              onChange={(e) => {
                const v = e.target.value;
                setDraft(v);
                if (valid(v)) emit({ to: v.trim().toLowerCase() === workspaceEmail.toLowerCase() ? undefined : v.trim() });
              }}
              onBlur={() => {
                // Emptied or left half-typed: go back to the workspace email.
                if (shown.trim() === '' || bad) {
                  setDraft(null);
                  emit({ to: undefined });
                }
              }}
            />
            {bad && <p className="text-xs text-destructive">{t('emailToInvalid')}</p>}
          </Row>
        </>
      )}
    </div>
  );
}

/** Tags an older form stored by name: still applied, shown here so they can be cleared. */
function LegacyTags({ names, disabled, onClear, t }: { names?: string[]; disabled: boolean; onClear: () => void; t: ReturnType<typeof useTranslations> }) {
  if (!names || names.length === 0) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {t('legacyTags', { names: names.join(', ') })}{' '}
      <button type="button" disabled={disabled} className="text-primary underline" onClick={onClear}>
        {t('legacyTagsClear')}
      </button>
    </p>
  );
}

const toLocal = (iso?: string) => (iso ? new Date(iso).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : undefined);

type VerifyMode = 'off' | 'whatsapp' | 'email' | 'both';

/** "Verify the visitor": a code on WhatsApp and/or email before the lead is saved, only when it can work. */
function VerifyRow({
  t,
  canEdit,
  advanced,
  mode,
  avail,
  hasRequiredEmail,
  onChange,
  onTemplateCreated,
}: {
  t: ReturnType<typeof useTranslations>;
  canEdit: boolean;
  advanced: boolean;
  mode: VerifyMode;
  avail: VerifyAvailability | null;
  hasRequiredEmail: boolean;
  onChange: (m: VerifyMode) => void;
  onTemplateCreated?: () => void;
}) {
  const featureOn = useFeatureGate();
  const [busy, setBusy] = useState(false);
  const waOk = avail?.whatsapp.ok === true;
  const emailOk = avail?.email.ok === true && hasRequiredEmail;
  const opts: { value: VerifyMode; ok: boolean }[] = [
    { value: 'off', ok: true },
    { value: 'whatsapp', ok: waOk },
    { value: 'email', ok: emailOk },
    { value: 'both', ok: waOk && emailOk },
  ];
  // Without the WhatsApp channel its options go away (a saved one stays visible so it can be changed).
  const shownOpts = opts.filter((o) => featureOn('form.whatsapp') || o.value === mode || (o.value !== 'whatsapp' && o.value !== 'both'));
  const reasons: string[] = [];
  if (featureOn('form.whatsapp') && avail && !waOk) reasons.push(t(`verifyReason.wa_${avail.whatsapp.reason ?? 'no_connection'}`));
  if (avail && avail.email.ok && !hasRequiredEmail) reasons.push(t('verifyReason.email_field'));
  if (avail && !avail.email.ok) reasons.push(t('verifyReason.email_off'));
  const canCreateTemplate = featureOn('form.whatsapp') && (avail?.whatsapp.reason === 'no_template' || avail?.whatsapp.reason === 'template_rejected');

  async function createTemplate() {
    setBusy(true);
    const res = await fetch('/api/forms/verify-template', { method: 'POST' });
    setBusy(false);
    if (!res.ok) return toast.error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? t('verifyTemplateFailed'));
    toast.success(t('verifyTemplateSent'));
    onTemplateCreated?.();
  }

  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{t('verify')}</Label>
      <select
        className={selectCls}
        disabled={!canEdit || !advanced}
        value={mode}
        onChange={(e) => onChange(e.target.value as VerifyMode)}
      >
        {shownOpts.map((o) => (
          <option key={o.value} value={o.value} disabled={!o.ok && o.value !== mode}>
            {t(`verifyOption.${o.value}`)}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">{advanced ? t('verifyHint') : t('hideBrandingLocked')}</p>
      {advanced && reasons.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      {advanced && canCreateTemplate && canEdit ? (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void createTemplate()}>
          {t('verifyCreateTemplate')}
        </Button>
      ) : null}
    </div>
  );
}
