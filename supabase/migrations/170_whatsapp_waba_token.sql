-- Token from the Embedded Signup code exchange, encrypted. Meta only lets that grant's token
-- manage templates (and other account-level settings) on the customer's WhatsApp account;
-- the platform system-user token is refused there. Null for connections made before this.
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS waba_access_token text;
