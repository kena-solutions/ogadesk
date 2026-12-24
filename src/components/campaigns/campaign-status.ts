import type { CampaignSummary } from '@/lib/campaigns/queries';

export const CAMPAIGN_STATUS_CLASS: Record<CampaignSummary['status'], string> = {
  draft: 'bg-muted text-muted-foreground border-border',
  scheduled: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
  sending: 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20',
  sent: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
  failed: 'bg-red-500/10 text-red-500 border-red-500/20',
  cancelled: 'bg-muted text-muted-foreground border-border',
};

export const CAMPAIGN_STATUS_KEY: Record<CampaignSummary['status'], 'statusDraft' | 'statusScheduled' | 'statusSending' | 'statusSent' | 'statusFailed' | 'statusCancelled'> = {
  draft: 'statusDraft', scheduled: 'statusScheduled', sending: 'statusSending', sent: 'statusSent', failed: 'statusFailed', cancelled: 'statusCancelled',
};
