'use client';

import { use } from 'react';

import { EmailCampaignResults } from '@/components/campaigns/email-campaign-results';

export default function EmailCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <EmailCampaignResults id={id} />;
}
