import { notFound } from 'next/navigation';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { requestDomain } from '@/lib/domains/request';

import PublicFormPage from '../f/[publicId]/page';

// The front page of a customer's domain: the form picked for it in Settings > Branding (middleware rewrites "/" here).
export const dynamic = 'force-dynamic';

export default async function DomainHomePage() {
  const db = supabaseAdmin();
  const { served } = await requestDomain(db);
  if (!served?.homeFormId) notFound();
  const { data } = await db.from('forms').select('public_id').eq('id', served.homeFormId).eq('account_id', served.accountId).maybeSingle();
  if (!data) notFound();
  return <PublicFormPage params={Promise.resolve({ publicId: (data as { public_id: string }).public_id })} />;
}
