'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';

type Method = { method: 'password' } | { method: 'code'; email?: string };

/**
 * "Confirm it's you" before a secret is shown again. One dialog for every secret (an API key, the SMTP password):
 * people with a password type it; people who signed in with Google get a 6-digit code by email instead.
 * `endpoint` is where the answer is posted ({ password } or { code }); `onUnlocked` gets that endpoint's JSON.
 */
export function ConfirmDialog<T>({
  open,
  title,
  description,
  endpoint,
  onClose,
  onUnlocked,
}: {
  open: boolean;
  title: string;
  description: string;
  endpoint: string;
  onClose: () => void;
  onUnlocked: (payload: T) => void;
}) {
  const t = useTranslations('Settings.confirm');
  const [how, setHow] = useState<Method | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendCode = useCallback(async () => {
    setSending(true);
    setError(null);
    const res = await fetch('/api/account/confirm', { method: 'POST' }).catch(() => null);
    setSending(false);
    if (res?.ok) setSent(true);
    else setError(res?.status === 429 ? t('wait') : t('sendFailed'));
  }, [t]);

  // Ask how this person confirms, and email the code at once for people who need one.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setHow(null);
    setSent(false);
    fetch('/api/account/confirm', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Method>) : null))
      .then((m) => {
        if (!alive) return;
        setHow(m ?? { method: 'password' });
        if (m?.method === 'code') void sendCode();
      })
      .catch(() => alive && setHow({ method: 'password' }));
    return () => {
      alive = false;
    };
  }, [open, sendCode]);

  function close() {
    setValue('');
    setError(null);
    onClose();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!value || !how) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(how.method === 'code' ? { code: value.trim() } : { password: value }) });
      const payload = (await res.json().catch(() => ({}))) as T & { error?: string };
      if (!res.ok) {
        setError(res.status === 401 ? (how.method === 'code' ? t('wrongCode') : t('wrongPassword')) : res.status === 429 ? t('wait') : t('failed'));
        return;
      }
      setValue('');
      onUnlocked(payload);
    } catch {
      setError(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  const code = how?.method === 'code';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="border-border bg-popover sm:max-w-sm">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {!how ? (
            <Loader2 className="text-muted-foreground mx-auto size-5 animate-spin" />
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="confirm-secret" className="text-muted-foreground">
                {code ? t('codeLabel') : t('passwordLabel')}
              </Label>
              {code ? (
                <>
                  <Input id="confirm-secret" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />
                  <p className="text-muted-foreground text-xs">
                    {sent ? t('codeSent', { email: (how as { email?: string }).email ?? '' }) : t('codeSending')}{' '}
                    <button type="button" className="underline disabled:opacity-50" disabled={sending} onClick={() => void sendCode()}>
                      {t('sendAgain')}
                    </button>
                  </p>
                </>
              ) : (
                <PasswordInput id="confirm-secret" autoFocus autoComplete="current-password" value={value} onChange={(e) => setValue(e.target.value)} />
              )}
              {error ? (
                <p role="alert" className="text-xs text-red-500">
                  {error}
                </p>
              ) : null}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy || !how || !value}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('cta')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
