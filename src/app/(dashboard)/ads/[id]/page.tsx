'use client'

import { use } from 'react'

import { CampaignDetail } from '@/components/ads/campaign-detail'

export default function AdsCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <CampaignDetail id={id} />
}
