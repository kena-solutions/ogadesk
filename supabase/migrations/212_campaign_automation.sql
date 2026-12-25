-- ============================================================
-- 212_campaign_automation.sql — emails and texts sent by an automation step
--
-- A "Send email" / "Send SMS" step in an automation sends through the campaign engine (templates, credits, skip
-- rules, tracking, cost) as a one-person campaign. campaigns.automation_id marks those, so the Broadcasts lists
-- can leave them out. Additive and idempotent; safe under the previous code (which ignores the column).
-- ============================================================
ALTER TABLE public.campaigns ADD COLUMN IF NOT EXISTS automation_id uuid REFERENCES public.automations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS campaigns_automation_idx ON public.campaigns (automation_id) WHERE automation_id IS NOT NULL;
