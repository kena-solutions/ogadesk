'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Monitor, Smartphone } from 'lucide-react';

import { SegmentedControl } from '@/components/ui/segmented-control';
import { sanitizeEmailHtml, DEVICE_CSS } from '@/lib/templates/html';
import { fillVariables, SAMPLE_CONTACT } from '@/lib/templates/variables';
import { cn } from '@/lib/utils';

/** The email as a reader sees it, in a sandboxed frame (no scripts run), on desktop or phone width. */
export function EmailPreview({ html, className }: { html: string; className?: string }) {
  const t = useTranslations('EmailEditor');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const doc = useMemo(() => {
    const body = fillVariables(sanitizeEmailHtml(html).html, SAMPLE_CONTACT);
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank"><style>body{margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222;background:#fff}img{max-width:100%;height:auto}table{max-width:100%}${DEVICE_CSS}</style></head><body>${body}</body></html>`;
  }, [html]);
  return (
    <div className={cn('flex min-h-0 flex-col gap-2', className)}>
      <SegmentedControl
        value={device}
        onChange={setDevice}
        options={[
          { value: 'desktop', label: t('desktop'), icon: <Monitor className="size-4" /> },
          { value: 'mobile', label: t('mobile'), icon: <Smartphone className="size-4" /> },
        ]}
      />
      <div className="bg-muted flex flex-1 justify-center overflow-auto rounded-lg p-3">
        <iframe title={t('preview')} sandbox="" srcDoc={doc} className={cn('bg-white h-[460px] rounded border', device === 'mobile' ? 'w-[375px]' : 'w-full')} />
      </div>
    </div>
  );
}
