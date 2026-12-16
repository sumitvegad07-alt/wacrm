-- ════════════════════════════════════════════════════════════════════════════
-- The deals board was the one heavy list with no sort index.
--
-- The founder, 2026-12-16:
--
--   "Many options in admin portal are still taking too much loads like deal,
--    leads, customers, customer visits."
--
-- Leads, customers and visits are covered by
-- 20261215150000_list_page_sort_indexes.sql. Deals were NOT — that file went
-- through the eleven screens built on `useServerTable`, and the deals board is
-- not one of them, so it was missed.
--
-- The board's query is:
--
--   select *, contact:contacts(*), assignee:profiles(*)
--     from deals
--    where pipeline_id = $1
--    order by created_at desc
--    limit 1000
--
-- `idx_deals_pipeline` (001) covers the WHERE and nothing else, so Postgres
-- reads every deal in the pipeline and sorts the lot to find the newest
-- thousand. `(pipeline_id, created_at DESC)` answers both halves in one walk.
--
-- `(account_id, created_at DESC)` is here for the same reason it is on the
-- other ten tables: the account-wide reads (reports, dashboard tiles, the
-- deals export) order by created_at and had only `idx_deals_account`.
--
-- `deal_custom_values (deal_id)` is the third one. 20260913121000 indexed that
-- table's `custom_field_id` and left `deal_id` bare, which is the column the
-- board actually filters on — `.in('deal_id', [...1000 ids])`. That was a
-- sequential scan of every custom value in the account, once per board load.
--
-- Five questions, per docs/engineering/WORKING-AGREEMENT.md:
--
--  1. Second FK between these tables? No FK of any kind is added or dropped.
--     Indexes only.
--  2. Does a touched column appear in a `.select()` string? No column is
--     touched. An index changes how rows are FOUND, never what they hold, so
--     no `.select()` in either repo can see a difference.
--  3. New trigger / policy / constraint on a written table? None. An index is
--     not a rule; no write can now be refused that was accepted before.
--  4. Can an existing row fail the new rule? There is no rule. Index creation
--     reads the table and writes an index; a row cannot fail it. These are not
--     UNIQUE indexes, so no duplicate can block them either.
--  5. A tenant who has not configured the feature? Nothing to configure. An
--     account with no deals gets three empty indexes and notices nothing.
--
-- COST OF RUNNING IT. Each CREATE INDEX takes a brief lock on its table while
-- it builds. On this database deals is small enough that it is a second or
-- two. CREATE INDEX CONCURRENTLY would avoid the lock, but it cannot run
-- inside a transaction and the Supabase SQL editor wraps a multi-statement
-- paste in one — so these are plain, and the file says to run it when the team
-- is not mid-save.
-- ════════════════════════════════════════════════════════════════════════════

-- The board: one pipeline, newest first.
CREATE INDEX IF NOT EXISTS idx_deals_pipeline_created_desc
  ON public.deals (pipeline_id, created_at DESC);

-- Account-wide reads: reports, dashboard tiles, export.
CREATE INDEX IF NOT EXISTS idx_deals_account_created_desc
  ON public.deals (account_id, created_at DESC);

-- The custom values the board fetches for the deals it just read.
--
-- GUARDED, because `public.deal_custom_values` may not exist. No migration in
-- this repo creates it: 20260818230000 adds RLS policies to it, 20260913121000
-- indexes its custom_field_id, and 20261012130000 registers it in the custom
-- values map — and all three fail with "relation public.deal_custom_values does
-- not exist" on a database built from these migrations alone. It exists in
-- production only if somebody made it by hand in the Supabase dashboard.
--
-- An unguarded CREATE INDEX on a missing table would abort this whole file.
-- The Supabase SQL editor runs a multi-statement paste as ONE transaction, so
-- that single error would roll back the order-numbering fix as well — which is
-- the opposite of what this paste is for.
DO $deal_cv$
BEGIN
  IF to_regclass('public.deal_custom_values') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_deal_custom_values_deal_id
      ON public.deal_custom_values (deal_id);
    ANALYZE public.deal_custom_values;
  ELSE
    RAISE NOTICE 'deal_custom_values does not exist here — skipping its index. Deal custom fields cannot be stored until that table is created.';
  END IF;
END
$deal_cv$;

-- So the planner uses them immediately instead of after the next autovacuum.
ANALYZE public.deals;
