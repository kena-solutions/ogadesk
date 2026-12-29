'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

import { CopyBox, Disclosure } from '@/components/forms/copy-box';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { usesContact } from '@/lib/templates/variable-tags';
import { apiSnippets } from '@/lib/templates/api-snippets';
import type { TemplateParam } from '@/lib/templates/params';

export interface ApiTemplate {
  channel: 'email' | 'sms' | 'whatsapp';
  id: string;
  name: string;
  /** WhatsApp. */
  language?: string;
  /** WhatsApp: the body, to count its {{1}} variables. */
  body?: string;
}

/** Only transactional email and SMS templates and WhatsApp utility templates are sent through the API. */
export const usableViaApi = (r: { channel: string; category: string }) => (r.channel === 'whatsapp' ? r.category === 'utility' : r.category === 'transactional');

const positional = (body: string | undefined) => Math.max(0, ...[...(body ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])));

/** How to send one template with the API: the endpoint, the template's own parameters and copy-ready code. */
export function UseViaApi({ template, open, onOpenChange }: { template: ApiTemplate | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('TemplatesHub');
  const [lang, setLang] = useState<'curl' | 'javascript' | 'python'>('curl');
  const [params, setParams] = useState<TemplateParam[] | null>(null);
  const [needsContact, setNeedsContact] = useState(false);
  const [senders, setSenders] = useState<{ value: string; name?: string; id?: string }[] | null>(null);
  /** SMS: the sender ID chosen on the template. */
  const [templateSender, setTemplateSender] = useState<string | null>(null);
  const channel = template?.channel;
  const id = template?.id;

  useEffect(() => {
    if (!open || !channel || !id) return;
    if (channel === 'whatsapp') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setParams([]);
      setSenders([]);
      return;
    }
    let cancelled = false;
    setParams(null);
    setSenders(null);
    setTemplateSender(null);
    void fetch(`/api/templates/senders?channel=${channel}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ senders: { value: string; name?: string; id?: string }[] }>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setSenders(d?.senders ?? []));
    void fetch(`/api/templates/${channel}?id=${id}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ template: { params?: TemplateParam[]; subject?: string; preview_text?: string; body?: string; html?: string; sender_id?: string | null } }>) : null))
      .catch(() => null)
      .then((d) => {
        if (cancelled) return;
        setParams(d?.template.params ?? []);
        setTemplateSender(d?.template.sender_id ?? null);
        const x = d?.template;
        setNeedsContact(x ? usesContact(channel, x.subject ?? '', x.preview_text ?? '', x.body ?? '', x.html ?? '') : false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, channel, id]);

  const snippets = useMemo(() => {
    if (!template || params === null || senders === null) return null;
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return apiSnippets({ origin, channel: template.channel, templateId: template.id, templateName: template.name, language: template.language, from: (senders.find((s) => s.id && s.id === templateSender) ?? senders[0])?.value, needsContact, params: params.map((p) => p.key), positional: positional(template.body) });
  }, [template, params, senders, needsContact, templateSender]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('apiTitle', { name: template?.name ?? '' })}</DialogTitle>
          <DialogDescription>{t('apiIntro')}</DialogDescription>
        </DialogHeader>
        {!snippets || !template ? (
          <Loader2 className="text-muted-foreground mx-auto size-5 animate-spin" />
        ) : (
          <div className="space-y-4 text-sm">
            <p>
              <Link href="/settings?tab=api" className="text-primary underline">{t('apiKeyLink')}</Link>
            </p>
            <div className="space-y-1">
              <p className="font-medium">{t('apiEndpoint')}</p>
              <CopyBox value={`POST ${snippets.endpoint}`} />
            </div>
            {template.channel !== 'whatsapp' ? (
              <div className="space-y-1">
                <p className="font-medium">{t('apiTemplateId')}</p>
                <CopyBox value={template.id} />
              </div>
            ) : null}
            {template.channel !== 'whatsapp' ? (
              <div className="space-y-1">
                <p className="font-medium">{t('apiFrom')}</p>
                {senders && senders.length > 0 ? (
                  <>
                    <ul className="flex flex-wrap gap-1.5">
                      {senders.map((s) => (
                        <li key={s.value} className="bg-muted rounded-md px-2 py-0.5 font-mono text-xs">{s.value}</li>
                      ))}
                    </ul>
                    <p className="text-muted-foreground text-xs">{t('apiFromHint', { first: senders[0].value })}</p>
                  </>
                ) : (
                  <p className="text-muted-foreground text-xs">{t('apiFromNone')}</p>
                )}
              </div>
            ) : null}
            {needsContact ? (
              <div className="space-y-1">
                <p className="font-medium">{t('apiContact')}</p>
                <p className="text-muted-foreground text-xs">{t('apiContactHint')}</p>
              </div>
            ) : null}
            <div className="space-y-1">
              <p className="font-medium">{t('apiParams')}</p>
              {template.channel === 'whatsapp' ? (
                <p className="text-muted-foreground text-xs">{t('apiWhatsappParams')}</p>
              ) : params && params.length > 0 ? (
                <>
                  <ul className="flex flex-wrap gap-1.5">
                    {params.map((p) => (
                      <li key={p.key} className="bg-muted rounded-md px-2 py-0.5 font-mono text-xs">{p.key}</li>
                    ))}
                  </ul>
                  <p className="text-muted-foreground text-xs">{t('apiParamsHint')}</p>
                </>
              ) : (
                <p className="text-muted-foreground text-xs">{t('apiParamsNone')}</p>
              )}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{t('apiRequest')}</p>
                <SegmentedControl
                  className="w-auto"
                  value={lang}
                  onChange={setLang}
                  options={[
                    { value: 'curl', label: 'cURL' },
                    { value: 'javascript', label: 'JavaScript' },
                    { value: 'python', label: 'Python' },
                  ]}
                />
              </div>
              <CopyBox multiline value={snippets[lang]} />
            </div>
            <div className="space-y-1">
              <p className="font-medium">{t('apiResponse')}</p>
              <CopyBox multiline value={snippets.response} />
            </div>
            {snippets.bulk ? (
              <Disclosure title={t('apiBulkTitle')}>
                <div className="space-y-2">
                  <p className="text-muted-foreground text-xs">{t('apiBulkHint')}</p>
                  <CopyBox multiline value={snippets.bulk} />
                </div>
              </Disclosure>
            ) : null}
            <Disclosure title={t('apiNotes')}>
              <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
                <li>{t('apiNoteKey')}</li>
                {template.channel === 'whatsapp' ? <li>{t('apiNoteWhatsapp')}</li> : <li>{t('apiNoteOptOut')}</li>}
                {template.channel === 'sms' ? <li>{t('apiNoteSms')}</li> : null}
                {template.channel === 'email' ? <li>{t('apiNoteEmail')}</li> : null}
                <li>{t('apiNoteErrors')}</li>
              </ul>
            </Disclosure>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
