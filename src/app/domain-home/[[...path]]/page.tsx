import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { formAtPath } from '@/lib/domains/addresses';
import { requestDomain } from '@/lib/domains/request';

import PublicFormPage, { generateMetadata as formMetadata } from '../../f/[publicId]/page';

// A path on a customer's domain (middleware rewrites them here): the form put there from its "Custom domain" tab.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path?: string[] }> };

/** The public id of the form at this path of the domain asked for, or null. */
async function formHere(params: Props['params']): Promise<string | null> {
  const { path } = await params;
  const db = supabaseAdmin();
  const { served } = await requestDomain(db);
  return served ? formAtPath(db, served.accountId, served.domainId, `/${(path ?? []).join('/')}`.toLowerCase()) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const publicId = await formHere(params);
  return publicId ? formMetadata({ params: Promise.resolve({ publicId }) }) : {};
}

export default async function DomainPathPage({ params }: Props) {
  const publicId = await formHere(params);
  if (!publicId) notFound();
  return <PublicFormPage params={Promise.resolve({ publicId })} />;
}
