'use client';

// The ready SMS or email templates a welcome message can use, each with its text and variables, in one request. So
// picking one shows it at once.

import { useEffect, useState } from 'react';

import type { Resource } from '@/components/automations/use-automation-resources';
import { contactTagsIn, type ContactTag } from '@/lib/templates/contact-values';
import type { TemplateParam } from '@/lib/templates/params';

export interface ReadyTemplate {
  id: string;
  name: string;
  category: string | null;
  subject?: string;
  body: string;
  params: TemplateParam[];
  contactTags: ContactTag[];
}

type Row = Omit<ReadyTemplate, 'params' | 'contactTags'> & { status: string; params?: TemplateParam[] | null; contactTags?: ContactTag[] };

const URLS = { sms: '/api/templates/sms', email: '/api/templates/email?view=welcome' } as const;

/** Loads when first `enabled` (and quietly again each time after), keeping what it has meanwhile. */
export function useReadyTemplates(channel: 'sms' | 'email', enabled: boolean): Resource<ReadyTemplate> {
  const [answer, setAnswer] = useState<{ version: number; items: ReadyTemplate[]; failed: boolean; loaded: boolean } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void fetch(URLS[channel], { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ templates?: Row[] }>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (cancelled) return;
        const items = (d.templates ?? [])
          .filter((x) => x.status === 'ready')
          .map((x) => ({ ...x, body: x.body ?? '', params: Array.isArray(x.params) ? x.params : [], contactTags: x.contactTags ?? contactTagsIn(x.body ?? '') }));
        setAnswer({ version, items, failed: false, loaded: true });
      })
      // What was already loaded stays usable.
      .catch(() => !cancelled && setAnswer((a) => ({ version, items: a?.items ?? [], failed: true, loaded: a?.loaded ?? false })));
    return () => {
      cancelled = true;
    };
  }, [channel, enabled, version]);

  return {
    items: answer?.items ?? [],
    loaded: answer?.loaded ?? false,
    failed: answer?.failed ?? false,
    loading: enabled && answer?.version !== version,
    reload: () => setVersion((v) => v + 1),
  };
}
