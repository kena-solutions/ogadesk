'use client';

// Confirm removing a WhatsApp number. History (conversations, messages) is
// kept; only the connection goes. The admin types the number's last digits (or
// its name) so a stray click can't remove the line the business runs on.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export interface DisconnectTarget {
  id: string;
  name: string;
  phone: string | null;
}

/** The last 4 digits of a phone number, or null when there are fewer. */
function lastDigits(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

export function DisconnectWhatsAppDialog({
  target,
  onClose,
  onRemoved,
}: {
  target: DisconnectTarget | null;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const t = useTranslations('Settings.whatsapp.removeDialog');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  const code = target ? lastDigits(target.phone) ?? target.name : '';
  const matches =
    !!target && typed.trim().toLowerCase() === code.trim().toLowerCase();

  const close = () => {
    if (busy) return;
    setTyped('');
    onClose();
  };

  const remove = async () => {
    if (!target || !matches) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/whatsapp/connections/${target.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error || t('failed'));
        return;
      }
      toast.success(t('removed'));
      setTyped('');
      onRemoved();
    } catch {
      toast.error(t('failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title', { name: target?.name ?? '' })}</DialogTitle>
          <DialogDescription>
            {target?.phone ? `${target.phone} · ` : ''}
            {t('description')}
          </DialogDescription>
        </DialogHeader>

        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
          <li>{t('keeps')}</li>
          <li>{t('stops')}</li>
          <li>{t('templates')}</li>
        </ul>

        <div className="space-y-2">
          <label htmlFor="remove-wa-confirm" className="text-sm font-medium">
            {t('typeToConfirm', { code })}
          </label>
          <Input
            id="remove-wa-confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={code}
            autoComplete="off"
            disabled={busy}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={remove}
            disabled={!matches || busy}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Trash2 className="size-4" />
            )}
            {t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
