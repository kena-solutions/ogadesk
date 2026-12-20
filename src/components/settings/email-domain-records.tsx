'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';

import { DnsSetup } from '@/components/settings/email-dns-setup';
import { useEmailApi } from '@/components/settings/email-api';
import type { EmailDomain } from '@/lib/channels/email/domains';

/** The DNS step for a domain that is not connected yet. */
export function EmailDomainRecords({ domain, canEdit, onChange }: { domain: EmailDomain; canEdit: boolean; onChange: (domain: EmailDomain) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();

  const check = useCallback(
    async (auto: boolean) => {
      // Automatic checks stay quiet when they fail; a person who pressed the button is told.
      const d = auto
        ? await fetch('/api/account/email-domain/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: domain.id, auto: true }) })
            .then((r) => (r.ok ? (r.json() as Promise<{ domain: EmailDomain }>) : null))
            .catch(() => null)
        : await api<{ domain: EmailDomain }>('/api/account/email-domain/verify', 'POST', { id: domain.id });
      if (!d) return null;
      onChange(d.domain);
      return d.domain.sending_allowed;
    },
    [api, domain.id, onChange],
  );

  return <DnsSetup host={domain.domain} domainId={domain.id} records={domain.dns_records} canEdit={canEdit} waiting={!domain.suspended} error={domain.last_verification_error} connectedText={t('verified')} check={check} />;
}
