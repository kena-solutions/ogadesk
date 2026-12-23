'use client';

import { useRef } from 'react';
import { useTranslations } from 'next-intl';

import { EmailPreview } from '@/components/templates/email-preview';
import { VariablePicker } from '@/components/templates/variable-picker';
import { Textarea } from '@/components/ui/textarea';

/** The HTML editor: code on the left, the email as it will look on the right. */
export function HtmlEmailEditor({ html, onChange, disabled }: { html: string; onChange: (html: string) => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const box = useRef<HTMLTextAreaElement>(null);

  function insert(text: string) {
    const el = box.current;
    const at = el?.selectionStart ?? html.length;
    const end = el?.selectionEnd ?? at;
    onChange(html.slice(0, at) + text + html.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label htmlFor="email-html" className="text-sm font-medium">{t('htmlLabel')}</label>
          <VariablePicker onPick={insert} disabled={disabled} />
        </div>
        <Textarea id="email-html" ref={box} value={html} spellCheck={false} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="min-h-[460px] font-mono text-xs" />
        <p className="text-muted-foreground text-xs">{t('htmlNote')}</p>
      </div>
      <EmailPreview html={html} />
    </div>
  );
}
