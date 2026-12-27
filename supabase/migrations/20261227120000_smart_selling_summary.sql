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

NOTIFY pgrst, 'reload schema';
