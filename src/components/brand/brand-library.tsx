'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Info, Loader2, Plus, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';

import { setBrand, useBrand } from '@/components/brand/use-brand';
import { BlocksPreview } from '@/components/templates/blocks-preview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/use-auth';
import { sampleEmail } from '@/lib/brand/apply';
import { EMPTY_BRAND, MAX_BRAND_COLORS, type Brand } from '@/lib/brand/types';
import { SOCIAL, type FontKey, type SocialNetwork } from '@/lib/templates/blocks';

const NETWORK: Record<SocialNetwork, string> = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp' };
const FONT_KEYS: FontKey[] = ['sans', 'serif', 'mono'];
const ERRORS = ['invalid', 'blocked', 'unreachable', 'too_large', 'limit'] as const;

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t pt-5 first:border-t-0 first:pt-0">
      <h2 className="text-lg font-semibold">{title}</h2>
      {hint ? <p className="text-muted-foreground text-sm">{hint}</p> : null}
      {children}
    </section>
  );
}

/** The Brand Library: a website's logo, colours, fonts and social links read for you (or typed in), with a live preview. */
export function BrandLibrary() {
  const t = useTranslations('BrandLibrary');
  const te = useTranslations('EmailEditor');
  const { canEditSettings } = useAuth();
  const stored = useBrand();
  const [edits, setEdits] = useState<Brand | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [detected, setDetected] = useState(false);
  const [busy, setBusy] = useState<'detect' | 'save' | 'logo' | null>(null);
  const file = useRef<HTMLInputElement>(null);

  if (stored === undefined) {
    return (
      <div role="status" aria-busy="true" className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-2">
        <div className="space-y-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 w-full" />)}</div>
        <Skeleton className="h-[480px] w-full" />
      </div>
    );
  }
  const draft: Brand = edits ?? stored ?? EMPTY_BRAND;
  const edit = (patch: Partial<Brand>) => setEdits({ ...draft, ...patch });
  const website = url ?? draft.website;
  const can = canEditSettings && busy === null;

  async function detect() {
    setBusy('detect');
    const r = await fetch('/api/brand/detect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: website }) }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { brand?: Brand; error?: string } | null;
    setBusy(null);
    if (!r?.ok || !d?.brand) {
      const code = ERRORS.find((e) => e === d?.error);
      return void toast.error(code ? t(`err_${code}`) : t('err_failed'));
    }
    setEdits(d.brand);
    setUrl(null);
    setDetected(true);
  }
  async function uploadLogo(f: File) {
    setBusy('logo');
    const form = new FormData();
    form.set('file', f);
    const r = await fetch('/api/templates/email/image', { method: 'POST', body: form }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { url?: string } | null;
    setBusy(null);
    if (!r?.ok || !d?.url) return void toast.error(t('logoFailed'));
    edit({ logoUrl: d.url });
  }
  async function save() {
    setBusy('save');
    const r = await fetch('/api/brand', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brand: { ...draft, website } }) }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { brand?: Brand } | null;
    setBusy(null);
    if (!r?.ok || !d?.brand) return void toast.error(t('saveFailed'));
    setBrand(d.brand);
    setEdits(null);
    setUrl(null);
    toast.success(t('saved'));
  }

  const sample = sampleEmail(draft);
  const usedNetworks = new Set(draft.social.map((s) => s.network));
  const nextNetwork = SOCIAL.find((n) => !usedNetworks.has(n));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/message-templates" aria-label={t('back')} className="text-muted-foreground hover:text-foreground"><ArrowLeft className="size-5" /></Link>
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
        </div>
        {canEditSettings ? (
          <Button disabled={!can} onClick={() => void save()}>
            {busy === 'save' ? <Loader2 className="size-4 animate-spin" /> : null} {busy === 'save' ? t('saving') : t('save')}
          </Button>
        ) : null}
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
        <fieldset disabled={!canEditSettings} className="space-y-6">
          <Section title={t('website')}>
            <div className="flex gap-2">
              <Input value={website} placeholder="https://yourbusiness.com" maxLength={300} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && website.trim() && can && void detect()} />
              <Button type="button" variant="outline" disabled={!can || !website.trim()} onClick={() => void detect()}>
                {busy === 'detect' ? <Loader2 className="size-4 animate-spin" /> : null} {busy === 'detect' ? t('detecting') : t('detect')}
              </Button>
            </div>
            {detected ? (
              <p className="bg-primary/5 text-primary flex items-start gap-2 rounded-lg p-3 text-sm"><Info className="mt-0.5 size-4 shrink-0" /> {t('detected')}</p>
            ) : (
              <p className="text-muted-foreground text-sm">{t('detectHint')}</p>
            )}
            <label className="block space-y-1 text-sm font-medium">
              {t('name')}
              <Input value={draft.name} maxLength={80} onChange={(e) => edit({ name: e.target.value })} />
            </label>
          </Section>

          <Section title={t('logo')}>
            <div className="flex h-36 items-center justify-center rounded-xl border bg-[repeating-conic-gradient(#e5e7eb_0%_25%,#fff_0%_50%)] bg-[length:20px_20px]">
              {draft.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={draft.logoUrl} alt={draft.name} className="max-h-28 max-w-[70%] object-contain" />
              ) : (
                <span className="bg-background/80 rounded px-2 py-1 text-sm">{t('noLogo')}</span>
              )}
            </div>
            <div className="flex gap-2">
              <input ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void uploadLogo(f); }} />
              <Button type="button" variant="outline" size="sm" disabled={!can} onClick={() => file.current?.click()}>
                {busy === 'logo' ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {t('uploadLogo')}
              </Button>
              {draft.logoUrl ? <Button type="button" variant="ghost" size="sm" disabled={!can} onClick={() => edit({ logoUrl: '' })}><Trash2 className="size-4" /> {t('removeLogo')}</Button> : null}
            </div>
          </Section>

          <Section title={t('colors')} hint={t('colorsHint')}>
            <div className="flex flex-wrap gap-2">
              {draft.colors.map((c, i) => (
                <span key={`${c}${i}`} className="group relative">
                  <input type="color" value={c} aria-label={c} onChange={(e) => edit({ colors: draft.colors.map((x, j) => (j === i ? e.target.value : x)) })} className="size-12 cursor-pointer rounded-xl border p-0.5" />
                  <button type="button" aria-label={t('removeColor')} onClick={() => edit({ colors: draft.colors.filter((_, j) => j !== i) })} className="bg-background absolute -top-1.5 -right-1.5 hidden rounded-full border p-0.5 group-hover:block"><X className="size-3" /></button>
                </span>
              ))}
              {draft.colors.length < MAX_BRAND_COLORS ? (
                <button type="button" aria-label={t('addColor')} title={t('addColor')} onClick={() => edit({ colors: [...draft.colors, '#2563eb'] })} className="bg-foreground text-background flex size-12 items-center justify-center rounded-xl"><Plus className="size-5" /></button>
              ) : null}
            </div>
          </Section>

          <Section title={t('fonts')} hint={t('fontsHint')}>
            {([['headingFont', t('headings')], ['bodyFont', t('paragraphs')]] as const).map(([key, label]) => (
              <label key={key} className="block space-y-1 text-sm font-medium">
                {label}
                <select value={draft[key]} onChange={(e) => edit({ [key]: e.target.value as FontKey })} className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm">
                  {FONT_KEYS.map((f) => <option key={f} value={f}>{te(f === 'sans' ? 'fontSans' : f === 'serif' ? 'fontSerif' : 'fontMono')}</option>)}
                </select>
              </label>
            ))}
          </Section>

          <Section title={t('social')}>
            <div className="space-y-2">
              {draft.social.map((s, i) => (
                <div key={s.network} className="flex items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/email-icons/${s.network}.png`} alt="" width={24} height={24} className="size-6 rounded-full" />
                  <select value={s.network} onChange={(e) => edit({ social: draft.social.map((x, j) => (j === i ? { ...x, network: e.target.value as SocialNetwork } : x)) })} className="border-input bg-background h-9 w-32 rounded-md border px-2 text-sm" aria-label={te('fNetwork')}>
                    {SOCIAL.filter((n) => n === s.network || !usedNetworks.has(n)).map((n) => <option key={n} value={n}>{NETWORK[n]}</option>)}
                  </select>
                  <Input value={s.url} placeholder="https://" maxLength={500} onChange={(e) => edit({ social: draft.social.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} />
                  <button type="button" aria-label={te('delete')} className="text-muted-foreground hover:text-destructive p-1" onClick={() => edit({ social: draft.social.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></button>
                </div>
              ))}
              {nextNetwork ? (
                <Button type="button" variant="outline" size="sm" onClick={() => edit({ social: [...draft.social, { network: nextNetwork, url: '' }] })}>
                  <Plus className="size-4" /> {t('addLink')}
                </Button>
              ) : null}
            </div>
          </Section>
        </fieldset>

        <aside className="lg:sticky lg:top-4 lg:self-start">
          <div className="bg-muted/40 space-y-3 rounded-2xl border p-4">
            <p className="text-sm font-medium">{t('preview')}</p>
            <div className="overflow-hidden rounded-xl border bg-white">
              <div className="flex gap-1.5 bg-neutral-200 px-3 py-2">{[0, 1, 2].map((i) => <span key={i} className="size-2.5 rounded-full bg-neutral-400" />)}</div>
              <div className="flex justify-center p-4" style={{ backgroundColor: sample.style.background }}>
                <BlocksPreview blocks={sample.blocks} style={sample.style} width={420} />
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
