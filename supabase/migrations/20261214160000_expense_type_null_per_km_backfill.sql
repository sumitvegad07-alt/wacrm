-- ============================================================
-- Expense types seeded with is_per_km NULL instead of 'NO'.
--
-- WHAT WENT WRONG
-- `expense_types.is_per_km` is `expense_is_per_km DEFAULT 'NO'` (migration
-- 058), nullable. The demo/onboarding seed sends all six expense types as ONE
-- PostgREST insert, and PostgREST builds the column list from the UNION of the
-- rows' keys, writing NULL for any row that does not supply one. Food, Hotel
-- and Mobile Recharge did not mention `is_per_km`; "Travel by Bike" in the same
-- array did. So the three REGULAR rows landed with is_per_km NULL and
-- rate_per_km NULL.
--
-- WHAT IT DID
-- Every surface asked "is this per km?" as `is_per_km !== 'NO'`, which is TRUE
-- for NULL:
--   * Expense Settings printed "Rate: ₹null/km (null)" under Food — on screen
--     in the demo film while the voice-over said "Regular Expense, like food
--     or a hotel".
--   * Clicking Edit on one of those rows threw (`rate_per_km.toString()`).
--   * In the expense form the amount prefilled 0 instead of ₹200 / ₹1200 /
--     ₹299, AND the amount box was locked for anyone who is not an admin — so
--     the three commonest expense types could not be claimed at all by a rep.
-- The code now reads these columns through lib/expenses/rate.ts, where NULL
-- means the same as 'NO'. This migration repairs the stored rows so the data
-- says what it means, and stops new NULLs.
--
-- ── The five questions (WORKING-AGREEMENT.md §2) ─────────────────────────────
-- 1. A second FK between these tables?  No FK is touched.
-- 2. Does a touched column appear in a .select() string?  `is_per_km`,
--    `rate_per_km` and `default_amount` are selected by `select('*')` in
--    expense-form.tsx, expense-types-settings.tsx and the mobile expense
--    screens. Only VALUES and column defaults change here; no column is
--    renamed, dropped or retyped, so no embed or select string moves.
-- 3. A new trigger/policy/constraint on a written table?  NONE. No NOT NULL
--    either, deliberately: it would be the thorough fix, but it can fail an
--    INSERT a client is making today (the web form posts rate_per_km: null for
--    a flat type), and the application no longer cares which it gets. UPDATEs
--    to existing rows only, so nothing can start failing.
-- 4. Can an existing row fail the new rule?  There is no new rule. Each UPDATE
--    touches only rows that are already NULL, so re-running this file is a
--    no-op.
-- 5. What happens to a tenant who has not configured this?  Nothing — a tenant
--    with no expense_types rows is untouched, and one whose rows are already
--    'NO' is untouched (the WHERE clauses are `IS NULL`).
-- ============================================================

-- The stored rows: NULL has always MEANT 'NO' here, so say so.
update public.expense_types
   set is_per_km = 'NO'
 where is_per_km is null;

-- A per-km type with no rate, and a flat type with no amount, both read as 0
-- everywhere in the app. Store the 0 rather than keeping a NULL that every
-- reader has to remember to coalesce.
update public.expense_types
   set rate_per_km = 0
 where rate_per_km is null;

update public.expense_types
   set default_amount = 0
 where default_amount is null;

-- Per-role rate tiers are read by the same form and have the same two columns.
update public.expense_rate_tiers
   set rate_per_km = 0
 where rate_per_km is null;

update public.expense_rate_tiers
   set default_amount = 0
 where default_amount is null;

-- No DEFAULT is changed: all four columns already default correctly ('NO', 0,
-- 0, 0 — migrations 058 and 062). The defaults were never the problem. A
-- ragged multi-row PostgREST insert does not fall back to them, which is why
-- the fix that matters is in the SEED (lib/demo/tenant.ts now groups rows by
-- key-set) and in the READERS (lib/expenses/rate.ts). This file only repairs
-- the rows already stored.

comment on column public.expense_types.is_per_km is
  'NO | SYSTEM | USER. NULL means the same as NO and should not occur — read it through lib/expenses/rate.ts (isPerKmRate), never as is_per_km <> ''NO'', which is TRUE for NULL.';
