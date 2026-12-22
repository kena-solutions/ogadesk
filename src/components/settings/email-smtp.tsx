'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Eye, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/settings/confirm-dialog';
import { useEmailApi } from '@/components/settings/email-api';
import type { SmtpState } from '@/lib/channels/email/smtp';

/** The SMTP login for the workspace's own apps. The password shows right after creating, and again after confirming it is you. */
export function EmailSmtp({ state, onChange }: { state: SmtpState; onChange: (state: SmtpState) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();
  const [password, setPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unlock, setUnlock] = useState(false);
  const [missing, setMissing] = useState(false);

  async function create() {
    setBusy(true);
    const made = await api<{ username: string; password: string }>('/api/account/email-domain/smtp', 'POST');
    setBusy(false);
    if (!made) return;
    setPassword(made.password);
    onChange({ ...state, credential: { username: made.username, enabled: true, off_reason: null, has_password: true } });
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
      return <p className="text-muted-foreground text-sm">{t('smtp.notYet')}</p>;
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
        {password ? (
          row(t('smtp.password'), password)
        ) : (
          <div className="flex items-center justify-between gap-3 px-3 py-1.5">
            <dt className="text-muted-foreground text-xs">{t('smtp.password')}</dt>
            <dd className="flex items-center gap-2">
              <code className="text-muted-foreground text-xs">••••••••••••</code>
              {login.has_password ? (
                <Button variant="outline" size="sm" onClick={() => setUnlock(true)}>
                  <Eye className="size-3.5" />
                  {t('smtp.show')}
                </Button>
              ) : null}
            </dd>
          </div>
        )}
      </dl>
      {!password && !login.has_password ? <p className="text-muted-foreground text-xs">{t('smtp.noCopy')}</p> : null}
      {missing ? <p className="text-muted-foreground text-xs">{t('smtp.noCopy')}</p> : null}
      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove()}>
        {t('remove')}
      </Button>
      <ConfirmDialog<{ password?: string | null }>
        open={unlock}
        title={t('smtp.unlockTitle')}
        description={t('smtp.unlockDesc')}
        endpoint="/api/account/email-domain/smtp/reveal"
        onClose={() => setUnlock(false)}
        onUnlocked={(payload) => {
          setUnlock(false);
          if (payload.password) setPassword(payload.password);
          else setMissing(true);
        }}
      />
    </div>
  );
}
