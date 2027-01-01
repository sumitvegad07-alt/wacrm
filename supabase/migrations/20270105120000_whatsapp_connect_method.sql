-- Remember how each WhatsApp number was connected.
--
-- The five questions (docs/engineering/WORKING-AGREEMENT.md):
--   1. Second foreign key?          No foreign key.
--   2. Column in a select string?   New names, used only by the matching code.
--   3. Trigger, policy, constraint? One CHECK on the new column. Existing
--                                   policies cover both columns.
--   4. Can an existing row fail?    No. Every row gets 'manual', which is true.
--   5. Client who has not set it?   Nothing changes for them.
--
-- Safe to run more than once.

ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS connect_method text NOT NULL DEFAULT 'manual'
    CHECK (connect_method IN ('manual', 'meta_signup')),
  ADD COLUMN IF NOT EXISTS registration_pin text;

COMMENT ON COLUMN public.whatsapp_config.connect_method IS
  'manual = details typed in by the client. meta_signup = Connect WhatsApp button, using the OZZO Meta app.';
COMMENT ON COLUMN public.whatsapp_config.registration_pin IS
  'Encrypted 6-digit WhatsApp PIN used when OZZO registered the number. Needed to register it again.';

NOTIFY pgrst, 'reload schema';
