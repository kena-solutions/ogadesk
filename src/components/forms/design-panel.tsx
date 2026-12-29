'use client';

import { AlignCenter, AlignLeft, AlignRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { BrandCard } from '@/components/brand/brand-card';
import { useBrand } from '@/components/brand/use-brand';
import { ImagePicker } from '@/components/media/image-picker';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Textarea } from '@/components/ui/textarea';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { brandAccent } from '@/lib/brand/apply';
import { COUNTRIES } from '@/lib/forms/countries';
import type { FormKind, FormSettings } from '@/lib/forms/types';
import { Row, selectCls } from './settings-row';

/** How the public form looks. Lives on the form page (Design tab) for lead forms and in Settings for Support. */
export function DesignPanel({
  kind,
  settings: s,
  canEdit,
  liveChat = false,
  patch,
}: {
  kind: FormKind;
  settings: FormSettings;
  canEdit: boolean;
  liveChat?: boolean;
  patch: (p: Record<string, unknown>) => void;
}) {
  const t = useTranslations('Forms.settings');
  const brand = useBrand();
  const featureOn = useFeatureGate();
  const swatches = featureOn('settings.brandLibrary') ? brand?.colors ?? [] : [];
  return (
    <>
                {!liveChat && (
                  <BrandCard disabled={!canEdit} applyLabel={t('brandApply')} onApply={() => patch({ accent: undefined, ...(brand?.logoUrl ? { logoUrl: brand.logoUrl } : {}) })} />
                )}
                {!liveChat && (
                  <>
                <Row label={t('formTitle')}>
                  <Input disabled={!canEdit} value={s.title ?? ''} onChange={(e) => patch({ title: e.target.value })} />
                </Row>
                <Row label={t('description')}>
                  <Textarea rows={2} disabled={!canEdit} value={s.description ?? ''} onChange={(e) => patch({ description: e.target.value })} />
                </Row>
                <Row label={t('buttonText')}>
                  <Input disabled={!canEdit} value={s.buttonText ?? ''} onChange={(e) => patch({ buttonText: e.target.value })} />
                </Row>
                  </>
                )}
                <div className="grid grid-cols-2 gap-3">
                  {!liveChat && (
                  <Row label={t('accent')}>
                    <input type="color" disabled={!canEdit} value={s.accent ?? brandAccent(brand) ?? '#10b981'} onChange={(e) => patch({ accent: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-muted" />
                    {swatches.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1.5">
                        {swatches.map((c) => (
                          <button key={c} type="button" title={c} aria-label={c} aria-pressed={s.accent === c} disabled={!canEdit} onClick={() => patch({ accent: c })} className={`size-6 rounded-md border ${s.accent === c ? 'ring-2 ring-primary ring-offset-1' : ''}`} style={{ backgroundColor: c }} />
                        ))}
                      </div>
                    )}
                  </Row>
                  )}
                  <Row label={t('language')}>
                    <select className={selectCls} disabled={!canEdit} value={s.language ?? 'en'} onChange={(e) => patch({ language: e.target.value })}>
                      {['en', 'es', 'fr', 'pt', 'ko'].map((l) => (
                        <option key={l} value={l}>
                          {l.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </Row>
                </div>
                {!liveChat && (
                  <>
                <div className="grid grid-cols-2 items-start gap-3">
                  <Row label={t('logoUrl')}>
                    <ImagePicker disabled={!canEdit} value={s.logoUrl} shape="wide" onChange={(url) => patch({ logoUrl: url ?? undefined })} />
                  </Row>
                  {kind === 'lead' && (
                    <Row label={t('backgroundImage')}>
                      <ImagePicker disabled={!canEdit} value={s.backgroundImage} shape="wide" onChange={(url) => patch({ backgroundImage: url ?? undefined })} />
                    </Row>
                  )}
                </div>
                {kind === 'lead' && <p className="text-xs text-muted-foreground">{t('backgroundImageHint')}</p>}
                {s.logoUrl && (
                  <div className="grid grid-cols-2 gap-3">
                    <Row label={t('logoAlign')}>
                      <SegmentedControl
                        aria-label={t('logoAlign')}
                        disabled={!canEdit}
                        value={s.logoAlign ?? 'left'}
                        onChange={(logoAlign) => patch({ logoAlign })}
                        options={[
                          { value: 'left', label: t('alignLeft'), icon: <AlignLeft className="size-4" />, iconOnly: true },
                          { value: 'center', label: t('alignCenter'), icon: <AlignCenter className="size-4" />, iconOnly: true },
                          { value: 'right', label: t('alignRight'), icon: <AlignRight className="size-4" />, iconOnly: true },
                        ]}
                      />
                    </Row>
                    <Row label={t('logoSize')}>
                      <SegmentedControl
                        aria-label={t('logoSize')}
                        disabled={!canEdit}
                        value={s.logoSize ?? 'medium'}
                        onChange={(logoSize) => patch({ logoSize })}
                        options={[
                          { value: 'small', label: t('sizeSmall') },
                          { value: 'medium', label: t('sizeMedium') },
                          { value: 'large', label: t('sizeLarge') },
                        ]}
                      />
                    </Row>
                  </div>
                )}
                  </>
                )}
                {kind === 'lead' && s.backgroundImage && (
                  <div className="space-y-4">
                    <Row label={t('backgroundFit')}>
                      <SegmentedControl
                        aria-label={t('backgroundFit')}
                        disabled={!canEdit}
                        value={s.backgroundFit ?? 'cover'}
                        onChange={(backgroundFit) => patch({ backgroundFit })}
                        options={[
                          { value: 'cover', label: t('fitCover') },
                          { value: 'contain', label: t('fitContain') },
                          { value: 'tile', label: t('fitTile') },
                        ]}
                      />
                    </Row>
                    <div className="grid grid-cols-2 gap-3">
                      <Row label={t('backgroundPosition')}>
                        <SegmentedControl
                          aria-label={t('backgroundPosition')}
                          disabled={!canEdit}
                          value={s.backgroundPosition ?? 'center'}
                          onChange={(backgroundPosition) => patch({ backgroundPosition })}
                          options={[
                            { value: 'top', label: t('posTop') },
                            { value: 'center', label: t('posCenter') },
                            { value: 'bottom', label: t('posBottom') },
                          ]}
                        />
                      </Row>
                      <Row label={t('backgroundOverlay')}>
                        <SegmentedControl
                          aria-label={t('backgroundOverlay')}
                          disabled={!canEdit}
                          value={s.backgroundOverlay ?? 'soft'}
                          onChange={(backgroundOverlay) => patch({ backgroundOverlay })}
                          options={[
                            { value: 'none', label: t('overlayNone') },
                            { value: 'soft', label: t('overlaySoft') },
                            { value: 'strong', label: t('overlayStrong') },
                          ]}
                        />
                      </Row>
                    </div>
                  </div>
                )}
                <Row label={t('theme')} hint={t('themeHint')}>
                  <select className={selectCls} disabled={!canEdit} value={s.theme ?? 'auto'} onChange={(e) => patch({ theme: e.target.value })}>
                    <option value="auto">{t('themeAuto')}</option>
                    <option value="light">{t('themeLight')}</option>
                    <option value="dark">{t('themeDark')}</option>
                  </select>
                </Row>
                <Link href="/settings?tab=branding" className="text-primary block text-xs underline">{t('brandingLink')}</Link>
                <Row label={t('defaultCountry')} hint={t('defaultCountryHint')}>
                  <select className={selectCls} disabled={!canEdit} value={(s.defaultCountry ?? 'auto') === 'auto' ? 'auto' : (s.defaultCountry as string).toUpperCase()} onChange={(e) => patch({ defaultCountry: e.target.value })}>
                    <option value="auto">{t('countryAuto')}</option>
                    {COUNTRIES.filter((c, i, arr) => arr.findIndex((x) => x.iso === c.iso) === i).map((c) => (
                      <option key={c.iso} value={c.iso}>
                        {c.name} (+{c.cc})
                      </option>
                    ))}
                  </select>
                </Row>
    </>
  );
}
