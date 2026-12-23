'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useEmailApi } from '@/components/settings/email-api';
import type { EmailTemplate } from '@/lib/templates/email-templates';
import { cn } from '@/lib/utils';

type Draft = { id: string | null; name: string; subject: string; body: string };

/** Email templates, each with the result of its safety check. */
export function EmailTemplates({ canEdit, createSignal = 0 }: { canEdit: boolean; createSignal?: number }) {
  const t = useTranslations('Settings.emailDomain.templates');
  const api = useEmailApi();
  const [templates, setTemplates] = useState<EmailTemplate[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/account/email-domain/templates', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ templates: EmailTemplate[] }>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setTemplates(d?.templates ?? []));
    return () => {
      cancelled = true;
    };
  }, []);

  // The page's "Create template" button asks for a new template by bumping this number.
  useEffect(() => {
    if (createSignal > 0 && canEdit) setDraft({ id: null, name: '', subject: '', body: '' });
  }, [createSignal, canEdit]);

  if (!templates) return <Loader2 className="text-muted-foreground size-5 animate-spin" />;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    const d = await api<{ template: EmailTemplate }>('/api/account/email-domain/templates', draft.id ? 'PATCH' : 'POST', draft);
    setBusy(false);
    if (!d) return;
    setTemplates((list) => [...(list ?? []).filter((x) => x.id !== d.template.id), d.template].sort((a, b) => a.name.localeCompare(b.name)));
    setDraft(null);
  }

  async function remove(x: EmailTemplate) {
    if (!window.confirm(t('confirmRemove', { name: x.name }))) return;
    if (await api(`/api/account/email-domain/templates?id=${x.id}`, 'DELETE')) setTemplates((list) => (list ?? []).filter((y) => y.id !== x.id));
  }

  return (
    <div className="space-y-2">
      {canEdit ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setDraft({ id: null, name: '', subject: '', body: '' })}>
            {t('add')}
          </Button>
        </div>
      ) : null}
      {templates.length === 0 ? <p className="text-muted-foreground text-sm">{t('none')}</p> : null}
      <ul className="space-y-2">
        {templates.map((x) => (
          <li key={x.id} className="rounded-lg border py-1.5 pr-1.5 pl-3">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{x.name}</span>
              <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-medium', x.status === 'ready' ? 'bg-primary/10 text-primary' : x.status === 'blocked' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')}>
                {t(`status.${x.status}`)}
              </span>
              {canEdit ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => setDraft({ id: x.id, name: x.name, subject: x.subject, body: x.body })}>
                    {t('edit')}
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`${t('remove')} ${x.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => void remove(x)}>
                    <Trash2 className="size-4" />
                  </Button>
                </>
              ) : null}
            </div>
            {x.status !== 'ready' && (x.review_note || x.issues.length > 0) ? <p className="text-muted-foreground pt-1 text-xs">{x.review_note ?? x.issues.join(' · ')}</p> : null}
          </li>
        ))}
      </ul>

      <Dialog open={!!draft} onOpenChange={(next) => !next && setDraft(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t('edit') : t('add')}</DialogTitle>
          </DialogHeader>
          {draft ? (
            <form onSubmit={save} className="space-y-3">
              <label className="block space-y-1 text-sm font-medium">
                {t('name')}
                <Input value={draft.name} maxLength={80} autoFocus onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <label className="block space-y-1 text-sm font-medium">
                {t('subject')}
                <Input value={draft.subject} maxLength={200} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
              </label>
              <label className="block space-y-1 text-sm font-medium">
                {t('body')}
                <Textarea rows={8} value={draft.body} maxLength={10000} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
              </label>
              <p className="text-muted-foreground text-xs">{t('hint', { example: '{{name}}' })}</p>
              <div className="flex justify-end">
                <Button type="submit" disabled={busy || !draft.name.trim() || !draft.subject.trim() || !draft.body.trim()}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  {busy ? t('checking') : t('save')}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
