-- ════════════════════════════════════════════════════════════════════════════
-- Minting a document number is the SYSTEM's write, not the user's.
--
-- Founder, 2026-12-15, with a screenshot from the live MM Marketing tenant:
--
--   "Couldn't create order: new row violates row-level security policy for
--    table "account_sequences" — (42501)"
--
-- WHAT ACTUALLY HAPPENS. `orders` carries a BEFORE INSERT trigger
-- (`set_order_number`, migration 068) that calls `get_next_order_number`,
-- which does:
--
--     INSERT INTO account_sequences (account_id, order_seq) VALUES ($1, 1)
--     ON CONFLICT (account_id) DO UPDATE SET order_seq = ... RETURNING order_seq
--
-- The function is SECURITY INVOKER, so that statement is checked against
-- `account_sequences` RLS as the rep. Postgres applies the INSERT policy only
-- to the row it really inserts and the UPDATE policy on the conflict path — so
-- an account that ALREADY HAS a counter row takes the UPDATE path and works,
-- and an account raising its FIRST EVER document takes the INSERT path and is
-- refused. That is exactly the shape of the report: one existing customer,
-- every order, while every other tenant is fine. MM Marketing has never had a
-- row in `account_sequences`.
--
-- Migration 093 met this once already and fixed it for TWO of the functions
-- (deal, quotation) by making them SECURITY DEFINER. The other five were left
-- as they were, so order, dispatch, expense, payment and leave are all one
-- first-document-in-the-account away from the same 42501. This migration
-- closes the family, rather than the one the founder happened to hit.
--
-- WHY DEFINER IS THE RIGHT ANSWER AND NOT A WIDER POLICY. `account_sequences`
-- holds no tenant data — it is nine integers that hand out the next number.
-- Nobody reads it, no screen shows it, and nothing about it is worth a user's
-- permission check. The rep is not writing to it; the trigger is, on the
-- product's behalf, while the rep's own write to `orders` is checked as
-- normal by the `orders` policies. Loosening `account_sequences` RLS instead
-- would leave the same internal write being judged as if a human made it.
--
-- Five questions, per docs/engineering/WORKING-AGREEMENT.md:
--
--  1. Second FK between these tables? No. No column, table, FK or index is
--     added or dropped. Seven function BODIES are replaced and one missing
--     policy is (re-)created.
--  2. Does a touched column appear in a `.select()` string? `account_sequences`
--     is never selected by either repo — grepped. The *_number columns these
--     functions fill are read everywhere, and keep their exact format:
--     ORD-0001, DSP-0001, EXP-000001, PAY-2026-0001, LV-000001. The text each
--     function returns is unchanged, character for character.
--  3. New trigger / policy / constraint on a written table? No new trigger.
--     The existing BEFORE INSERT triggers keep their names and bodies. One
--     INSERT POLICY is restated (093 already declares it; restating it is what
--     makes this file safe to run on a database where 093 never landed).
--  4. Can an existing row fail the new rule? No. Nothing is validated and
--     nothing is rewritten. The backfill at the end only INSERTs counter rows
--     for accounts that have none, all zeros, so the next number minted for
--     such an account is 1 — which is what it would have been anyway.
--  5. A tenant who has not configured this feature? Every tenant gets its
--     counter row and nothing else changes. A tenant that already had one is
--     not touched: `ON CONFLICT DO NOTHING`.
--
-- Re-runnable. Every statement is CREATE OR REPLACE / IF NOT EXISTS / ON
-- CONFLICT DO NOTHING, so pasting it twice does nothing the second time.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. The policy 093 added, restated ───────────────────────────────────────
-- If 093 reached this database this is a no-op. If it did not — which is the
-- likeliest reason the error is live — this is what was missing.
DROP POLICY IF EXISTS "account_sequences_insert" ON public.account_sequences;
CREATE POLICY account_sequences_insert ON public.account_sequences
  FOR INSERT WITH CHECK (public.is_account_member(account_id));

-- ── 2. The five functions still minting as the user ─────────────────────────
-- Each keeps its exact return format. The ONLY changes are SECURITY DEFINER,
-- a pinned search_path (required: a DEFINER function without one is the
-- standard Postgres privilege-escalation hole), and COALESCE around the
-- counter so a NULL column — which every ALTER TABLE ... ADD COLUMN left on
-- rows created before it — increments to 1 instead of to NULL.

-- Orders: the one in the screenshot.
CREATE OR REPLACE FUNCTION public.get_next_order_number(p_account_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_seq BIGINT;
BEGIN
  INSERT INTO public.account_sequences (account_id, order_seq)
  VALUES (p_account_id, 1)
  ON CONFLICT (account_id) DO UPDATE
  SET order_seq = COALESCE(public.account_sequences.order_seq, 0) + 1
  RETURNING order_seq INTO v_seq;
  RETURN 'ORD-' || LPAD(v_seq::text, 4, '0');
END;
$$;

-- Dispatches: same trigger shape, same wall, one dispatch later.
CREATE OR REPLACE FUNCTION public.get_next_dispatch_number(p_account_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_seq BIGINT;
BEGIN
  INSERT INTO public.account_sequences (account_id, dispatch_seq)
  VALUES (p_account_id, 1)
  ON CONFLICT (account_id) DO UPDATE
  SET dispatch_seq = COALESCE(public.account_sequences.dispatch_seq, 0) + 1
  RETURNING dispatch_seq INTO v_seq;
  RETURN 'DSP-' || LPAD(v_seq::text, 4, '0');
END;
$$;

-- Expenses. EXP-000001, six digits (061_expense_enhancements).
CREATE OR REPLACE FUNCTION public.get_next_expense_number(p_account_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_seq BIGINT;
BEGIN
  INSERT INTO public.account_sequences (account_id, expense_seq)
  VALUES (p_account_id, 1)
  ON CONFLICT (account_id) DO UPDATE
  SET expense_seq = COALESCE(public.account_sequences.expense_seq, 0) + 1
  RETURNING expense_seq INTO v_seq;
  RETURN 'EXP-' || LPAD(v_seq::text, 6, '0');
END;
$$;

-- Payments. PAY-<year>-0001 (20260813170000_payment_collection_module): the
-- year is part of the printed number and must stay.
CREATE OR REPLACE FUNCTION public.get_next_payment_number(p_account_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_seq BIGINT; v_year TEXT;
BEGIN
  v_year := EXTRACT(YEAR FROM CURRENT_DATE)::TEXT;
  INSERT INTO public.account_sequences (account_id, payment_seq)
  VALUES (p_account_id, 1)
  ON CONFLICT (account_id) DO UPDATE
  SET payment_seq = COALESCE(public.account_sequences.payment_seq, 0) + 1
  RETURNING payment_seq INTO v_seq;
  RETURN 'PAY-' || v_year || '-' || LPAD(v_seq::text, 4, '0');
END;
$$;

-- Leave requests. LV-000001 — the LATER of the two definitions
-- (20260817180000_holiday_lists) wins, and that one carries no year.
CREATE OR REPLACE FUNCTION public.get_next_leave_number(p_account_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_seq BIGINT;
BEGIN
  INSERT INTO public.account_sequences (account_id, leave_seq)
  VALUES (p_account_id, 1)
  ON CONFLICT (account_id) DO UPDATE
  SET leave_seq = COALESCE(public.account_sequences.leave_seq, 0) + 1
  RETURNING leave_seq INTO v_seq;
  RETURN 'LV-' || LPAD(v_seq::text, 6, '0');
END;
$$;

-- ── 3. The two 093 already fixed, restated for the same reason ──────────────
-- Also repairs a real fault in 093's deal version: it UPDATEs first and
-- INSERTs only when the UPDATE matched nothing, which is a race (two reps
-- saving at once both see no row, both INSERT, one gets a duplicate-key
-- error). The single INSERT ... ON CONFLICT statement cannot race.
CREATE OR REPLACE FUNCTION public.get_next_deal_number(p_account_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_seq BIGINT;
BEGIN
  INSERT INTO public.account_sequences (account_id, deal_seq)
  VALUES (p_account_id, 1)
  ON CONFLICT (account_id) DO UPDATE
  SET deal_seq = COALESCE(public.account_sequences.deal_seq, 0) + 1
  RETURNING deal_seq INTO v_seq;
  RETURN 'DEAL-' || LPAD(v_seq::text, 6, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.get_next_quotation_number(p_account_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_seq BIGINT;
BEGIN
  INSERT INTO public.account_sequences (account_id, quotation_seq)
  VALUES (p_account_id, 1)
  ON CONFLICT (account_id) DO UPDATE
  SET quotation_seq = COALESCE(public.account_sequences.quotation_seq, 0) + 1
  RETURNING quotation_seq INTO v_seq;
  RETURN 'QT-' || LPAD(v_seq::text, 4, '0');
END;
$$;

-- ── 4. Ownership and grants ─────────────────────────────────────────────────
-- A SECURITY DEFINER function runs as its OWNER, so the owner must be the role
-- that is exempt from RLS. `postgres` is what `is_account_member` already uses
-- (migration 017).
ALTER FUNCTION public.get_next_order_number(UUID)     OWNER TO postgres;
ALTER FUNCTION public.get_next_dispatch_number(UUID)  OWNER TO postgres;
ALTER FUNCTION public.get_next_expense_number(UUID)   OWNER TO postgres;
ALTER FUNCTION public.get_next_payment_number(UUID)   OWNER TO postgres;
ALTER FUNCTION public.get_next_leave_number(UUID)     OWNER TO postgres;
ALTER FUNCTION public.get_next_deal_number(UUID)      OWNER TO postgres;
ALTER FUNCTION public.get_next_quotation_number(UUID) OWNER TO postgres;

GRANT EXECUTE ON FUNCTION public.get_next_order_number(UUID)     TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_next_dispatch_number(UUID)  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_next_expense_number(UUID)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_next_payment_number(UUID)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_next_leave_number(UUID)     TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_next_deal_number(UUID)      TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_next_quotation_number(UUID) TO authenticated, service_role;

-- ── 5. Give every account its counter row ───────────────────────────────────
-- Belt and braces: with the row present nothing ever takes the INSERT path
-- again, so even a function this file missed cannot reproduce the 42501.
INSERT INTO public.account_sequences (account_id)
SELECT a.id FROM public.accounts a
ON CONFLICT (account_id) DO NOTHING;
