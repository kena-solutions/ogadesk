-- Scheduled ("time_based") automations. Additive: the code serving before this deploy ignores both.

-- When the schedule next fires; filled in by the schedule runner.
ALTER TABLE public.automations ADD COLUMN IF NOT EXISTS next_run_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_automations_schedule_due
  ON public.automations (next_run_at) WHERE is_active AND trigger_type = 'time_based';

-- Any change to what or when (from the app, the API or MCP) makes the runner work it out again.
CREATE OR REPLACE FUNCTION public.reset_automation_next_run()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.trigger_type IS DISTINCT FROM OLD.trigger_type
     OR NEW.trigger_config IS DISTINCT FROM OLD.trigger_config
     OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    NEW.next_run_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reset_next_run ON public.automations;
CREATE TRIGGER reset_next_run BEFORE UPDATE ON public.automations
  FOR EACH ROW EXECUTE FUNCTION public.reset_automation_next_run();

-- 'queued' = one contact of a scheduled run that has not started. Kept apart from 'pending' (wait steps)
-- so a large run cannot hold up runs that are part-way through.
ALTER TABLE public.automation_pending_executions
  DROP CONSTRAINT IF EXISTS automation_pending_executions_status_check;
ALTER TABLE public.automation_pending_executions
  ADD CONSTRAINT automation_pending_executions_status_check
  CHECK (status IN ('pending', 'running', 'done', 'failed', 'awaiting_reply', 'expired', 'superseded', 'queued'));

CREATE INDEX IF NOT EXISTS idx_automation_pending_queued
  ON public.automation_pending_executions (run_at) WHERE status = 'queued';
