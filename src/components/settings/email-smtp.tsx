'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useEmailApi } from '@/components/settings/email-api';
import type { SmtpState } from '@/lib/channels/email/smtp';

/** The SMTP login for the workspace's own apps. The password is shown once, right after creating. */
export function EmailSmtp({ state, onChange }: { state: SmtpState; onChange: (state: SmtpState) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();
  const [password, setPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    const made = await api<{ username: string; password: string }>('/api/account/email-domain/smtp', 'POST');
    setBusy(false);
    if (!made) return;
    setPassword(made.password);
    onChange({ ...state, credential: { username: made.username, enabled: true, off_reason: null } });
  }

  async function remove() {
    if (!window.confirm(t('smtp.confirmRemove'))) return;
    if (!(await api('/api/account/email-domain/smtp', 'DELETE'))) return;
    setPassword(null);
    onChange({ ...state, credential: null });
  }

  const row = (label: string, value: string) => (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1">
        <code className="min-w-0 text-xs break-all">{value}</code>
        <Button variant="ghost" size="icon-sm" aria-label={`${t('mailbox.copy')} ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success(t('mailbox.copied')))}>
          <Copy className="size-3.5" />
        </Button>
      </dd>
    </div>
  );

  const login = state.credential;
  if (!login) {
    if (state.reason === 'off') {
      return (
        <div className="space-y-1">
          <p className="text-muted-foreground text-sm">{t('smtp.notYet')}</p>
          {state.workspaceId ? <dl className="rounded-lg border">{row(t('smtp.workspaceId'), state.workspaceId)}</dl> : null}
        </div>
      );
    }
    return state.reason ? (
      <p className="text-muted-foreground text-sm">{state.reason === 'plan' ? t('smtp.paidOnly') : t('sender.needDomain')}</p>
    ) : (
      <Button onClick={() => void create()} disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {t('smtp.create')}
      </Button>
    );
  }

  return (
    <div className="space-y-2">
      {!login.enabled ? <p className="text-destructive text-sm">{login.off_reason === 'plan' ? t('smtp.offPlan') : t('smtp.offLimit')}</p> : null}
      <dl className="divide-y rounded-lg border">
        {row(t('smtp.host'), state.host)}
        {row(t('smtp.port'), String(state.port))}
        {row(t('smtp.username'), login.username)}
        {password ? row(t('smtp.password'), password) : null}
      </dl>
      {password ? <p className="text-muted-foreground text-xs">{t('smtp.once')}</p> : null}
      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove()}>
        {t('remove')}
      </Button>
    </div>
  );
}
