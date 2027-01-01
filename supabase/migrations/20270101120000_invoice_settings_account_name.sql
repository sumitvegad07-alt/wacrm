-- ============================================================
-- Our Invoice Settings: the name the bank account is held in.
--
-- Printed as "A/c Name" on proposals and invoices. Blank prints nothing.
--
-- The five questions (WORKING-AGREEMENT section 3):
--   1. Second FK between two tables? No.
--   2. A column in an existing .select()? New column, nothing renamed.
--   3. Trigger, policy or constraint on a table with writes? None.
--   4. Can an existing row fail? No, it defaults to blank.
--   5. A tenant who has not configured it? OZZO's own row only, no tenant.
--
-- Undo: ALTER TABLE public.platform_invoice_settings DROP COLUMN bank_account_name;
-- Safe to run twice.
-- ============================================================

ALTER TABLE public.platform_invoice_settings
  ADD COLUMN IF NOT EXISTS bank_account_name text NOT NULL DEFAULT '';

NOTIFY pgrst, 'reload schema';
