-- ════════════════════════════════════════════════════════════════════════════
-- Every big list screen sorts by one column and reads twenty rows. Give the
-- database the index that makes that a twenty-row read.
--
-- Founder, 2026-12-15:
--
--   "Customer visit table takes lot of load... I think any module has a lot of
--    data takes too much load. You need to come up with a strong solution
--    permanently."
--
-- WHAT IS ACTUALLY SLOW. The screens are NOT loading the whole table any more
-- — `useServerTable` has fetched one page at a time since the October
-- performance work, and `search_text` has a pg_trgm GIN index on every table
-- so `ilike '%x%'` is an index scan. What was never added is an index that
-- matches the SORT. Every one of these queries is the same shape:
--
--     SELECT ... FROM site_visits
--      WHERE account_id = $1            <-- RLS, plus the app's own scope
--      ORDER BY check_in_at DESC
--      LIMIT 20 OFFSET 0
--
-- The only index that helps is `idx_site_visits_account_id` — account_id
-- alone. So Postgres reads EVERY row of the account (24,310 and climbing on
-- the tenant he is describing), sorts all of them by date, and throws away
-- all but twenty. The work grows with the size of the account and is repeated
-- on every page, every filter change and every keystroke after the debounce.
-- That is the "load" he is seeing, and it is why it got worse as the data
-- grew rather than being slow from day one.
--
-- With `(account_id, check_in_at DESC)` the same query walks the index
-- backwards from the newest row, stops after twenty, and never sorts at all.
-- The cost stops depending on how much history the account has — which is the
-- "permanent" part of what he asked for: it does not need revisiting when the
-- table reaches a million rows.
--
-- THE SECOND INDEX ON EACH TABLE is for the field reps. Directional
-- data-scoping (`useDataScope`) narrows most of these lists to one person or
-- one reporting tree, so the real predicate is
-- `account_id = $1 AND user_id IN (...)` with the same ORDER BY. The
-- three-column index serves that case the same way.
--
-- COVERED HERE: the eleven server-paginated list screens — the ones a tenant
-- accumulates tens of thousands of rows in. Masters (products, price lists,
-- territories) are included where the screen is server-paged; settings-sized
-- tables are not, because a few hundred rows never needed an index.
--
-- Five questions, per docs/engineering/WORKING-AGREEMENT.md:
--
--  1. Second FK between these tables? No FK of any kind. Indexes only — no
--     column, table, trigger, policy or constraint is added or changed.
--  2. Does a touched column appear in a `.select()` string? No column is
--     touched. An index changes how rows are FOUND, never what they contain,
--     so no select string, embed or type can be affected.
--  3. New trigger / policy / constraint on a written table? None. An index is
--     not a constraint: none of these is UNIQUE, so no write can newly fail.
--  4. Can an existing row fail the new rule? There is no rule. Index creation
--     reads existing rows and cannot reject any of them.
--  5. A tenant who has not configured this feature? Nothing to configure.
--     Small tenants get the same plans they get today (Postgres keeps using a
--     sequential scan where that is cheaper); large tenants stop sorting.
--
-- COST OF RUNNING IT. Each CREATE INDEX takes a brief lock on its table while
-- it builds. On the largest table here that is seconds, not minutes, but it
-- is a write lock — so run this out of hours, or convert each statement to
-- CREATE INDEX CONCURRENTLY and run them ONE AT A TIME outside a transaction
-- (CONCURRENTLY cannot run inside one, which is why this file does not use
-- it: the Supabase SQL editor wraps a multi-statement paste).
--
-- Re-runnable: IF NOT EXISTS on every statement.
-- ════════════════════════════════════════════════════════════════════════════

-- ── Customer visits — the screen he named, and the biggest table ────────────
CREATE INDEX IF NOT EXISTS idx_site_visits_account_checkin_desc
  ON public.site_visits (account_id, check_in_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_visits_account_user_checkin_desc
  ON public.site_visits (account_id, user_id, check_in_at DESC);

-- ── Orders ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_orders_account_created_desc
  ON public.orders (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_account_user_created_desc
  ON public.orders (account_id, user_id, created_at DESC);

-- ── Payments ────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_payments_account_created_desc
  ON public.payments (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_account_user_created_desc
  ON public.payments (account_id, user_id, created_at DESC);

-- ── Customers ───────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_contacts_account_created_desc
  ON public.contacts (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contacts_account_user_created_desc
  ON public.contacts (account_id, user_id, created_at DESC);

-- ── Leads ───────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_leads_account_created_desc
  ON public.leads (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_account_user_created_desc
  ON public.leads (account_id, user_id, created_at DESC);

-- ── Tasks (assignment is the scoping column here, not user_id) ──────────────
CREATE INDEX IF NOT EXISTS idx_tasks_account_created_desc
  ON public.tasks (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_account_assigned_created_desc
  ON public.tasks (account_id, assigned_user_id, created_at DESC);

-- ── Quotations ──────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_quotations_account_created_desc
  ON public.quotations (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotations_account_user_created_desc
  ON public.quotations (account_id, user_id, created_at DESC);

-- ── Expenses (scoped by employee_id = profiles.id, not auth user id) ────────
CREATE INDEX IF NOT EXISTS idx_expenses_account_created_desc
  ON public.expenses (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_account_employee_created_desc
  ON public.expenses (account_id, employee_id, created_at DESC);

-- ── Dispatches ──────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_order_dispatches_account_created_desc
  ON public.order_dispatches (account_id, created_at DESC);

-- ── Products ────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_products_account_created_desc
  ON public.products (account_id, created_at DESC);

-- ── Location pings: the live-feed trail, read as a range over one day ───────
-- Not a list screen, but the same shape and the heaviest table in the product
-- after site_visits: `user_id = $1 AND recorded_at BETWEEN $2 AND $3
-- ORDER BY recorded_at`. `idx_location_pings_user_id` alone makes that a scan
-- of the rep's whole history.
CREATE INDEX IF NOT EXISTS idx_location_pings_user_recorded
  ON public.location_pings (user_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_location_pings_session_recorded
  ON public.location_pings (session_id, recorded_at);

ANALYZE public.site_visits;
ANALYZE public.location_pings;
