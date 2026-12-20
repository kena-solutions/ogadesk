'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FlaskConical, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import type { AudienceConfig } from '@/lib/broadcast-audience';
import { loadResolveData, resolveVariables, type VariableMapping } from '@/lib/broadcasts/params';
import { createClient } from '@/lib/supabase/client';
import type { Contact, MessageTemplate } from '@/types';

interface Props {
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  headerMediaUrl: string;
  whatsappConfigId: string | null;
}

/** Sends the message to one number, filled with a sample contact, before committing to an audience. */
export function TestSend({ template, audience, variables, headerMediaUrl, whatsappConfigId }: Props) {
  const t = useTranslations('Broadcasts.schedule');
  const { profile, accountId } = useAuth();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [sending, setSending] = useState(false);

  async function sampleContact(): Promise<Contact> {
    const row = audience.csvContacts?.[0];
    if (audience.type === 'csv' && row) return { phone: row.phone, name: row.name } as Contact;
    const db = createClient();
    let q = db.from('contacts').select('*').eq('account_id', accountId!);
    if (audience.contactIds?.[0]) q = q.eq('id', audience.contactIds[0]);
    const { data } = await q.limit(1).maybeSingle();
    return (data ?? { phone }) as Contact;
  }

  async function send() {
    setSending(true);
    try {
      const contact = await sampleContact();
      const resolveData = await loadResolveData(createClient(), {
        accountId: accountId!,
        contactIds: contact.id ? [contact.id] : [],
        language: template.language ?? 'en_US',
        variables,
      });
      const media = headerMediaUrl.trim();
      const res = await fetch('/api/whatsapp/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipients: [{ phone: phone.trim(), params: resolveVariables(variables, contact, resolveData), ...(media ? { messageParams: { headerMediaUrl: media } } : {}) }],
          template_name: template.name,
          template_language: template.language ?? 'en_US',
          whatsapp_config_id: whatsappConfigId ?? undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const result = data.results?.[0];
      if (!res.ok || result?.status !== 'sent') throw new Error(result?.error || data.error || `HTTP ${res.status}`);
      toast.success(t('testSent'));
      setOpen(false);
    } catch (err) {
      toast.error(t('testFailed', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setPhone((p) => p || profile?.phone || '');
          setOpen(true);
        }}
        className="text-muted-foreground"
      >
        <FlaskConical className="h-4 w-4" />
        {t('test')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="border-border bg-popover sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('testTitle')}</DialogTitle>
            <DialogDescription>{t('testDesc')}</DialogDescription>
          </DialogHeader>
          <label className="space-y-1.5 text-sm font-medium">
            {t('testPhone')}
            <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+2348012345678" />
          </label>
          <DialogFooter>
            <Button onClick={send} disabled={sending || phone.trim().length < 8}>
              {sending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('testSend')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
