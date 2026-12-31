'use client';

import { Download, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { renderSVG } from 'uqr';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { cn } from '@/lib/utils';
import type { FormKind, FormSettings } from '@/lib/forms/types';
import { DEFAULT_LINK_ID, linkAttrs, linkUrl, type ShareLink } from '@/lib/forms/share-links';
import { CopyBox, Disclosure } from './copy-box';
import { UtmValuePicker, useUtmValues } from './utm-value-picker';

export function plainHtmlSnippet(origin: string, publicId: string): string {
  return `<form id="lead-form">
  <input name="phone" type="tel" placeholder="WhatsApp number" required>
  <input name="name" placeholder="Name">
  <button>Send</button>
</form>
<script>
document.getElementById('lead-form').addEventListener('submit', async function (e) {
  e.preventDefault();
  var f = new FormData(e.target);
  var res = await fetch('${origin}/api/public/forms/${publicId}/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Use the field ids from your form (the keys below are the defaults).
    body: JSON.stringify({ answers: { phone: f.get('phone'), name: f.get('name') } })
  });
  alert((await res.json()).ok ? 'Thanks!' : 'Please check your details');
});
</script>`;
}

/** Share: copy link + QR for a lead form, the one script line for a support button. */
export function ShareDialog({
  open,
  onOpenChange,
  kind,
  publicId,
  published = true,
  settings,
  patch,
  canEdit = false,
  dirty = false,
  saving = false,
  onSave,
  domainId,
  onEditAddress,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: FormKind;
  publicId: string;
  /** False for a draft/paused form: the link will not work yet. */
  published?: boolean;
  /** Lead forms: the form's settings, to keep several named links (UTM combinations) on it. */
  settings?: FormSettings;
  patch?: (p: Record<string, unknown>) => void;
  canEdit?: boolean;
  /** The form has unsaved changes (new links are saved with the form). */
  dirty?: boolean;
  saving?: boolean;
  onSave?: () => void;
  /** A support widget's saved domain, where `settings` is not passed (the forms list). */
  domainId?: string;
  /** Lead forms in the editor: opens the Custom domain tab. */
  onEditAddress?: () => void;
}) {
  const t = useTranslations('Forms.share');
  const [domains, setDomains] = useState<{ id: string; hostname: string }[]>([]);
  const [addresses, setAddresses] = useState<{ publicId: string; domainId: string; path: string }[]>([]);
  const featureOn = useFeatureGate();
  const showDomains = featureOn('settings.domains');
  useEffect(() => {
    if (!open || !showDomains) return;
    let cancelled = false;
    void fetch('/api/account/domains', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ domains: { id: string; hostname: string; status: string }[]; addresses: { publicId: string; domainId: string; path: string }[] }>) : null))
      .catch(() => null)
      .then((d) => {
        if (cancelled) return;
        setDomains((d?.domains ?? []).filter((x) => x.status === 'active'));
        setAddresses(d?.addresses ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [open, showDomains]);
  // The bot check only runs on hostnames it knows, so not on a business's own domain.
  const botCheck = !!settings?.rules?.turnstile;
  // A lead form has its own address (its Custom domain tab); a support widget picks a domain here.
  const address = kind === 'support' ? undefined : addresses.find((a) => a.publicId === publicId);
  const wanted = kind === 'support' ? (settings ? settings.domainId : domainId) : address?.domainId;
  const domain = botCheck ? null : domains.find((d) => d.id === wanted) ?? null;
  const origin = domain ? `https://${domain.hostname}` : typeof window === 'undefined' ? '' : window.location.origin;
  const links: ShareLink[] = useMemo(() => settings?.shareLinks ?? [], [settings?.shareLinks]);
  const [selectedId, setSelectedId] = useState(DEFAULT_LINK_ID);
  const selected = links.find((l) => l.id === selectedId) ?? null;
  const library = useUtmValues();
  const setLinks = (next: ShareLink[]) => patch?.({ shareLinks: next });
  const editLink = (id: string, change: Partial<ShareLink>) => setLinks(links.map((l) => (l.id === id ? { ...l, ...change } : l)));

  function addLink() {
    const id = `l_${Math.random().toString(36).slice(2, 8)}`;
    setLinks([...links, { id, name: t('linkN', { n: links.length + 1 }) }]);
    setSelectedId(id);
  }
  function deleteLink(id: string) {
    setLinks(links.filter((l) => l.id !== id));
    setSelectedId(DEFAULT_LINK_ID);
  }

  const base = domain && address ? `${origin}${address.path === '/' ? '' : address.path}` : `${origin}/f/${publicId}`;
  const link = useMemo(() => linkUrl(base, selected), [base, selected]);
  const svg = useMemo(() => renderSVG(link, { border: 2 }), [link]);
  const qrSrc = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

  function download(kindOf: 'svg' | 'png') {
    const a = document.createElement('a');
    if (kindOf === 'svg') {
      a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      a.download = `form-${publicId}.svg`;
      a.click();
      return;
    }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = 720;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 720, 720);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, 720, 720);
      a.href = c.toDataURL('image/png');
      a.download = `form-${publicId}.png`;
      a.click();
    };
    img.src = qrSrc;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{kind === 'support' ? t('supportHint') : t('leadHint')}</DialogDescription>
        </DialogHeader>

        {!published ? (
          <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">{t('notPublished')}</p>
        ) : null}

        {kind !== 'support' && onEditAddress && domains.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium">{t('domain')}</span>
            <Button type="button" size="xs" variant="outline" onClick={onEditAddress}>
              {domain ? t('changeAddress') : t('useDomain')}
            </Button>
            {botCheck ? <span className="text-muted-foreground w-full text-xs">{t('domainBotCheck')}</span> : null}
          </div>
        ) : null}
        {kind === 'support' && patch && domains.length > 0 ? (
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{t('domain')}</span>
            <select className="border-input bg-background h-9 w-full rounded-lg border px-2 text-sm" disabled={!canEdit} value={domain?.id ?? ''} onChange={(e) => patch({ domainId: e.target.value || undefined })}>
              <option value="">{typeof window === 'undefined' ? '' : window.location.host}</option>
              {domains.map((d) => (
                <option key={d.id} value={d.id} disabled={botCheck}>
                  {d.hostname}
                </option>
              ))}
            </select>
            {botCheck ? <span className="text-muted-foreground block text-xs">{t('domainBotCheck')}</span> : null}
          </label>
        ) : null}
        {kind === 'support' && patch && domains.length > 0 && dirty && onSave && canEdit ? (
          <div className="flex justify-end">
            <Button type="button" size="xs" disabled={saving} onClick={onSave}>
              {t('saveLinks')}
            </Button>
          </div>
        ) : null}

        {kind === 'support' ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{t('pasteBeforeBody')}</p>
            <CopyBox multiline value={`<script src="${origin}/embed.js" data-widget="${publicId}" async></script>`} />
          </div>
        ) : (
          <div className="space-y-4">
            {patch ? (
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('linksLabel')}>
                {[{ id: DEFAULT_LINK_ID, name: t('defaultLink') }, ...links].map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    role="tab"
                    aria-selected={selectedId === l.id}
                    onClick={() => setSelectedId(l.id)}
                    className={cn('max-w-40 truncate rounded-full border px-3 py-1 text-xs', selectedId === l.id ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted')}
                  >
                    {l.name || t('unnamedLink')}
                  </button>
                ))}
                {canEdit && links.length < 20 ? (
                  <Button type="button" size="xs" variant="ghost" onClick={addLink} className="gap-1">
                    <Plus className="size-3" />
                    {t('addLink')}
                  </Button>
                ) : null}
              </div>
            ) : null}

            <CopyBox value={link} />
            <div className="flex items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrSrc} alt={t('qrAlt')} className="size-32 rounded-lg border border-border bg-white p-1" />
              <div className="space-y-2">
                <Button variant="outline" size="sm" onClick={() => download('png')}>
                  <Download className="size-4" />
                  PNG
                </Button>
                <Button variant="outline" size="sm" onClick={() => download('svg')}>
                  <Download className="size-4" />
                  SVG
                </Button>
              </div>
            </div>

            {patch ? (
              <Disclosure title={t('tracking')} defaultOpen={Boolean(selected)} key={selectedId}>
                {selected ? (
                  <>
                    <p className="text-xs text-muted-foreground">{t('trackingHint')}</p>
                    <div className="space-y-1">
                      <span className="text-xs text-muted-foreground">{t('linkName')}</span>
                      <Input disabled={!canEdit} value={selected.name} maxLength={60} onChange={(e) => editLink(selected.id, { name: e.target.value })} />
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {(['source', 'medium', 'campaign'] as const).map((k) => (
                        <div key={k} className="space-y-1">
                          <span className="text-xs text-muted-foreground">{t(`pick.label.${k}`)}</span>
                          <UtmValuePicker kind={k} disabled={!canEdit} library={library} value={selected[k]} onChange={(v) => editLink(selected.id, { [k]: v })} />
                        </div>
                      ))}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(['term', 'content'] as const).map((k) => (
                        <div key={k} className="space-y-1">
                          <span className="text-xs text-muted-foreground">{t(`pick.label.${k}`)}</span>
                          <UtmValuePicker kind={k} disabled={!canEdit} library={library} value={selected[k]} onChange={(v) => editLink(selected.id, { [k]: v })} />
                        </div>
                      ))}
                    </div>
                    {canEdit ? (
                      <Button type="button" size="xs" variant="ghost" className="gap-1 text-destructive" onClick={() => deleteLink(selected.id)}>
                        <Trash2 className="size-3" />
                        {t('deleteLink')}
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">{t('defaultLinkHint')}</p>
                )}
              </Disclosure>
            ) : null}

            {dirty && onSave && canEdit ? (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
                <span>{t('unsavedLinks')}</span>
                <Button type="button" size="xs" disabled={saving} onClick={onSave}>
                  {t('saveLinks')}
                </Button>
              </div>
            ) : null}

            <Disclosure title={t('embed')}>
              {selected ? <p className="text-xs text-primary">{t('embedTagged', { name: selected.name || t('unnamedLink') })}</p> : null}
              <p className="text-xs text-muted-foreground">{t('embedScript')}</p>
              <CopyBox multiline value={`<div data-ogadesk-form="${publicId}"${linkAttrs(selected)}></div>\n<script src="${origin}/embed.js" async></script>`} />
              <p className="text-xs text-muted-foreground">{t('embedIframe')}</p>
              <CopyBox multiline value={`<iframe src="${linkUrl(`${origin}/embed/f/${publicId}`, selected)}" width="100%" height="520" style="border:0"></iframe>`} />
              <p className="text-xs text-muted-foreground">{t('embedHtml')}</p>
              <CopyBox multiline value={plainHtmlSnippet(origin, publicId)} />
            </Disclosure>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
