'use client'

import { use } from 'react'

import { AdDetail } from '@/components/ads/ad-detail'

export default function AdsAdPage({ params }: { params: Promise<{ id: string; adId: string }> }) {
  const { id, adId } = use(params)
  return <AdDetail campaignId={id} adId={adId} />
}
