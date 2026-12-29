'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Code2, Loader2, Smile } from 'lucide-react';
import { toast } from 'sonner';

import { TemplateEditorSkeleton } from '@/components/templates/editor-skeleton';
import { STATUS_DOT } from '@/components/templates/status-dot';
import { Button } from '@/components/ui/button';
import { CategoryPicker } from '@/components/templates/category-picker';
import { UseViaApi } from '@/components/templates/use-via-api';
import { TemplateParamsProvider } from '@/components/templates/params-context';
import { ChipTextEditor, type ChipTextHandle } from '@/components/templates/chip-text-editor';
import { VariableDialog, VariablePicker } from '@/components/templates/variable-picker';
import { Input } from '@/components/ui/input';
import { AiDraftBox } from '@/components/templates/ai-draft-box';
import { AiTextAssist } from '@/components/templates/ai-text-assist';
import { askAiTemplate } from '@/components/templates/ai-email-client';
import type { TemplateCategory } from '@/lib/templates/categories';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { smsLength } from '@/lib/channels/sms/segments';
import { SMS_GALLERY } from '@/lib/templates/sms-gallery';
import type { SmsTemplate } from '@/lib/templates/sms-templates';
import { cleanParams, fillParams, paramKeysIn, sampleParams, type TemplateParam } from '@/lib/templates/params';
import { fillSample } from '@/lib/templates/variable-tags';
import { fillVariables, SAMPLE_CONTACT } from '@/lib/templates/variables';
import { cn } from '@/lib/utils';
import { HeaderBack } from '@/components/layout/header-back';

const EMOJI = ['😀', '😊', '👍', '🙏', '🎉', '❤️', '🔥', '✅', '📦', '🚚', '📅', '💳', '🎁', '⭐', '👋', '🛒'];
const ERRORS: Record<string, 'errInvalid' | 'errTaken' | 'errLimit' | 'errUnavailable'> = { invalid: 'errInvalid', taken: 'errTaken', limit: 'errLimit', unavailable: 'errUnavailable' };

/** One SMS template: name, message, live part counter, phone preview and the safety result. `id` null = new. */
export function SmsTemplateEditor({ id }: { id: string | null }) {
  const t = useTranslations('TemplatesHub');
  const tc = useTranslations('EmailCampaigns');
  const router = useRouter();
  const { canEditSettings, account, accountTimezone } = useAuth();
  const [loaded, setLoaded] = useState(id === null);
  const [templateId, setTemplateId] = useState<string | null>(id);
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('marketing');
  const [samples, setSamples] = useState<Record<string, string>>({});
  /** The sender ID chosen here; null follows the default one. */
  const [senderId, setSenderId] = useState<string | null>(null);
  const [senders, setSenders] = useState<{ id: string; value: string }[]>([]);
  const [apiOpen, setApiOpen] = useState(false);
  const apiAllowed = useFeatureGate()('action.templateApi');
  const [saved, setSaved] = useState<SmsTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const box = useRef<ChipTextHandle>(null);
  const te = useTranslations('EmailEditor');
  const [chipEdit, setChipEdit] = useState<{ pos: number; tag: string } | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void fetch(`/api/templates/sms?id=${id}`, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as { template: SmsTemplate };
        if (cancelled) return;
        setName(d.template.name);
        setBody(d.template.body);
        setCategory(d.template.category ?? 'marketing');
        setSamples(Object.fromEntries(((d.template.params ?? []) as TemplateParam[]).map((p) => [p.key, p.sample])));
        setSenderId(d.template.sender_id ?? null);
        setSaved(d.template);
        setLoaded(true);
      })
      .catch(() => {
        toast.error(t('loadFailed'));
        router.replace('/message-templates');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/channels/sms/info', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ senders?: { id: string; value: string }[] }>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setSenders(d?.senders ?? []));
    return () => {
      cancelled = true;
    };
  }, []);
  // A chosen sender that has since been switched off shows as the default, which is what would be used.
  const sender = senders.find((x) => x.id === senderId) ?? senders[0];

  // What a person would receive: parts are counted on the filled text, not on the tags.
  const params = useMemo<TemplateParam[]>(() => (category === 'transactional' ? paramKeysIn(body).map((key) => ({ key, sample: samples[key] ?? '' })) : []), [body, category, samples]);
  const filled = useMemo(() => fillVariables(fillSample(fillParams(body, sampleParams(params)), { businessName: account?.name, timeZone: accountTimezone }), SAMPLE_CONTACT), [body, params, account?.name, accountTimezone]);
  const length = useMemo(() => smsLength(filled), [filled]);

  function insert(text: string) {
    box.current?.insertText(text);
    setEmojiOpen(false);
  }

  // "Draft with AI" / "Edit with AI": the whole message, its category and examples, and a name when there is none yet.
  async function draft(instruction: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const out = await askAiTemplate<{ name: string; category: TemplateCategory; body: string; params: TemplateParam[] }>(
      '/api/templates/sms/ai',
      body.trim() ? { mode: 'refine', body, instruction, category } : { mode: 'create', prompt: instruction, category },
    );
    if (!out.ok) return out;
    setBody(out.data.body);
    setCategory(out.data.category);
    setName((n) => (n.trim() ? n : out.data.name));
    setSamples((m) => ({ ...m, ...Object.fromEntries((out.data.params ?? []).map((p) => [p.key, p.sample])) }));
    return { ok: true };
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/templates/sms', {
        method: templateId ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: templateId, name, body, category, params: cleanParams(params), senderId }),
      });
      const d = (await r.json().catch(() => null)) as { template?: SmsTemplate; error?: string } | null;
      if (!r.ok || !d?.template) {
        toast.error(d?.error && ERRORS[d.error] ? t(ERRORS[d.error]) : t('actionFailed'));
        return;
      }
      setSaved(d.template);
      setSamples(Object.fromEntries(((d.template.params ?? []) as TemplateParam[]).map((p) => [p.key, p.sample])));
      toast.success(t('saved'));
      if (!templateId) {
        setTemplateId(d.template.id);
        router.replace(`/message-templates/sms/${d.template.id}`);
      }
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return <TemplateEditorSkeleton />;
  const note = saved && saved.status !== 'ready' ? (saved.review_note ?? (saved.issues.length ? saved.issues.join(' · ') : null)) : null;
  const dirty = !saved || (saved.sender_id ?? null) !== senderId || saved.name !== name.trim() || saved.body !== body.trim() || saved.category !== category || JSON.stringify(saved.params ?? []) !== JSON.stringify(cleanParams(params));

  return (
    <TemplateParamsProvider value={{ on: category === 'transactional', params, setSample: (key, sample) => setSamples((m) => ({ ...m, [key]: sample })) }}>
    <form onSubmit={save} className="mx-auto max-w-5xl space-y-6">
      <div>
        <HeaderBack href="/message-templates" label={t('back')} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">{templateId ? t('editSms') : t('newSms')}</h1>
            {saved ? (
              <p className="text-muted-foreground mt-1 flex items-center gap-2 text-sm">
                <span className={cn('inline-block size-2 rounded-full', STATUS_DOT[saved.status])} />
                {saved.status === 'ready' ? t('noteReady') : saved.status === 'review' ? t('noteReview') : t('noteBlocked')}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {saved && saved.category === 'transactional' && apiAllowed ? (
              <Button type="button" variant="outline" onClick={() => setApiOpen(true)}><Code2 className="size-4" /> {t('useViaApi')}</Button>
            ) : null}
          {canEditSettings ? (
            <Button type="submit" disabled={busy || !dirty || !name.trim() || !body.trim()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {busy ? t('saving') : t('save')}
            </Button>
          ) : null}
          </div>
        </div>
        {note ? (
          <div className="bg-muted mt-3 rounded-lg p-3 text-sm">
            <p className="font-medium">{t('issuesTitle')}</p>
            <p className="text-muted-foreground">{note}</p>
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          {canEditSettings && !templateId && !body.trim() ? (
            <label className="block space-y-1 text-sm font-medium">
              {t('smsExamples')}
              <select
                value=""
                onChange={(e) => {
                  const example = SMS_GALLERY.find((x) => x.id === e.target.value);
                  if (!example) return;
                  setBody(example.body);
                  setName((n) => n || example.name);
                }}
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm font-normal"
              >
                <option value="">{t('smsExampleNone')}</option>
                {SMS_GALLERY.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="block space-y-1 text-sm font-medium">
            {t('nameLabel')}
            <Input value={name} maxLength={80} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} disabled={!canEditSettings} />
          </label>
          <CategoryPicker value={category} onChange={setCategory} disabled={!canEditSettings} />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="sms-body" className="text-sm font-medium">{t('messageLabel')}</label>
              <AiDraftBox hasContent={!!body.trim()} disabled={!canEditSettings} placeholder={body.trim() ? te('aiEditPlaceholder') : te('aiSmsPlaceholder')} run={draft} />
            </div>
            <ChipTextEditor
              id="sms-body"
              handleRef={box}
              rows={6}
              value={body}
              maxLength={1600}
              placeholder={t('messagePlaceholder', { variable: '{{first_name}}' })}
              onChange={setBody}
              disabled={!canEditSettings}
              onChipClick={(pos, tag) => canEditSettings && setChipEdit({ pos, tag })}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex flex-wrap items-center gap-1.5">
                <Button type="button" variant="outline" size="sm" aria-label={t('emoji')} onClick={() => setEmojiOpen((v) => !v)} disabled={!canEditSettings}>
                  <Smile className="size-4" />
                </Button>
                {emojiOpen ? (
                  <div className="bg-popover absolute top-9 left-0 z-10 grid grid-cols-8 gap-1 rounded-lg border p-2 shadow-md">
                    {EMOJI.map((e) => (
                      <button key={e} type="button" className="hover:bg-muted rounded p-1 text-lg" onClick={() => insert(e)}>
                        {e}
                      </button>
                    ))}
                  </div>
                ) : null}
                <VariablePicker onPick={(tag) => box.current?.insertTag(tag)} disabled={!canEditSettings} />
                <AiTextAssist endpoint="/api/templates/sms/ai" getText={() => body} onApply={setBody} disabled={!canEditSettings || !body.trim()} />
              </div>
              <p className="text-muted-foreground text-xs tabular-nums">{t('counter', { length: length.length, parts: length.parts })}</p>
            </div>
            <p className="text-muted-foreground text-xs">{length.encoding === 'gsm' ? t('encodingGsm') : t('encodingUnicode')}</p>
          </div>
          <p className="text-muted-foreground text-xs">{t('footerNote')}</p>
          {senders.length > 1 ? null : <p className="text-muted-foreground text-xs">{t('senderNote')}</p>}
        </div>

        <div>
          {senders.length > 1 && sender ? (
            <div className="mb-4 space-y-1">
              <p className="text-sm font-medium">{tc('smsSenderLabel')}</p>
              <select
                aria-label={tc('smsSenderLabel')}
                value={sender.id}
                onChange={(e) => setSenderId(e.target.value)}
                disabled={!canEditSettings}
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              >
                {senders.map((x) => (
                  <option key={x.id} value={x.id}>{x.value}</option>
                ))}
              </select>
            </div>
          ) : null}
          <p className="mb-2 text-sm font-medium">{t('previewTitle')}</p>
          <div className="bg-muted mx-auto w-full max-w-[280px] rounded-[2rem] border-4 border-neutral-800 p-4">
            {sender ? <p className="text-muted-foreground mb-2 text-center text-xs font-medium">{sender.value}</p> : null}
            <div className="bg-background min-h-40 rounded-2xl rounded-tl-sm p-3 text-sm whitespace-pre-wrap break-words">
              {body.trim() ? filled : <span className="text-muted-foreground">{t('previewEmpty')}</span>}
            </div>
          </div>
        </div>
      </div>
    <VariableDialog
      open={chipEdit !== null}
      onOpenChange={(o) => !o && setChipEdit(null)}
      initialTag={chipEdit?.tag ?? ''}
      title={te('editVariable')}
      saveLabel={te('save')}
      onSave={(tag) => {
        if (chipEdit) box.current?.setChip(chipEdit.pos, tag);
        setChipEdit(null);
      }}
    />
    <UseViaApi open={apiOpen} onOpenChange={setApiOpen} template={saved ? { channel: 'sms', id: saved.id, name: saved.name } : null} />
    </form>
    </TemplateParamsProvider>
  );
}
