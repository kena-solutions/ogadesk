'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Eye, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * A full-screen workspace with a Back button: the editors open in it instead of squeezing into the page.
 * Back with unsaved changes asks first. `bar` adds your own controls to the top bar (before Preview).
 */
export function FullScreenEditor({
  name, onName, dirty, saving, editable, onBack, onPreview, previewDisabled, onSaveQuit, saveQuitDisabled, bar, children, className,
}: {
  name: string;
  onName: (v: string) => void;
  dirty: boolean;
  saving: boolean;
  editable: boolean;
  onBack: () => void;
  onPreview: () => void;
  previewDisabled?: boolean;
  onSaveQuit: () => void;
  saveQuitDisabled?: boolean;
  bar?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const t = useTranslations('EmailEditor');
  const [leaving, setLeaving] = useState(false);
  return (
    <div role="dialog" aria-modal="true" aria-label={t('fsLabel')} className="bg-background fixed inset-0 z-50 flex flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => (dirty ? setLeaving(true) : onBack())}>
          <ArrowLeft className="size-4" /> {t('fsBack')}
        </Button>
        <Input value={name} maxLength={80} placeholder={t('namePlaceholder')} aria-label={t('fsName')} disabled={!editable} onChange={(e) => onName(e.target.value)} className="h-9 max-w-xs min-w-40 flex-1 font-medium" />
        <span className={cn('text-sm font-medium', dirty ? 'text-amber-600' : 'text-muted-foreground')}>{dirty ? t('fsUnsaved') : t('fsSaved')}</span>
        <div className="ml-auto flex items-center gap-2">
          {bar}
          <Button type="button" variant="outline" disabled={previewDisabled} onClick={onPreview}>
            <Eye className="size-4" /> {t('fsPreview')}
          </Button>
          {editable ? (
            <Button type="button" disabled={saveQuitDisabled || saving} onClick={onSaveQuit}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null} {t('fsSaveQuit')}
            </Button>
          ) : null}
        </div>
      </header>
      <div className={cn('min-h-0 flex-1 overflow-auto p-4', className)}>{children}</div>

      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('fsLeaveTitle')}</DialogTitle>
            <DialogDescription>{t('fsLeaveBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLeaving(false)}>{t('fsStay')}</Button>
            <Button type="button" onClick={() => (setLeaving(false), onBack())}>{t('fsLeave')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
