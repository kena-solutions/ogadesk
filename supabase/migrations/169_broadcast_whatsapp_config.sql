-- Which WhatsApp number a broadcast sends from. Needed once a workspace has more than one number: the send, retry and
-- resume must all use the same one. NULL = the workspace's only number (every broadcast before this migration).
ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID REFERENCES whatsapp_config(id) ON DELETE SET NULL;
