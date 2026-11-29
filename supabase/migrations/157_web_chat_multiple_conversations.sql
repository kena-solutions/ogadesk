-- Website live chat: a visitor can have several conversations (start a new chat,
-- keep a history of previous ones). WhatsApp stays one conversation per contact.

DROP INDEX IF EXISTS idx_conversations_account_contact_channel;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_account_contact_channel
  ON conversations (account_id, contact_id, channel)
  WHERE channel <> 'web_chat';

CREATE INDEX IF NOT EXISTS idx_conversations_web_chat_contact
  ON conversations (account_id, contact_id, created_at DESC)
  WHERE channel = 'web_chat';
