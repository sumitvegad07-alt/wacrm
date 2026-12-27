-- OZZO: Smart Selling + AI Bundle. One paste. Safe to run twice, and safe if
-- the Smart Selling part was already run before.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- Stops here, with nothing changed, if an earlier file is missing.
DO $check$
BEGIN
  IF to_regprocedure('public.has_permission(uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.account_has_line(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'STOP: an older OZZO database file is missing. Nothing was changed.';
  END IF;
END
$check$;

-- ===== PART 1: 20261227120000_smart_selling_summary.sql =====

-- ============================================================
-- Smart Selling, Stage 1: each customer's buying pattern.
--
-- Spec:  docs/superpowers/specs/2026-12-26-smart-selling-design.md
-- Tests: supabase/tests/99_smart_selling.sql
--
-- One row per customer, written ONLY by a scheduled job. There is no trigger on
-- orders, order lines or visits, on purpose: a mistake in a suggestion must
-- never be able to stop an order from saving.
--
-- A salesman reads the shop's FULL pattern, colleagues' orders included
-- (founder, 26 December 2026). So this table holds totals and products only:
-- no person, no order id, no order number.
--
-- THE FIVE QUESTIONS (docs/engineering/WORKING-AGREEMENT.md)
--   1. Second foreign key between two existing tables? No. Two NEW tables. Each
--      summary row has its own id as key: with contact_id inside the key,
--      PostgREST could read the table as a link table and make embeds ambiguous.
--   2. Touched column in a select string? No existing column is touched.
--   3. New trigger, policy or constraint on a written table? No. One index on
--      orders.
--   4. Can an existing row fail? No new rule on any existing table.
--   5. A company that has not switched it on? Nothing is calculated or readable.
-- ============================================================

-- ── 1. The setting ───────────────────────────────────────────
-- Compared as text: a cast would raise on a malformed value, inside a policy.
CREATE OR REPLACE FUNCTION public.smart_selling_enabled(p_account_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT (a.settings -> 'extra_settings' ->> 'smart_selling_enabled') = 'true'
           AND public.account_has_line(a.id, 'sfa')
      FROM public.accounts a
     WHERE a.id = p_account_id), false);
$$;

COMMENT ON FUNCTION public.smart_selling_enabled(uuid) IS
  'True when the company''s admin switched Smart Selling on AND the plan includes SFA. Missing means off.';

-- ── 2. The tables ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.customer_selling_summary (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id             uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id             uuid NOT NULL UNIQUE REFERENCES public.contacts(id) ON DELETE CASCADE,
  order_count            integer NOT NULL DEFAULT 0,
  order_days             integer NOT NULL DEFAULT 0,
  order_every_days       integer,
  visit_every_days       integer,
  first_order_on         date,
  last_order_on          date,
  last_visit_on          date,
  total_value            numeric NOT NULL DEFAULT 0,
  avg_order_value        numeric,
  max_order_value        numeric,
  value_last_30          numeric NOT NULL DEFAULT 0,
  value_prev_30          numeric NOT NULL DEFAULT 0,
  month_to_date          numeric NOT NULL DEFAULT 0,
  prev_month_same_days   numeric NOT NULL DEFAULT 0,
  monthly_values         jsonb   NOT NULL DEFAULT '[]'::jsonb,
  orders_last_90         integer NOT NULL DEFAULT 0,
  visits_last_90         integer NOT NULL DEFAULT 0,
  avg_products_per_order numeric,
  products               jsonb   NOT NULL DEFAULT '[]'::jsonb,
  last_order_lines       jsonb   NOT NULL DEFAULT '[]'::jsonb,
  computed_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_selling_summary_account_idx
  ON public.customer_selling_summary (account_id);

COMMENT ON TABLE public.customer_selling_summary IS
  'Smart Selling: one customer''s buying pattern over 12 months. Written only by smart_selling_tick() and '
  'smart_selling_nightly(). Never add a person, an order id or an order number: salesmen see totals that '
  'include colleagues'' orders. "Due", "late" and "stopped" are not stored, because they change with the date.';

-- The job's own notes. RLS on with no policy: nobody reads it through the API.
CREATE TABLE IF NOT EXISTS public.smart_selling_runs (
  account_id   uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  last_ok_at   timestamptz,
  last_full_at timestamptz,
  last_error   text,
  last_error_at timestamptz
);

-- Lets the 10-minute run find changed orders without reading all of them.
CREATE INDEX IF NOT EXISTS idx_orders_account_updated_at
  ON public.orders (account_id, updated_at);

-- ── 3. Who may read ──────────────────────────────────────────
-- Answered ONCE per query (the policy wraps it in a scalar subquery), not once
-- per customer: the phone loads a thousand of these rows for its list.
CREATE OR REPLACE FUNCTION public.smart_selling_reader_account()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.account_id
    FROM public.profiles p
   WHERE p.user_id = (SELECT auth.uid())
     AND public.smart_selling_enabled(p.account_id)
     AND public.has_permission(p.user_id, p.account_id, 'view_orders')
   LIMIT 1;
$$;

ALTER TABLE public.customer_selling_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_selling_runs       ENABLE ROW LEVEL SECURITY;

-- The contacts subquery runs under the caller's own contacts rules, so whoever
-- can open the customer can see the pattern, and nobody else. Never copy that
-- rule here: contacts_select has drifted from copies of itself before.
DROP POLICY IF EXISTS customer_selling_summary_select ON public.customer_selling_summary;
CREATE POLICY customer_selling_summary_select ON public.customer_selling_summary
  FOR SELECT TO authenticated
  USING (
    account_id = (SELECT public.smart_selling_reader_account())
    AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = customer_selling_summary.contact_id)
  );

REVOKE ALL ON public.customer_selling_summary FROM anon, authenticated;
REVOKE ALL ON public.smart_selling_runs       FROM anon, authenticated;
GRANT SELECT ON public.customer_selling_summary TO authenticated;

-- ── 4. The calculation ───────────────────────────────────────
-- p_contact_ids NULL = every customer of the company.
-- p_today exists for the tests; the job leaves it NULL.
CREATE OR REPLACE FUNCTION public.smart_selling_compute(
  p_account_id  uuid,
  p_contact_ids uuid[] DEFAULT NULL,
  p_today       date   DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tz    text;
  v_today date;
  v_from  date;   -- exclusive start of the 12 months
  v_month date;   -- first day of this month
  v_rows  integer;
BEGIN
  SELECT COALESCE(NULLIF(btrim(a.settings ->> 'timezone'), ''), 'Asia/Kolkata')
    INTO v_tz
    FROM public.accounts a WHERE a.id = p_account_id;
  IF v_tz IS NULL THEN
    RETURN 0;
  END IF;

  -- An unknown timezone raises here. The job notes it against this company only.
  v_today := COALESCE(p_today, (now() AT TIME ZONE v_tz)::date);
  v_from  := (v_today - interval '12 months')::date;
  v_month := date_trunc('month', v_today)::date;

  -- A customer who no longer has any history must lose the row, not keep it.
  DELETE FROM public.customer_selling_summary s
   WHERE s.account_id = p_account_id
     AND (p_contact_ids IS NULL OR s.contact_id = ANY (p_contact_ids))
     AND NOT EXISTS (
       SELECT 1 FROM public.orders o
        WHERE o.contact_id = s.contact_id AND o.account_id = p_account_id AND o.date <= v_today
          AND lower(btrim(COALESCE(o.status, ''))) NOT IN ('cancelled', 'rejected'))
     AND NOT EXISTS (
       SELECT 1 FROM public.site_visits v
        WHERE v.contact_id = s.contact_id AND v.account_id = p_account_id
          AND (v.check_in_at AT TIME ZONE v_tz)::date <= v_today);

  WITH
  -- Same "does it count" rule as Buying Status (recount_buying_status).
  ord AS MATERIALIZED (
    SELECT o.id, o.contact_id, o.date, o.created_at, COALESCE(o.total_amount, 0) AS amount
      FROM public.orders o
      JOIN public.contacts c ON c.id = o.contact_id AND c.account_id = p_account_id
     WHERE o.account_id = p_account_id
       AND (p_contact_ids IS NULL OR o.contact_id = ANY (p_contact_ids))
       AND o.date <= v_today
       AND lower(btrim(COALESCE(o.status, ''))) NOT IN ('cancelled', 'rejected')
  ),
  vis AS MATERIALIZED (
    SELECT v.contact_id, (v.check_in_at AT TIME ZONE v_tz)::date AS day
      FROM public.site_visits v
      JOIN public.contacts c ON c.id = v.contact_id AND c.account_id = p_account_id
     WHERE v.account_id = p_account_id
       AND (p_contact_ids IS NULL OR v.contact_id = ANY (p_contact_ids))
       AND (v.check_in_at AT TIME ZONE v_tz)::date <= v_today
  ),
  -- Paid lines only: free scheme goods are not something the shop chose to buy.
  -- One line per order, product and unit, so a repeated line counts once.
  line AS MATERIALIZED (
    SELECT ord.contact_id, ord.id AS order_id, ord.date, ord.created_at, i.product_id,
           i.entered_unit_id AS unit_id, NULLIF(btrim(i.unit), '') AS unit,
           sum(i.quantity) AS qty, min(i.position) AS pos
      FROM ord
      JOIN public.order_items i ON i.order_id = ord.id
     WHERE i.product_id IS NOT NULL
       AND NOT COALESCE(i.is_scheme_goods, false)
       AND i.quantity > 0
     GROUP BY 1, 2, 3, 4, 5, 6, 7
  ),

  -- ── How often: the MIDDLE gap between the last 7 days, not the average ──
  order_gap AS (
    SELECT contact_id, day,
           day - lag(day) OVER w AS gap,
           row_number() OVER (PARTITION BY contact_id ORDER BY day DESC) AS recent,
           count(*) OVER (PARTITION BY contact_id) AS days
      FROM (SELECT DISTINCT contact_id, date AS day FROM ord WHERE date > v_from) d
    WINDOW w AS (PARTITION BY contact_id ORDER BY day)
  ),
  order_every AS (
    SELECT contact_id, max(days)::int AS days,
           CASE WHEN max(days) >= 3
                THEN round(percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) FILTER (WHERE recent <= 6))::int
           END AS every
      FROM order_gap GROUP BY contact_id
  ),
  visit_gap AS (
    SELECT contact_id, day,
           day - lag(day) OVER w AS gap,
           row_number() OVER (PARTITION BY contact_id ORDER BY day DESC) AS recent,
           count(*) OVER (PARTITION BY contact_id) AS days
      FROM (SELECT DISTINCT contact_id, day FROM vis WHERE day > v_from) d
    WINDOW w AS (PARTITION BY contact_id ORDER BY day)
  ),
  visit_every AS (
    SELECT contact_id,
           CASE WHEN max(days) >= 3
                THEN round(percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) FILTER (WHERE recent <= 6))::int
           END AS every
      FROM visit_gap GROUP BY contact_id
  ),

  -- ── Totals ──
  order_total AS (
    SELECT contact_id,
           min(date) AS first_on,
           max(date) AS last_on,
           (count(*) FILTER (WHERE date > v_from))::int                      AS n,
           COALESCE(sum(amount) FILTER (WHERE date > v_from), 0)             AS total,
           round(avg(amount) FILTER (WHERE date > v_from), 2)                AS average,
           max(amount) FILTER (WHERE date > v_from)                          AS biggest,
           -- The trend arrow: 30 days against the 30 before (founder, 27 December 2026).
           COALESCE(sum(amount) FILTER (WHERE date > v_today - 30), 0)       AS last_30,
           COALESCE(sum(amount) FILTER (WHERE date > v_today - 60 AND date <= v_today - 30), 0) AS prev_30,
           (count(*) FILTER (WHERE date > v_today - 90))::int                AS n_90,
           COALESCE(sum(amount) FILTER (WHERE date >= v_month), 0)           AS mtd,
           -- Same number of days into last month, never running into this one.
           COALESCE(sum(amount) FILTER (
             WHERE date >= (v_month - interval '1 month')::date
               AND date <= LEAST((v_month - interval '1 month')::date + (v_today - v_month), v_month - 1)), 0) AS prev_mtd
      FROM ord GROUP BY contact_id
  ),
  visit_total AS (
    SELECT contact_id, max(day) AS last_on, (count(*) FILTER (WHERE day > v_today - 90))::int AS n_90
      FROM vis GROUP BY contact_id
  ),
  by_month AS (
    SELECT contact_id, date_trunc('month', date)::date AS m, sum(amount) AS value
      FROM ord WHERE date >= (v_month - interval '5 months')::date GROUP BY 1, 2
  ),
  months AS (
    SELECT t.contact_id,
           jsonb_agg(jsonb_build_object('month', to_char(g.m, 'YYYY-MM'), 'value', COALESCE(b.value, 0)) ORDER BY g.m) AS list
      FROM order_total t
     CROSS JOIN (SELECT (v_month - make_interval(months => k))::date AS m FROM generate_series(0, 5) k) g
      LEFT JOIN by_month b ON b.contact_id = t.contact_id AND b.m = g.m
     GROUP BY t.contact_id
  ),

  -- ── Products ──
  prod_gap AS (
    SELECT contact_id, product_id, day,
           day - lag(day) OVER w AS gap,
           row_number() OVER (PARTITION BY contact_id, product_id ORDER BY day DESC) AS recent,
           count(*) OVER (PARTITION BY contact_id, product_id) AS days
      FROM (SELECT DISTINCT contact_id, product_id, date AS day FROM line WHERE date > v_from) d
    WINDOW w AS (PARTITION BY contact_id, product_id ORDER BY day)
  ),
  prod_every AS (
    SELECT contact_id, product_id, max(day) AS last_on,
           CASE WHEN max(days) >= 3
                THEN round(percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) FILTER (WHERE recent <= 6))::int
           END AS every
      FROM prod_gap GROUP BY contact_id, product_id
  ),
  prod_orders AS (
    SELECT contact_id, product_id, count(DISTINCT order_id)::int AS orders
      FROM line WHERE date > v_from GROUP BY 1, 2
  ),
  -- The unit used in most orders; the latest one breaks a tie. Quantities in
  -- different units are never mixed: 4 boxes and 24 pieces have no middle.
  unit_line AS (
    SELECT contact_id, product_id, unit_id, unit, qty, date, created_at, order_id,
           count(*) OVER u AS n, max(date) OVER u AS unit_last_on, max(created_at) OVER u AS unit_last_at
      FROM line WHERE date > v_from
    WINDOW u AS (PARTITION BY contact_id, product_id, unit_id, unit)
  ),
  unit_place AS (
    SELECT *, rank() OVER (PARTITION BY contact_id, product_id
                           ORDER BY n DESC, unit_last_on DESC, unit_last_at DESC, unit, unit_id) AS unit_rank
      FROM unit_line
  ),
  prod_recent AS (
    SELECT contact_id, product_id, unit_id, unit, qty,
           row_number() OVER (PARTITION BY contact_id, product_id
                              ORDER BY date DESC, created_at DESC, order_id) AS recent
      FROM unit_place WHERE unit_rank = 1
  ),
  -- percentile_disc, not _cont: always a quantity the shop really ordered.
  prod_qty AS (
    SELECT contact_id, product_id, unit_id, unit,
           CASE WHEN count(*) >= 2 THEN percentile_disc(0.5) WITHIN GROUP (ORDER BY qty) END AS usual
      FROM prod_recent WHERE recent <= 6 GROUP BY 1, 2, 3, 4
  ),
  -- Stacked and grouped, NOT joined. The planner guesses one row per customer
  -- here, picks a nested loop, and recalculates prod_qty for every product:
  -- ten customers took 2.5 seconds that way.
  prod_fact AS (
    SELECT contact_id, product_id, orders, NULL::int AS every, NULL::date AS last_on,
           NULL::numeric AS usual, NULL::uuid AS unit_id, NULL::text AS unit
      FROM prod_orders
    UNION ALL
    SELECT contact_id, product_id, NULL, every, last_on, NULL, NULL, NULL FROM prod_every
    UNION ALL
    SELECT contact_id, product_id, NULL, NULL, NULL, usual, unit_id, unit FROM prod_qty
  ),
  prod AS (
    SELECT contact_id, product_id, max(orders) AS orders, max(every) AS every, max(last_on) AS last_on,
           max(usual) AS usual, max(unit) AS unit,
           (array_agg(unit_id) FILTER (WHERE unit_id IS NOT NULL))[1] AS unit_id,
           row_number() OVER (PARTITION BY contact_id
                              ORDER BY max(orders) DESC, max(last_on) DESC, product_id) AS place
      FROM prod_fact GROUP BY contact_id, product_id
  ),
  prod_list AS (
    SELECT contact_id,
           jsonb_agg(jsonb_build_object(
             'product_id', product_id, 'orders', orders, 'every_days', every, 'last_on', last_on,
             'usual_qty', usual, 'usual_unit_id', unit_id, 'usual_unit', unit) ORDER BY place) AS list
      FROM prod WHERE place <= 50 GROUP BY contact_id
  ),
  per_order AS (
    SELECT o.contact_id, round(avg(COALESCE(x.n, 0)), 1) AS average
      FROM ord o
      LEFT JOIN (SELECT order_id, count(DISTINCT product_id) AS n FROM line GROUP BY 1) x ON x.order_id = o.id
     WHERE o.date > v_from GROUP BY o.contact_id
  ),
  last_order AS (
    SELECT DISTINCT ON (contact_id) contact_id, id
      FROM ord ORDER BY contact_id, date DESC, created_at DESC, id
  ),
  last_lines AS (
    SELECT l.contact_id,
           jsonb_agg(jsonb_build_object('product_id', l.product_id, 'qty', l.qty, 'unit_id', l.unit_id, 'unit', l.unit)
                     ORDER BY l.pos, l.product_id) AS list
      FROM last_order lo JOIN line l ON l.order_id = lo.id GROUP BY l.contact_id
  ),
  who AS (
    SELECT contact_id FROM order_total UNION SELECT contact_id FROM visit_total
  )
  INSERT INTO public.customer_selling_summary AS s (
    account_id, contact_id, order_count, order_days, order_every_days, visit_every_days,
    first_order_on, last_order_on, last_visit_on, total_value, avg_order_value, max_order_value,
    value_last_30, value_prev_30, month_to_date, prev_month_same_days, monthly_values,
    orders_last_90, visits_last_90, avg_products_per_order, products, last_order_lines, computed_at)
  SELECT p_account_id, w.contact_id, COALESCE(t.n, 0), COALESCE(oe.days, 0), oe.every, ve.every,
         t.first_on, t.last_on, vt.last_on, COALESCE(t.total, 0), t.average, t.biggest,
         COALESCE(t.last_30, 0), COALESCE(t.prev_30, 0), COALESCE(t.mtd, 0), COALESCE(t.prev_mtd, 0),
         COALESCE(m.list, '[]'::jsonb), COALESCE(t.n_90, 0), COALESCE(vt.n_90, 0), po.average,
         COALESCE(pl.list, '[]'::jsonb), COALESCE(ll.list, '[]'::jsonb), clock_timestamp()
    FROM who w
    LEFT JOIN order_total t  USING (contact_id)
    LEFT JOIN order_every oe USING (contact_id)
    LEFT JOIN visit_total vt USING (contact_id)
    LEFT JOIN visit_every ve USING (contact_id)
    LEFT JOIN months m       USING (contact_id)
    LEFT JOIN per_order po   USING (contact_id)
    LEFT JOIN prod_list pl   USING (contact_id)
    LEFT JOIN last_lines ll  USING (contact_id)
  ON CONFLICT (contact_id) DO UPDATE SET
    account_id = EXCLUDED.account_id, order_count = EXCLUDED.order_count, order_days = EXCLUDED.order_days,
    order_every_days = EXCLUDED.order_every_days, visit_every_days = EXCLUDED.visit_every_days,
    first_order_on = EXCLUDED.first_order_on, last_order_on = EXCLUDED.last_order_on, last_visit_on = EXCLUDED.last_visit_on,
    total_value = EXCLUDED.total_value, avg_order_value = EXCLUDED.avg_order_value, max_order_value = EXCLUDED.max_order_value,
    value_last_30 = EXCLUDED.value_last_30, value_prev_30 = EXCLUDED.value_prev_30,
    month_to_date = EXCLUDED.month_to_date, prev_month_same_days = EXCLUDED.prev_month_same_days,
    monthly_values = EXCLUDED.monthly_values, orders_last_90 = EXCLUDED.orders_last_90, visits_last_90 = EXCLUDED.visits_last_90,
    avg_products_per_order = EXCLUDED.avg_products_per_order, products = EXCLUDED.products,
    last_order_lines = EXCLUDED.last_order_lines, computed_at = EXCLUDED.computed_at;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;

-- ── 5. The job ───────────────────────────────────────────────
-- One company. Its failure is written down and swallowed, so the next company
-- still runs. last_ok_at stays put on failure, so nothing is skipped later.
CREATE OR REPLACE FUNCTION public.smart_selling_refresh_account(p_account_id uuid, p_full boolean)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_run   public.smart_selling_runs;
  v_since timestamptz;
  v_ids   uuid[];
  v_rows  integer := 0;
  v_full  boolean;
BEGIN
  SELECT * INTO v_run FROM public.smart_selling_runs WHERE account_id = p_account_id;
  v_full := p_full OR v_run.last_full_at IS NULL OR v_run.last_ok_at IS NULL;

  IF v_full THEN
    v_rows := public.smart_selling_compute(p_account_id);
  ELSE
    -- Ten extra minutes: updated_at is when a save STARTED, so a slow one can
    -- appear after the run that should have seen it.
    v_since := v_run.last_ok_at - interval '10 minutes';
    SELECT array_agg(DISTINCT x.contact_id) INTO v_ids FROM (
      SELECT o.contact_id FROM public.orders o
       WHERE o.account_id = p_account_id AND o.updated_at >= v_since
      UNION ALL
      SELECT v.contact_id FROM public.site_visits v
       WHERE v.account_id = p_account_id AND (v.check_in_at >= v_since OR v.check_out_at >= v_since)
    ) x WHERE x.contact_id IS NOT NULL;
    IF v_ids IS NOT NULL THEN
      v_rows := public.smart_selling_compute(p_account_id, v_ids);
    END IF;
  END IF;

  INSERT INTO public.smart_selling_runs AS r (account_id, last_ok_at, last_full_at)
  VALUES (p_account_id, now(), CASE WHEN v_full THEN now() END)
  ON CONFLICT (account_id) DO UPDATE
    SET last_ok_at = now(), last_full_at = CASE WHEN v_full THEN now() ELSE r.last_full_at END,
        last_error = NULL, last_error_at = NULL;
  RETURN v_rows;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO public.smart_selling_runs AS r (account_id, last_error, last_error_at)
  VALUES (p_account_id, left(SQLERRM, 300), now())
  ON CONFLICT (account_id) DO UPDATE SET last_error = EXCLUDED.last_error, last_error_at = EXCLUDED.last_error_at;
  RETURN 0;
END;
$$;

-- Every 10 minutes: customers whose orders or visits changed. If the previous
-- run is still going, this one steps aside.
CREATE OR REPLACE FUNCTION public.smart_selling_tick()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id    uuid;
  v_total integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('ozzo.smart_selling')) THEN
    RETURN 0;
  END IF;
  FOR v_id IN SELECT a.id FROM public.accounts a WHERE public.smart_selling_enabled(a.id) ORDER BY a.id LOOP
    v_total := v_total + public.smart_selling_refresh_account(v_id, false);
  END LOOP;
  RETURN v_total;
END;
$$;

-- Every night: everything again. This is what catches a deleted order, an order
-- moved to another customer, a visit synced days late, and days leaving the 12
-- months. It WAITS for the lock: stepping aside would skip a whole night.
CREATE OR REPLACE FUNCTION public.smart_selling_nightly()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id    uuid;
  v_total integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('ozzo.smart_selling'));

  DELETE FROM public.customer_selling_summary s USING public.accounts a
   WHERE a.id = s.account_id AND NOT public.smart_selling_enabled(a.id);
  DELETE FROM public.smart_selling_runs r USING public.accounts a
   WHERE a.id = r.account_id AND NOT public.smart_selling_enabled(a.id);

  FOR v_id IN SELECT a.id FROM public.accounts a WHERE public.smart_selling_enabled(a.id) ORDER BY a.id LOOP
    v_total := v_total + public.smart_selling_refresh_account(v_id, true);
  END LOOP;
  RETURN v_total;
END;
$$;

-- Supabase grants EXECUTE on new functions to the API roles by default, so
-- revoking from PUBLIC alone would leave these callable from any browser.
REVOKE ALL ON FUNCTION public.smart_selling_compute(uuid, uuid[], date)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.smart_selling_refresh_account(uuid, boolean)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.smart_selling_tick()                               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.smart_selling_nightly()                            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.smart_selling_enabled(uuid)                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.smart_selling_reader_account()                     FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.smart_selling_reader_account()                  TO authenticated;

-- ── 6. The schedule ──────────────────────────────────────────
-- Checked for, not swallowed: the test database has no pg_cron, but on the real
-- one a schedule that fails to register must say so.
DO $do$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RAISE NOTICE 'pg_cron is not installed: Smart Selling was not scheduled';
    RETURN;
  END IF;
  -- cron.schedule replaces a job of the same name.
  PERFORM cron.schedule('smart-selling-tick',    '*/10 * * * *', $cron$ SELECT public.smart_selling_tick(); $cron$);
  PERFORM cron.schedule('smart-selling-nightly', '45 20 * * *',  $cron$ SELECT public.smart_selling_nightly(); $cron$);
END
$do$;

-- ===== PART 2: 20261227160000_smart_selling_refresh_customer.sql =====

-- Smart Selling: bring ONE customer up to date now, not at the next 10-minute run.
--
-- The founder booked an order at 14:32 and the shop still said "due since last 8
-- days" until the 14:40 run. The phone now calls this after it saves an order and
-- when a customer is opened.
--
-- Still NOT a trigger on orders: a fault here must never stop an order saving.
-- The 10-minute and nightly runs stay as they are and remain the safety net.
--
-- Needs 20261227120000_smart_selling_summary.sql.

CREATE OR REPLACE FUNCTION public.smart_selling_refresh_customer(p_contact_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
-- If a big run is holding this customer, give up: that run is doing the work.
SET lock_timeout = '2s'
AS $$
DECLARE
  -- Null unless the caller's company has it switched on AND they may view orders.
  v_account uuid := public.smart_selling_reader_account();
BEGIN
  -- Silent for a customer of another company, so it cannot be used to ask
  -- whether one exists.
  IF v_account IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.contacts c WHERE c.id = p_contact_id AND c.account_id = v_account
  ) THEN
    RETURN;
  END IF;
  PERFORM public.smart_selling_compute(v_account, ARRAY[p_contact_id]);
END;
$$;

COMMENT ON FUNCTION public.smart_selling_refresh_customer(uuid) IS
  'Recalculates one customer''s buying pattern for a signed-in user of that company. Returns nothing; the figures are read from customer_selling_summary under its own rules.';

REVOKE ALL ON FUNCTION public.smart_selling_refresh_customer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.smart_selling_refresh_customer(uuid) TO authenticated;

-- ===== PART 3: 20261227180000_ai_bundle.sql =====

-- ============================================================
-- AI Bundle (Snap & Speak): who has it, how much, and what was used.
--
-- Design: docs/superpowers/specs/2026-12-27-ai-bundle-design.md
-- Undo:   ROLLBACK-ai-bundle.md
--
-- The five questions (WORKING-AGREEMENT section 3):
--   1. Second FK between two tables? No. Three new tables, each pointing only at
--      accounts. The people columns (user_id, updated_by, created_by) carry NO
--      foreign key on purpose, see ai_bundle_usage.
--   2. A column in an existing .select()? None. No existing table is altered.
--   3. Trigger, policy or constraint on a table with writes? None. The new
--      tables have RLS on and no policy at all.
--   4. Can an existing row fail? There are no existing rows.
--   5. A company that never bought it? No row means off, everywhere below.
--
-- Safe to run twice. One transaction.
-- ============================================================

-- The foreign keys to accounts need a lock that every other writer queues behind.
-- A timeout leaves nothing behind: just run the file again.

-- ── Tables ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.ai_bundle_accounts (
  account_id        uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled           boolean NOT NULL DEFAULT false,
  ends_on           date,
  seats             integer CHECK (seats > 0),
  entries_per_user  integer NOT NULL DEFAULT 150 CHECK (entries_per_user BETWEEN 0 AND 10000),
  max_voice_seconds integer NOT NULL DEFAULT 60  CHECK (max_voice_seconds BETWEEN 5 AND 120),
  strong_percent    integer NOT NULL DEFAULT 30  CHECK (strong_percent BETWEEN 0 AND 100),
  note              text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid
);
COMMENT ON TABLE public.ai_bundle_accounts IS
  'AI Bundle switch and limits, one row per company. No row = off. Written only by Super Admin through the service role.';
COMMENT ON COLUMN public.ai_bundle_accounts.ends_on IS 'Last day it works, India date. NULL = no end.';
COMMENT ON COLUMN public.ai_bundle_accounts.seats IS 'NULL = the paid user count, accounts.user_count.';

CREATE TABLE IF NOT EXISTS public.ai_bundle_packs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  month      date NOT NULL CHECK (extract(day FROM month) = 1),
  entries    integer NOT NULL CHECK (entries > 0),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX IF NOT EXISTS ai_bundle_packs_account_month_idx
  ON public.ai_bundle_packs (account_id, month);
COMMENT ON TABLE public.ai_bundle_packs IS 'Extra entries for one company for one month. They do not carry over.';

CREATE TABLE IF NOT EXISTS public.ai_bundle_usage (
  request_id    uuid NOT NULL,
  account_id    uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  record_type   text NOT NULL CHECK (record_type IN ('customer','lead','order','quotation','expense','payment')),
  kind          text NOT NULL CHECK (kind IN ('photo','voice')),
  month         date NOT NULL CHECK (extract(day FROM month) = 1),
  state         text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','done','failed')),
  tries         integer NOT NULL DEFAULT 1 CHECK (tries > 0),
  reserved_at   timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  strong        boolean NOT NULL DEFAULT false,
  model         text,
  input_tokens  integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  audio_seconds numeric NOT NULL DEFAULT 0,
  cost_paise    numeric(12,3) NOT NULL DEFAULT 0,
  error_code    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- The id is made on a phone. Keyed by company, so one company's id can neither
  -- block another's nor tell anybody that it exists.
  PRIMARY KEY (account_id, request_id)
);
CREATE INDEX IF NOT EXISTS ai_bundle_usage_month_account_idx
  ON public.ai_bundle_usage (month, account_id);
CREATE INDEX IF NOT EXISTS ai_bundle_usage_user_recent_idx
  ON public.ai_bundle_usage (account_id, user_id, reserved_at);
COMMENT ON TABLE public.ai_bundle_usage IS
  'One row per photo or voice note. Never the photo, the voice or the text that was read.';
COMMENT ON COLUMN public.ai_bundle_usage.user_id IS
  'auth user id. No foreign key on purpose: it would give PostgREST a second path between accounts and profiles, and deleting a person must not delete what was spent.';
COMMENT ON COLUMN public.ai_bundle_usage.reserved_at IS
  'When the LATEST try started. The 10-minute hold and the hourly limit both read this, not created_at.';

ALTER TABLE public.ai_bundle_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_bundle_packs    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_bundle_usage    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_bundle_accounts, public.ai_bundle_packs, public.ai_bundle_usage FROM PUBLIC, anon, authenticated;
GRANT  ALL ON public.ai_bundle_accounts, public.ai_bundle_packs, public.ai_bundle_usage TO service_role;

-- ── Internal helpers ─────────────────────────────────────────

-- Takes the moment as an argument so the month boundary can be tested.
CREATE OR REPLACE FUNCTION public.ai_bundle_month(p_at timestamptz)
RETURNS date
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT date_trunc('month', p_at AT TIME ZONE 'Asia/Kolkata')::date $$;

-- Today in India, for ends_on. An argument for the same reason.
CREATE OR REPLACE FUNCTION public.ai_bundle_day(p_at timestamptz)
RETURNS date
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT (p_at AT TIME ZONE 'Asia/Kolkata')::date $$;

CREATE OR REPLACE FUNCTION public.ai_bundle_figures(p_account_id uuid, p_month date)
RETURNS TABLE (seats integer, entry_limit bigint, used bigint, strong_used bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH s AS (
    SELECT coalesce(
             b.seats,
             nullif(a.user_count, 0),
             (SELECT count(*)::integer FROM public.profiles p
               WHERE p.account_id = a.id AND coalesce(p.status, 'active') = 'active')
           ) AS seats,
           coalesce(b.entries_per_user, 0) AS each
      FROM public.accounts a
      LEFT JOIN public.ai_bundle_accounts b ON b.account_id = a.id
     WHERE a.id = p_account_id
  )
  SELECT s.seats,
         s.seats::bigint * s.each
           + coalesce((SELECT sum(k.entries) FROM public.ai_bundle_packs k
                        WHERE k.account_id = p_account_id AND k.month = p_month), 0),
         u.used, u.strong_used
    FROM s,
         (SELECT count(*) FILTER (WHERE x.state = 'done'
                    OR (x.state = 'reserved' AND x.reserved_at > now() - interval '10 minutes')) AS used,
                 -- Any state: a strong read that failed was paid for too.
                 count(*) FILTER (WHERE x.strong) AS strong_used
            FROM public.ai_bundle_usage x
           WHERE x.account_id = p_account_id AND x.month = p_month) u
$$;

-- The four keys every answer carries.
CREATE OR REPLACE FUNCTION public.ai_bundle_usage_json(p_used bigint, p_limit bigint)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'used', coalesce(p_used, 0),
    'limit', coalesce(p_limit, 0),
    'remaining', greatest(coalesce(p_limit, 0) - coalesce(p_used, 0), 0),
    'resets_on', to_char(public.ai_bundle_month(now()) + interval '1 month', 'YYYY-MM-DD'))
$$;

-- ── Status: any signed-in person, about their own company ────

CREATE OR REPLACE FUNCTION public.ai_bundle_status()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_seconds integer;
  f record;
BEGIN
  SELECT b.account_id, b.max_voice_seconds INTO v_account, v_seconds
    FROM public.profiles p
    JOIN public.accounts a ON a.id = p.account_id AND a.deleted_at IS NULL
    JOIN public.ai_bundle_accounts b ON b.account_id = a.id
   WHERE p.user_id = auth.uid()
     AND coalesce(p.status, 'active') = 'active'
     AND b.enabled
     AND (b.ends_on IS NULL OR b.ends_on >= public.ai_bundle_day(now()))
   LIMIT 1;

  IF v_account IS NULL THEN
    RETURN jsonb_build_object('enabled', false, 'max_voice_seconds', 0) || public.ai_bundle_usage_json(0, 0);
  END IF;

  SELECT * INTO f FROM public.ai_bundle_figures(v_account, public.ai_bundle_month(now()));
  RETURN jsonb_build_object('enabled', true, 'max_voice_seconds', v_seconds)
      || public.ai_bundle_usage_json(f.used, f.entry_limit);
END
$$;

-- ── Reserve: called before any AI is paid for ────────────────

CREATE OR REPLACE FUNCTION public.ai_bundle_reserve(
  p_account_id uuid, p_user_id uuid, p_request_id uuid, p_record_type text, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_month   date := public.ai_bundle_month(now());
  v_bundle  public.ai_bundle_accounts%ROWTYPE;
  v_row     public.ai_bundle_usage%ROWTYPE;
  v_modules jsonb;
  v_module  text;
  v_line    text;
  v_right   text;
  v_code    text;
  v_retry   boolean;
  v_holds   boolean := false;
  f record;
BEGIN
  IF p_request_id IS NULL
     OR p_record_type IS NULL OR p_record_type NOT IN ('customer','lead','order','quotation','expense','payment')
     OR p_kind IS NULL OR p_kind NOT IN ('photo','voice') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'bad_request') || public.ai_bundle_usage_json(0, 0);
  END IF;

  -- One reservation at a time per company. Everything counted below is counted
  -- after this lock is held, so two phones cannot both see the last entry free.
  SELECT * INTO v_bundle FROM public.ai_bundle_accounts WHERE account_id = p_account_id FOR UPDATE;
  IF NOT FOUND OR NOT v_bundle.enabled
     OR v_bundle.ends_on < public.ai_bundle_day(now()) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_enabled') || public.ai_bundle_usage_json(0, 0);
  END IF;

  SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, v_month);

  -- An active person of this company, and the company not deleted: the same two
  -- tests as is_account_member(), which cannot be used here because it asks
  -- about auth.uid() and the caller is the server.
  SELECT a.module_settings INTO v_modules
    FROM public.profiles p
    JOIN public.accounts a ON a.id = p.account_id
   WHERE p.user_id = p_user_id AND p.account_id = p_account_id
     AND a.deleted_at IS NULL AND coalesce(p.status, 'active') = 'active';
  IF NOT FOUND THEN
    v_code := 'no_right';
  ELSE
    SELECT t.line, t.module, t.perm INTO v_line, v_module, v_right
      FROM (VALUES ('customer',  NULL,  NULL,        'create_contacts'),
                   ('lead',      'crm', NULL,        'create_leads'),
                   ('order',     'sfa', NULL,        'create_orders'),
                   ('quotation', 'crm', 'quotation', 'create_quotations'),
                   ('expense',   'wfa', 'expense',   'create_expenses'),
                   ('payment',   'sfa', 'payment',   'create_payments')) AS t(rec, line, module, perm)
     WHERE t.rec = p_record_type;

    -- A module key that is absent (or not true/false) falls back the way
    -- normalizeModuleSettings does in both apps: payment off, the others on.
    IF NOT coalesce(public.has_permission(p_user_id, p_account_id, v_right), false)
       OR (v_line IS NOT NULL AND NOT coalesce(public.account_has_line(p_account_id, v_line), false))
       OR (v_module IS NOT NULL AND NOT CASE
             WHEN jsonb_typeof(v_modules -> v_module) = 'boolean' THEN (v_modules ->> v_module)::boolean
             ELSE v_module <> 'payment' END) THEN
      v_code := 'no_right';
    END IF;
  END IF;

  -- 30 tries an hour. reserved_at is the row's LATEST try, so a retry of an old
  -- row counts now. That row's earlier tries are counted with it: at most two
  -- too many, never one too few.
  IF v_code IS NULL AND (
       SELECT coalesce(sum(x.tries), 0) FROM public.ai_bundle_usage x
        WHERE x.account_id = p_account_id AND x.user_id = p_user_id
          AND x.reserved_at > now() - interval '1 hour') >= 30 THEN
    v_code := 'too_many_tries';
  END IF;

  IF v_code IS NULL THEN
    -- FOR UPDATE: ai_bundle_finish takes no company lock, and a 'done' written
    -- between this read and the update below must not be turned back.
    SELECT * INTO v_row FROM public.ai_bundle_usage
     WHERE account_id = p_account_id AND request_id = p_request_id FOR UPDATE;
    v_retry := FOUND;
    IF v_retry THEN
      IF v_row.user_id <> p_user_id OR v_row.record_type <> p_record_type OR v_row.kind <> p_kind THEN
        v_code := 'bad_request';
      ELSIF v_row.tries >= 3 THEN
        v_code := 'too_many_tries';
      ELSE
        -- Does it hold a place already? Done holds one for good, in its own
        -- month. A live reservation holds one in this month.
        v_holds := v_row.state = 'done'
          OR (v_row.state = 'reserved' AND v_row.month = v_month
              AND v_row.reserved_at > now() - interval '10 minutes');
      END IF;
    END IF;
  END IF;

  IF v_code IS NULL AND NOT v_holds THEN
    -- Counted again: waiting for the row above may have let a finish through.
    SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, v_month);
    IF f.used >= f.entry_limit THEN
      v_code := 'limit_reached';
    END IF;
  END IF;

  IF v_code IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', v_code) || public.ai_bundle_usage_json(f.used, f.entry_limit);
  END IF;

  IF v_retry THEN
    -- A done entry stays done while it is read again: it is counted once, and a
    -- failure this time takes nothing away.
    UPDATE public.ai_bundle_usage
       SET tries = tries + 1,
           reserved_at = now(),
           state = CASE WHEN state = 'done' THEN 'done' ELSE 'reserved' END,
           month = CASE WHEN state = 'done' THEN month ELSE v_month END
     WHERE account_id = p_account_id AND request_id = p_request_id;
  ELSE
    INSERT INTO public.ai_bundle_usage (request_id, account_id, user_id, record_type, kind, month)
    VALUES (p_request_id, p_account_id, p_user_id, p_record_type, p_kind, v_month);
  END IF;

  -- The strong share is counted per entry: one entry read strongly on all three
  -- of its tries uses it once.
  SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, v_month);
  RETURN jsonb_build_object(
           'ok', true,
           'max_voice_seconds', v_bundle.max_voice_seconds,
           'allow_strong', f.strong_used < ceil(f.entry_limit * v_bundle.strong_percent / 100.0))
      || public.ai_bundle_usage_json(f.used, f.entry_limit);
END
$$;

-- ── Finish: called once after every reserved try ─────────────

CREATE OR REPLACE FUNCTION public.ai_bundle_finish(
  p_account_id uuid, p_request_id uuid, p_outcome text, p_strong boolean, p_model text,
  p_input_tokens integer, p_output_tokens integer, p_audio_seconds numeric, p_cost_paise numeric,
  p_error_code text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  f record;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('done', 'failed') THEN
    RAISE EXCEPTION 'ai_bundle_finish: outcome must be done or failed' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Costs are added, not replaced: every try is paid for, failures too.
  UPDATE public.ai_bundle_usage
     SET state         = CASE WHEN state = 'done' THEN 'done' ELSE p_outcome END,
         finished_at   = now(),
         strong        = strong OR coalesce(p_strong, false),
         model         = coalesce(p_model, model),
         input_tokens  = input_tokens  + greatest(coalesce(p_input_tokens, 0), 0),
         output_tokens = output_tokens + greatest(coalesce(p_output_tokens, 0), 0),
         audio_seconds = audio_seconds + greatest(coalesce(p_audio_seconds, 0), 0),
         cost_paise    = cost_paise    + greatest(coalesce(p_cost_paise, 0), 0),
         error_code    = CASE WHEN state = 'done' OR p_outcome = 'done' THEN NULL ELSE p_error_code END
   WHERE account_id = p_account_id AND request_id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_bundle_finish: no such entry' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, public.ai_bundle_month(now()));
  RETURN public.ai_bundle_usage_json(f.used, f.entry_limit);
END
$$;

-- ── Super Admin: one month, every company ────────────────────
-- photo + voice = used. cost_paise is everything spent, failures included.
-- Settings have no history, so a past month shows TODAY's seats and limit.

CREATE OR REPLACE FUNCTION public.ai_bundle_admin_usage(p_month date)
RETURNS TABLE (account_id uuid, seats integer, entry_limit bigint, used bigint, photo bigint, voice bigint,
               failed bigint, strong bigint, cost_paise numeric, last_used_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH m AS (SELECT date_trunc('month', p_month::timestamp)::date AS month),
  u AS (
    SELECT x.account_id,
           count(*) FILTER (WHERE x.kind = 'photo' AND (x.state = 'done'
             OR (x.state = 'reserved' AND x.reserved_at > now() - interval '10 minutes'))) AS photo,
           count(*) FILTER (WHERE x.kind = 'voice' AND (x.state = 'done'
             OR (x.state = 'reserved' AND x.reserved_at > now() - interval '10 minutes'))) AS voice,
           count(*) FILTER (WHERE x.state = 'failed') AS failed,
           sum(x.cost_paise) AS cost_paise,
           max(x.reserved_at) AS last_used_at
      FROM public.ai_bundle_usage x, m
     WHERE x.month = m.month
     GROUP BY x.account_id
  ),
  who AS (SELECT b.account_id FROM public.ai_bundle_accounts b UNION SELECT u.account_id FROM u)
  SELECT who.account_id, f.seats, f.entry_limit, f.used,
         coalesce(u.photo, 0), coalesce(u.voice, 0), coalesce(u.failed, 0), f.strong_used,
         coalesce(u.cost_paise, 0), u.last_used_at
    FROM who
    CROSS JOIN m
    CROSS JOIN LATERAL public.ai_bundle_figures(who.account_id, m.month) f
    LEFT JOIN u ON u.account_id = who.account_id
$$;

-- ── Who may call what ────────────────────────────────────────
-- Supabase's default privileges hand EXECUTE on every new function to anon and
-- authenticated by name, so revoking from PUBLIC alone would leave them in.

REVOKE ALL ON FUNCTION public.ai_bundle_month(timestamptz)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_day(timestamptz)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_figures(uuid, date)           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_usage_json(bigint, bigint)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_status()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_reserve(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_finish(uuid, uuid, text, boolean, text, integer, integer, numeric, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_admin_usage(date)             FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.ai_bundle_status()                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_bundle_reserve(uuid, uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_bundle_finish(uuid, uuid, text, boolean, text, integer, integer, numeric, numeric, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_bundle_admin_usage(date)          TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- The answer you should see: 3 | 3 | 4 | 0
SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('smart_selling_compute', 'smart_selling_tick', 'smart_selling_refresh_customer')) AS smart_selling,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND c.relname IN ('ai_bundle_accounts', 'ai_bundle_packs', 'ai_bundle_usage')) AS ai_tables,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('ai_bundle_status', 'ai_bundle_reserve', 'ai_bundle_finish', 'ai_bundle_admin_usage')) AS ai_functions,
  (SELECT count(*) FROM public.ai_bundle_accounts WHERE enabled) AS companies_switched_on;
