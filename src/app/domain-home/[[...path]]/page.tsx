import { notFound } from 'next/navigation';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { formAtPath } from '@/lib/domains/addresses';
import { requestDomain } from '@/lib/domains/request';

import PublicFormPage from '../../f/[publicId]/page';

// A path on a customer's domain (middleware rewrites them here): the form put there from its "Custom domain" tab.
export const dynamic = 'force-dynamic';

export default async function DomainPathPage({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path } = await params;
  const db = supabaseAdmin();
  const { served } = await requestDomain(db);
  if (!served) notFound();
  const publicId = await formAtPath(db, served.accountId, served.domainId, `/${(path ?? []).join('/')}`.toLowerCase());
  if (!publicId) notFound();
  return <PublicFormPage params={Promise.resolve({ publicId })} />;
}
