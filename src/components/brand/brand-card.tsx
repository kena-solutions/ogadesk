'use client';

import { useTranslations } from 'next-intl';
import { ExternalLink, Wand2 } from 'lucide-react';

import { useBrand } from '@/components/brand/use-brand';
import { buttonVariants } from '@/components/ui/button';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { cn } from '@/lib/utils';

/** The workspace's logo and colours, a way to put them on an email or a form, and a link to edit them. */
export function BrandCard({ onApply, disabled, applyLabel }: { onApply: () => void; disabled?: boolean; applyLabel?: string }) {
  const t = useTranslations('EmailEditor');
  const brand = useBrand();
  const featureOn = useFeatureGate();
  if (!featureOn('settings.brandLibrary')) return null;
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm font-medium">{t('brandTitle')}</p>
      {brand ? (
        <div className="flex flex-wrap items-center gap-2">
          {brand.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brand.logoUrl} alt={brand.name} className="bg-muted/40 h-10 max-w-24 rounded border object-contain p-1" />
          ) : null}
          {brand.colors.slice(0, 6).map((c) => <span key={c} title={c} className="size-6 rounded-md border" style={{ backgroundColor: c }} />)}
        </div>
      ) : brand === null ? (
        <p className="text-muted-foreground text-xs">{t('brandNone')}</p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {brand && !disabled ? (
          <button type="button" onClick={onApply} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
            <Wand2 className="size-4" /> {applyLabel ?? t('brandApply')}
          </button>
        ) : null}
        <a href="/message-templates/brand" target="_blank" rel="noopener" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
          <ExternalLink className="size-4" /> {brand ? t('brandEdit') : t('brandSetUp')}
        </a>
      </div>
    </div>
  );
}
