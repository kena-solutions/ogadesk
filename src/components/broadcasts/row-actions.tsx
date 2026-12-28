'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { MoreHorizontal, Pencil, Send, SkipForward, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { scheduleRequest, useScheduleError } from '@/components/broadcasts/schedule-api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

interface Props {
  kind: 'later' | 'repeat';
  id: string;
  name: string;
  /** Run after a change, to reload. */
  onDone: () => void;
  canSkip?: boolean;
  /** Which wizard "Edit" opens. */
  channel?: 'whatsapp' | 'email' | 'sms';
}

/** Edit, send now, skip, delete: for one scheduled broadcast or one repeating one. */
export function ScheduleActions({ kind, id, name, onDone, canSkip, channel = 'whatsapp' }: Props) {
  const t = useTranslations('Broadcasts.schedule');
  const router = useRouter();
  const showError = useScheduleError();
  const [confirm, setConfirm] = useState<'send_now' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/broadcasts/${kind === 'repeat' ? 'repeats' : 'scheduled'}/${id}`;

  async function run(method: 'PATCH' | 'DELETE', action: string | undefined, done: string) {
    setBusy(true);
    try {
      await scheduleRequest(url, method, action ? { action } : undefined);
      toast.success(t(done));
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
      setConfirm(null);
      onDone();
    }
  }

  return (
    // Rows are clickable: nothing in here should open them.
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t('actions')} />}>
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => router.push(channel === 'whatsapp' ? `/broadcasts/new?edit=${id}&kind=${kind}` : `/broadcasts/${channel}/new?edit=${id}`)}>
            <Pencil className="size-4" />
            {t('edit')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setConfirm('send_now')}>
            <Send className="size-4" />
            {t('sendNow')}
          </DropdownMenuItem>
          {canSkip && (
            <DropdownMenuItem onClick={() => run('PATCH', 'skip', 'toastSkipped')}>
              <SkipForward className="size-4" />
              {t('skipNext')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setConfirm('delete')} className="text-red-400">
            <Trash2 className="size-4" />
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent className="border-border bg-popover sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t(confirm === 'delete' ? 'deleteTitle' : 'sendNowTitle', { name })}</DialogTitle>
            <DialogDescription>{t(confirm === 'delete' ? (kind === 'repeat' ? 'deleteRepeatDesc' : 'deleteDesc') : 'sendNowDesc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy}>{t('cancel')}</Button>
            <Button
              variant={confirm === 'delete' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={() => (confirm === 'delete' ? run('DELETE', undefined, 'toastDeleted') : run('PATCH', 'send_now', 'toastSendingNow'))}
            >
              {t(confirm === 'delete' ? 'delete' : 'sendNow')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
