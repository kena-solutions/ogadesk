'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, FileSpreadsheet, Loader2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { buildVcf } from '@/lib/contacts/export-vcf';

type Format = 'csv' | 'vcf';

interface ContactRow {
  id: string;
  phone: string;
  name?: string | null;
  email?: string | null;
  company?: string | null;
}

interface Props<T extends ContactRow> {
  contacts: T[];
  /** The CSV text for these contacts (tags + custom fields), built by the page. */
  buildCsv: (contacts: T[]) => Promise<string>;
  loadTagNames: (contacts: T[]) => Promise<Record<string, string[]>>;
  onClose: () => void;
}

/** Pick CSV or VCF and download the selected contacts. */
export function BulkDownloadDialog<T extends ContactRow>({ contacts, buildCsv, loadTagNames, onClose }: Props<T>) {
  const t = useTranslations('Contacts.page.bulk.download');
  const [format, setFormat] = useState<Format>('csv');
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const text = format === 'csv' ? await buildCsv(contacts) : buildVcf(contacts, await loadTagNames(contacts));
      const blob = new Blob([text], { type: format === 'csv' ? 'text/csv;charset=utf-8;' : 'text/vcard;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `contacts-${new Date().toISOString().slice(0, 10)}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(t('done', { count: contacts.length }));
      onClose();
    } catch {
      toast.error(t('failed'));
      setBusy(false);
    }
  }

  const options: { id: Format; icon: typeof FileSpreadsheet; title: string; hint: string }[] = [
    { id: 'csv', icon: FileSpreadsheet, title: t('csv'), hint: t('csvHint') },
    { id: 'vcf', icon: Smartphone, title: t('vcf'), hint: t('vcfHint') },
  ];

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title', { count: contacts.length })}</DialogTitle>
          <DialogDescription>{t('subtitle')}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={t('subtitle')}>
          {options.map((o) => {
            const on = format === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setFormat(o.id)}
                className={`relative flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition-colors ${on ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50'}`}
              >
                {on ? <Check className="text-primary absolute top-3 right-3 size-4" /> : null}
                <o.icon className={`size-5 ${on ? 'text-primary' : 'text-muted-foreground'}`} />
                <span className="text-sm font-medium">{o.title}</span>
                <span className="text-muted-foreground text-xs leading-snug">{o.hint}</span>
              </button>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void download()} disabled={busy || contacts.length === 0}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('button')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
