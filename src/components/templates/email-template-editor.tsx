'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Code2, Eye, Loader2, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { FullScreenEditor } from '@/components/templates/full-screen-editor';
import { EmailGallery, type PickedContent } from '@/components/templates/email-gallery';
import { BlockEmailEditor } from '@/components/templates/block-email-editor';
import { TemplateEditorSkeleton } from '@/components/templates/editor-skeleton';
import { EmailPreview } from '@/components/templates/email-preview';
import { HtmlEmailEditor } from '@/components/templates/html-email-editor';
import { TemplateParamsProvider } from '@/components/templates/params-context';
import { UseViaApi } from '@/components/templates/use-via-api';
import { SimpleEmailEditor } from '@/components/templates/simple-email-editor';
import { STATUS_DOT } from '@/components/templates/status-dot';
import { VariablePicker } from '@/components/templates/variable-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SenderPicker } from '@/components/email/sender-picker';
import { CategoryPicker } from '@/components/templates/category-picker';
import { useAuth } from '@/hooks/use-auth';
import { blocksToHtml, type BlocksDoc } from '@/lib/templates/blocks';
import type { TemplateCategory } from '@/lib/templates/categories';
import type { EmailTemplate } from '@/lib/templates/email-templates';
import { cleanParams, paramKeysIn, sampleParams } from '@/lib/templates/params';
import { cn } from '@/lib/utils';
import { HeaderBack } from '@/components/layout/header-back';

const ERRORS: Record<string, 'errInvalid' | 'errTaken' | 'errLimit' | 'errUnavailable' | 'errNotReady' | 'errProvider'> = { invalid: 'errInvalid', taken: 'errTaken', limit: 'errLimit', unavailable: 'errUnavailable', not_ready: 'errNotReady', provider: 'errProvider' };

interface Draft {
  name: string;
  subject: string;
  previewText: string;
  mailboxId: string;
  emailSenderId: string;
  senderName: string;
  category: TemplateCategory;
  /** Example values by parameter name; the parameters themselves are the {{param.x}} tags in the text. */
  samples: Record<string, string>;
  editor: 'simple' | 'html' | 'blocks' | null;
  html: string;
  blocks: BlocksDoc | null;
}
const EMPTY: Draft = { name: '', subject: '', previewText: '', mailboxId: '', emailSenderId: '', senderName: '', category: 'marketing', samples: {}, editor: null, html: '', blocks: null };

function fromTemplate(x: EmailTemplate): Draft {
  return { name: x.name, subject: x.subject, previewText: x.preview_text, mailboxId: x.mailbox_id ?? '', emailSenderId: x.email_sender_id ?? '', senderName: x.sender_name ?? '', category: x.category ?? 'marketing', samples: Object.fromEntries((x.params ?? []).map((p) => [p.key, p.sample])), editor: x.editor, html: x.html, blocks: x.editor === 'blocks' ? (x.blocks as BlocksDoc | null) : null };
}

/** One email template: sender, subject, preview text and the content, written in the Simple or the HTML editor. `id` null = new. */
export function EmailTemplateEditor({ id }: { id: string | null }) {
  const t = useTranslations('EmailEditor');
  const th = useTranslations('TemplatesHub');
  const router = useRouter();
  const { canEditSettings } = useAuth();
  const [loaded, setLoaded] = useState(id === null);
  const [templateId, setTemplateId] = useState<string | null>(id);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saved, setSaved] = useState<EmailTemplate | null>(null);
  const [baseline, setBaseline] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [gallery, setGallery] = useState(false);
  // The editors open full screen; the page keeps the sender, subject and a preview of the content.
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [testing, setTesting] = useState(false);
  const [apiOpen, setApiOpen] = useState(false);
  // A new key re-creates the editor when the content is replaced from the gallery.
  const [editorKey, setEditorKey] = useState(0);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void fetch(`/api/templates/email?id=${id}`, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as { template: EmailTemplate };
        if (cancelled) return;
        setDraft(fromTemplate(d.template));
        setBaseline(fromTemplate(d.template));
        setSaved(d.template);
        setLoaded(true);
      })
      .catch(() => {
        toast.error(th('loadFailed'));
        router.replace('/message-templates');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  function pick(c: PickedContent) {
    setGallery(false);
    setDraft((d) => ({ ...d, ...(c.category ? { category: c.category } : {}), name: d.name.trim() ? d.name : (c.name ?? d.name), editor: c.editor, html: c.blocks ? blocksToHtml(c.blocks) : c.html, blocks: c.editor === 'blocks' ? (c.blocks ?? null) : null, samples: c.params?.length ? { ...d.samples, ...Object.fromEntries(c.params.map((p) => [p.key, p.sample])) } : d.samples, subject: d.subject.trim() ? d.subject : (c.subject ?? d.subject), previewText: d.previewText.trim() ? d.previewText : (c.previewText ?? d.previewText) }));
    setEditorKey((k) => k + 1);
    setEditing(true);
  }

  /** Saves the draft; the template's id, or false when it could not be saved. */
  async function save(): Promise<string | false> {
    setBusy(true);
    try {
      const r = await fetch('/api/templates/email', {
        method: templateId ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: templateId,
          name: draft.name,
          subject: draft.subject,
          html: draft.html,
          blocks: draft.blocks,
          editor: draft.editor ?? 'simple',
          preview_text: draft.previewText,
          mailbox_id: draft.mailboxId || null,
          email_sender_id: draft.emailSenderId || null,
          // A chosen sender carries its own name; an older template keeps the name it was saved with.
          sender_name: draft.emailSenderId ? '' : draft.senderName,
          category: draft.category,
          params: cleanParams(derived),
        }),
      });
      const d = (await r.json().catch(() => null)) as { template?: EmailTemplate; error?: string } | null;
      if (!r.ok || !d?.template) {
        toast.error(d?.error && ERRORS[d.error] ? t(ERRORS[d.error]) : th('actionFailed'));
        return false;
      }
      setSaved(d.template);
      setBaseline(draft);
      toast.success(th('saved'));
      if (!templateId) {
        setTemplateId(d.template.id);
        router.replace(`/message-templates/email/${d.template.id}`);
      }
      return d.template.id;
    } finally {
      setBusy(false);
    }
  }

  /** Save and go back to the page. Without a subject nothing can be saved yet, so go back and point at it. */
  async function saveAndQuit() {
    if (!draft.name.trim() || !draft.subject.trim()) {
      setEditing(false);
      toast.error(t('fsNeedSubject'));
      requestAnimationFrame(() => document.getElementById('email-subject')?.focus());
      return;
    }
    if (!dirty || (await save())) setEditing(false);
  }

  /** A test is always of the saved template (it was safety-checked), so unsaved changes are saved first. */
  async function sendTest() {
    let id = templateId;
    if (!id || dirty) {
      if (!draft.name.trim() || !draft.subject.trim()) {
        setPreview(false);
        setEditing(false);
        toast.error(t('fsNeedSubject'));
        requestAnimationFrame(() => document.getElementById('email-subject')?.focus());
        return;
      }
      const savedId = await save();
      if (!savedId) return;
      id = savedId;
    }
    setTesting(true);
    try {
      const r = await fetch('/api/templates/email/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
      const d = (await r.json().catch(() => null)) as { sentTo?: string; error?: string } | null;
      if (!r.ok || !d?.sentTo) toast.error(d?.error === 'limit' ? t('errTestLimit') : d?.error && ERRORS[d.error] ? t(ERRORS[d.error]) : th('actionFailed'));
      else toast.success(t('testSent', { email: d.sentTo }));
    } finally {
      setTesting(false);
    }
  }

  if (!loaded) return <TemplateEditorSkeleton />;
  const note = saved && saved.status !== 'ready' ? (saved.review_note ?? (saved.issues.length ? saved.issues.join(' · ') : null)) : null;
  const derived = draft.category === 'transactional' ? paramKeysIn(draft.subject, draft.previewText, draft.html).map((key) => ({ key, sample: draft.samples[key] ?? '' })) : [];
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline) || !saved;
  const canSave = canEditSettings && !busy && dirty && draft.name.trim() && draft.subject.trim() && draft.html.trim();
  const editable = canEditSettings;

  return (
    <TemplateParamsProvider value={{ on: draft.category === 'transactional', params: derived, setSample: (key, sample) => setDraft((d) => ({ ...d, samples: { ...d.samples, [key]: sample } })), applyAi: (a) => setDraft((d) => ({ ...d, category: a.category, name: d.name.trim() ? d.name : (a.name || d.name) })) }}>
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <HeaderBack href="/message-templates" label={th('back')} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-60 flex-1">
            <Input value={draft.name} maxLength={80} placeholder={t('namePlaceholder')} aria-label={th('nameLabel')} disabled={!editable} onChange={(e) => set('name', e.target.value)} className="h-10 max-w-md text-lg font-semibold" />
            {saved ? (
              <p className="text-muted-foreground mt-1 flex items-center gap-2 text-sm">
                <span className={cn('inline-block size-2 rounded-full', STATUS_DOT[saved.status])} />
                {saved.status === 'ready' ? th('noteReady') : saved.status === 'review' ? th('noteReview') : th('noteBlocked')}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {saved && saved.category === 'transactional' ? (
              <Button type="button" variant="outline" onClick={() => setApiOpen(true)}>
                <Code2 className="size-4" /> {th('useViaApi')}
              </Button>
            ) : null}
            <Button type="button" variant="outline" disabled={!draft.html.trim()} onClick={() => setPreview(true)}>
              <Eye className="size-4" /> {t('preview')}
            </Button>
            {editable ? (
              <Button type="button" disabled={!canSave} onClick={() => void save()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {busy ? th('saving') : th('save')}
              </Button>
            ) : null}
          </div>
        </div>
        {note ? (
          <div className="bg-muted mt-3 rounded-lg p-3 text-sm">
            <p className="font-medium">{th('issuesTitle')}</p>
            <p className="text-muted-foreground">{note}</p>
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <section className="bg-card space-y-3 rounded-xl border p-4">
          {draft.editor ? (
            <EmailPreview
              html={draft.html}
              params={sampleParams(derived)}
              title={<h2 className="font-medium">{t('content')}</h2>}
              actions={
                editable ? (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={() => setGallery(true)}>
                      {t('changeContent')}
                    </Button>
                    <Button type="button" size="sm" onClick={() => setEditing(true)}>
                      <Pencil className="size-4" /> {t('editContent')}
                    </Button>
                  </>
                ) : null
              }
            />
          ) : (
            <>
              <h2 className="font-medium">{t('content')}</h2>
              <div className="rounded-xl border border-dashed p-10 text-center">
                <p className="text-sm font-medium">{t('noContent')}</p>
                <p className="text-muted-foreground mt-1 text-xs">{t('noContentHint')}</p>
                {editable ? (
                  <Button type="button" className="mt-4" onClick={() => setGallery(true)}>
                    <Plus className="size-4" /> {t('addContent')}
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </section>

        <aside className="space-y-4">
          <section className="bg-card space-y-3 rounded-xl border p-4">
            <h2 className="font-medium">{t('sender')}</h2>
            <div className="block space-y-1 text-sm">
              <span className="font-medium">{t('mailbox')}</span>
              <SenderPicker value={draft.emailSenderId} disabled={!editable} onChange={(id) => setDraft((d) => ({ ...d, emailSenderId: id }))} label={t('mailbox')} />
            </div>
          </section>
          <section className="bg-card space-y-3 rounded-xl border p-4">
            <CategoryPicker value={draft.category} onChange={(c) => set('category', c)} disabled={!editable} />
          </section>
          <section className="bg-card space-y-3 rounded-xl border p-4">
            <div className="space-y-1 text-sm">
              <div className="flex items-center justify-between">
                <label htmlFor="email-subject" className="font-medium">{t('subject')}</label>
                <VariablePicker disabled={!editable} onPick={(tag) => (draft.subject.length + tag.length > 200 ? toast.error(t('personalizeTooLong')) : set('subject', `${draft.subject}${tag}`))} />
              </div>
              <Input id="email-subject" value={draft.subject} maxLength={200} disabled={!editable} onChange={(e) => set('subject', e.target.value)} />
            </div>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t('previewText')}</span>
              <Input value={draft.previewText} maxLength={200} disabled={!editable} onChange={(e) => set('previewText', e.target.value)} />
              <span className="text-muted-foreground block text-xs">{t('previewTextHint')}</span>
            </label>
          </section>
        </aside>
      </div>

      {editing && draft.editor ? (
        <FullScreenEditor
          name={draft.name} onName={(v) => set('name', v)} dirty={dirty} saving={busy} editable={editable}
          onBack={() => setEditing(false)} onPreview={() => setPreview(true)} previewDisabled={!draft.html.trim()}
          onSaveQuit={() => void saveAndQuit()} className={draft.editor === 'blocks' ? '' : 'mx-auto w-full max-w-6xl'}
        >
          {draft.editor === 'simple' ? (
            <SimpleEmailEditor key={editorKey} html={draft.html} disabled={!editable} onChange={(html) => set('html', html)} />
          ) : draft.editor === 'blocks' && draft.blocks ? (
            <BlockEmailEditor key={editorKey} doc={draft.blocks} disabled={!editable} onChange={(blocks) => setDraft((d) => ({ ...d, blocks, html: blocksToHtml(blocks) }))} />
          ) : (
            <HtmlEmailEditor key={editorKey} html={draft.html} disabled={!editable} onChange={(html) => set('html', html)} />
          )}
        </FullScreenEditor>
      ) : null}

      <EmailGallery open={gallery} onClose={() => setGallery(false)} onPick={pick} currentId={templateId} />
      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('preview')}</DialogTitle>
          </DialogHeader>
          <div className="text-muted-foreground space-y-0.5 text-sm">
            <p><span className="font-medium">{t('subject')}:</span> {draft.subject}</p>
            {draft.previewText ? <p>{draft.previewText}</p> : null}
          </div>
          <EmailPreview html={draft.html} params={sampleParams(derived)} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs">{!saved || dirty ? t('testSavesFirst') : t('previewNote')}</p>
            {editable ? (
              <Button type="button" variant="outline" disabled={testing || busy || !draft.html.trim()} onClick={() => void sendTest()}>
                {testing || busy ? <Loader2 className="size-4 animate-spin" /> : null} {testing ? t('sendingTest') : !saved || dirty ? t('saveAndSendTest') : t('sendTest')}
              </Button>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
      <UseViaApi open={apiOpen} onOpenChange={setApiOpen} template={saved ? { channel: 'email', id: saved.id, name: saved.name } : null} />
    </div>
    </TemplateParamsProvider>
  );
}
