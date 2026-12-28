-- Let each client connect WhatsApp through their own Meta app.
--
-- Meta signs every incoming message with the App Secret of the client's Meta
-- app. OZZO knew only one secret for the whole platform, so messages from any
-- other app were refused. This column holds each client's own secret, encrypted
-- by the app (AES-256-GCM) exactly like access_token beside it.
--
-- The five questions (docs/engineering/WORKING-AGREEMENT.md):
--   1. Second foreign key?          No foreign key.
--   2. Column in a select string?   New name, used only by the matching code.
--   3. Trigger, policy, constraint? None. The existing policies cover it: only
--                                   an account's owner or admin can write it.
--   4. Can an existing row fail?    No. Nullable, no default, no check.
--   5. Client who has not set it?   Nothing changes for them.
--
-- Safe to run more than once.

ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS app_secret text;

COMMENT ON COLUMN public.whatsapp_config.app_secret IS
  'Encrypted App Secret of the client''s own Meta app. Checks that incoming webhooks are genuine, for this account only. NULL = this client uses the platform app (META_APP_SECRET).';

NOTIFY pgrst, 'reload schema';
