-- ============================================================
-- Target Management: a target may only measure what the reports can.
--
-- The guard that matters: a typo in measure_key must FAIL LOUDLY. Without it a
-- target reads 0 for ever, which looks exactly like an employee missing their
-- number -- the worst possible failure for this feature.
--
-- Every format() below quotes with %L, never %s. The psql variables carry their
-- own quotes, so %s emits a BARE uuid, Postgres rejects it as an unknown
-- column, and that error is itself a refusal -- so every qa_refused would pass
-- while asserting nothing. That exact mistake hid seven dead scenarios in
-- 98_shift_management.sql on 2026-12-18.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT   '''aaaa0000-0000-0000-0000-000000000001'''
\set ACCTB  '''bbbb0000-0000-0000-0000-000000000002'''
\set ADMIN  '''aaaa1111-0000-0000-0000-000000000001'''
\set REP    '''aaaa1111-0000-0000-0000-000000000002'''
\set ADMINB '''bbbb1111-0000-0000-0000-000000000001'''

DELETE FROM target_achievements WHERE account_id IN (:ACCT, :ACCTB);
DELETE FROM targets WHERE account_id IN (:ACCT, :ACCTB);

-- A measure and a filter that genuinely exist on the order module, so the
-- happy path is not asserting against something invented for the test.
\set MEASURE '''order_count'''
\set FILTERKEY '''product_category'''

-- ── S1-S2: period bounds are real boundaries, in the account's zone ─────────
SELECT qa('S1 a month period ends on the last day of that month',
  (SELECT period_end FROM target_period_bounds(:ACCT, 'month', DATE '2026-02-10'))
    = DATE '2026-02-28');

SELECT qa('S2 a quarter spans exactly three months',
  (SELECT period_start FROM target_period_bounds(:ACCT, 'quarter', DATE '2026-05-20'))
    = DATE '2026-04-01'
  AND (SELECT period_end FROM target_period_bounds(:ACCT, 'quarter', DATE '2026-05-20'))
    = DATE '2026-06-30');

SELECT qa('S3 a year spans the whole calendar year',
  (SELECT period_start FROM target_period_bounds(:ACCT, 'year', DATE '2026-07-04'))
    = DATE '2026-01-01'
  AND (SELECT period_end FROM target_period_bounds(:ACCT, 'year', DATE '2026-07-04'))
    = DATE '2026-12-31');

-- 2028 is a leap year. A hand-typed "28 Feb" would be wrong one year in four.
SELECT qa('S4 February in a leap year ends on the 29th',
  (SELECT period_end FROM target_period_bounds(:ACCT, 'month', DATE '2028-02-01'))
    = DATE '2028-02-29');

-- ── S5: a real target saves ────────────────────────────────────────────────
SELECT qa_allowed('S5 a target naming a real measure is accepted', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''Orders'', %L, ''month'',
             DATE ''2026-12-01'', DATE ''2026-12-31'', 50)',
  :ACCT, :MEASURE, :REP));

-- ── S6-S7: THE GUARD. A measure or filter the reports do not have is refused.
SELECT qa_refused('S6 a target naming an unknown measure is refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', ''not_a_real_measure'', ''Bad'', %L, ''month'',
             DATE ''2026-12-01'', DATE ''2026-12-31'', 10)',
  :ACCT, :REP));

SELECT qa_refused('S7 a target narrowed by an unknown filter is refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, filters, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''{"not_a_real_filter":"x"}''::jsonb, ''Bad'', %L, ''month'',
             DATE ''2026-11-01'', DATE ''2026-11-30'', 10)',
  :ACCT, :MEASURE, :REP));

-- ── S8-S9: user and date_range may never be STORED ─────────────────────────
-- Both are injected when the target is read. Storing either lets a target
-- contradict its own period and report a number for the wrong month or the
-- wrong person.
SELECT qa_refused('S8 storing a date_range filter is refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, filters, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''{"date_range":{"start_date":"2026-01-01"}}''::jsonb,
             ''Bad'', %L, ''month'', DATE ''2026-10-01'', DATE ''2026-10-31'', 10)',
  :ACCT, :MEASURE, :REP));

SELECT qa_refused('S9 storing a user filter is refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, filters, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''{"user":"someone"}''::jsonb,
             ''Bad'', %L, ''month'', DATE ''2026-09-01'', DATE ''2026-09-30'', 10)',
  :ACCT, :MEASURE, :REP));

-- ── S10-S11: value and period sanity ───────────────────────────────────────
SELECT qa_refused('S10 a zero or negative target is refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''Zero'', %L, ''month'',
             DATE ''2026-08-01'', DATE ''2026-08-31'', 0)',
  :ACCT, :MEASURE, :REP));

SELECT qa_refused('S11 a period that ends before it starts is refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''Backwards'', %L, ''month'',
             DATE ''2026-07-31'', DATE ''2026-07-01'', 10)',
  :ACCT, :MEASURE, :REP));

-- ── S12-S13: the uniqueness rule, and what it deliberately allows ──────────
SELECT qa_refused('S12 the same measure twice for one person in one period is refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''Orders again'', %L, ''month'',
             DATE ''2026-12-01'', DATE ''2026-12-31'', 80)',
  :ACCT, :MEASURE, :REP));

-- Two category targets in one month is the headline use case, so the filter
-- payload has to be part of the key rather than just the measure.
SELECT qa_allowed('S13 the same measure with a DIFFERENT filter is allowed', format(
  'INSERT INTO targets(account_id, report_module, measure_key, filters, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, format(''{"%%s":"Beverages"}'', %L)::jsonb,
             ''Orders - Beverages'', %L, ''month'',
             DATE ''2026-12-01'', DATE ''2026-12-31'', 20)',
  :ACCT, :MEASURE, :FILTERKEY, :REP));

-- ── S14: tenant isolation ──────────────────────────────────────────────────
SELECT qa_refused('S14 a target cannot name an employee from another tenant', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''order'', %L, ''Cross tenant'', %L, ''month'',
             DATE ''2026-06-01'', DATE ''2026-06-30'', 10)',
  :ACCT, :MEASURE, :ADMINB));

-- ── S15: RLS is on ─────────────────────────────────────────────────────────
SELECT qa('S15 RLS is enabled on both target tables',
  (SELECT bool_and(relrowsecurity) FROM pg_class
    WHERE relname IN ('targets', 'target_achievements')));

-- Leave the fixture as it was found.
DELETE FROM target_achievements WHERE account_id IN (:ACCT, :ACCTB);
DELETE FROM targets WHERE account_id IN (:ACCT, :ACCTB);

-- ── S16-S17: `sales` inherits the order module's measures ──────────────────
-- sales defines two dimensions and NO measures: it reads orders and borrows
-- every order measure. Verified against production by calling execute_report
-- with p_module='sales' and p_measures=['net_amount'], which returns a row.
-- Without report_module_parent() the trigger would refuse every sales target
-- for a measure the reports accept -- and sales (delivered/dispatched) is half
-- of what the founder asked targets to cover.
SELECT qa_allowed('S16 a sales target may use an order measure', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''sales'', ''net_amount'', ''Delivered value'', %L, ''month'',
             DATE ''2026-05-01'', DATE ''2026-05-31'', 100000)',
  :ACCT, :REP));

-- Inheritance must not become a hole: a measure that exists NOWHERE is still
-- refused for sales.
SELECT qa_refused('S17 a sales target with a nonsense measure is still refused', format(
  'INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                       period_type, period_start, period_end, target_value)
     VALUES (%L, ''sales'', ''not_a_real_measure'', ''Bad'', %L, ''month'',
             DATE ''2026-04-01'', DATE ''2026-04-30'', 10)',
  :ACCT, :REP));

DELETE FROM target_achievements WHERE account_id IN (:ACCT, :ACCTB);
DELETE FROM targets WHERE account_id IN (:ACCT, :ACCTB);

-- ── S18: the DEFAULT anchor path actually runs ──────────────────────────────
-- Every scenario above passes an explicit date, and coalesce short-circuits,
-- so none of them ever reaches the "today in the account's timezone" branch.
-- That branch called a function name that did not exist, and because plpgsql
-- resolves names only when the line RUNS, the migration applied cleanly and
-- all four period tests passed while the default path was broken. This
-- scenario is the one that touches it.
SELECT qa('S18 period bounds work with no anchor, using the account timezone',
  (SELECT count(*) FROM target_period_bounds(:ACCT, 'month')) = 1
  AND (SELECT period_start <= period_end FROM target_period_bounds(:ACCT, 'month')));

-- An unknown period type must be refused, not silently return no rows.
SELECT qa_refused('S19 an unknown period type is refused', format(
  'SELECT * FROM target_period_bounds(%L, ''fortnight'')', :ACCT));

-- ── S20-S24: the REPORT, not just the number ───────────────────────────────
-- Everything above tests target_achieved() and the measure guard. None of it
-- calls execute_report for p_module = 'target', and that gap is exactly what
-- shipped broken on 22 December 2026: the engine was taught the module's base
-- table and not its registry list, so /reports/targets said "No records found"
-- while Target Management listed the same targets on the next screen along.
--
-- A unit test could not have caught it. The engine's live body is not in any
-- repo file -- five modules splice themselves into it -- so the only honest
-- check is to read the function out of the running database and run it.

-- S20 is the direct regression test, phrased as the invariant rather than as
-- the one missing line: EVERY branch of the module switch must set BOTH
-- variables. Setting only v_base_table makes the engine read the right table
-- and then find no columns for it, because dimensions, measures, filters and
-- joins are each looked up with `module_name = ANY(v_registry_modules)`.
-- Counting the two assignments catches the sixth module to be spliced in as
-- well as the fifth.
SELECT qa('S20 every module branch sets BOTH v_base_table and v_registry_modules',
  (SELECT (length(def) - length(replace(def, 'v_base_table := ', '')))
          / length('v_base_table := ')
       = (length(def) - length(replace(def, 'v_registry_modules := ', '')))
          / length('v_registry_modules := ')
     FROM (SELECT pg_get_functiondef(p.oid) AS def
             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = 'execute_report'
            ORDER BY p.pronargs DESC LIMIT 1) f));

SELECT qa('S20b the engine resolves the target registry by name',
  (SELECT position('v_registry_modules := ARRAY[''target'']' in pg_get_functiondef(p.oid)) > 0
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'execute_report'
    ORDER BY p.pronargs DESC LIMIT 1));

INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                    period_type, period_start, period_end, target_value)
VALUES (:ACCT, 'order', 'order_count', 'Report shape', :REP, 'month',
        DATE '2026-05-01', DATE '2026-05-31', 12);

-- S21: the failure as the user met it. record_count is the engine's fallback
-- when NOTHING resolved: it is the right number of rows under a column the
-- report never asked for and cannot render, which is why the screen was empty
-- with no error anywhere.
SELECT qa('S21 the target report returns its columns, not the record_count fallback',
  (SELECT r->0 ? 'employee' AND r->0 ? 'target_value' AND NOT (r->0 ? 'record_count')
     FROM (SELECT execute_report(:ACCT, 'target',
                                 ARRAY['employee'], ARRAY['target_value']) AS r) q));

-- S22 is the half that would have outlived the empty screen. The filter loop
-- is the same loop, so with no registry list no filter was applied either: the
-- moment the columns resolved, the report would have printed EVERY target the
-- account has ever set under whatever period the user picked. A report that
-- shows nothing is noticed; one that quietly shows the wrong year's targets is
-- believed.
SELECT qa('S22 date_range excludes a target whose period falls outside it',
  (SELECT jsonb_array_length(execute_report(:ACCT, 'target',
            ARRAY['employee'], ARRAY['target_value'],
            jsonb_build_object('date_range',
              jsonb_build_object('start_date', '2026-05-01', 'end_date', '2026-05-31')))) = 1)
  AND
  (SELECT jsonb_array_length(execute_report(:ACCT, 'target',
            ARRAY['employee'], ARRAY['target_value'],
            jsonb_build_object('date_range',
              jsonb_build_object('start_date', '2020-01-01', 'end_date', '2020-01-31')))) = 0));

SELECT qa('S23 period_type filters the target report',
  (SELECT jsonb_array_length(execute_report(:ACCT, 'target',
            ARRAY['employee'], ARRAY['target_value'],
            jsonb_build_object('period_type', 'year'))) = 0));

-- S24: one tenant's targets must never appear in another's report. The engine
-- appends `base.account_id = $1` for every module, but `targets` is new and
-- the clause is added from the module switch's neighbourhood, so this asserts
-- it rather than assuming it.
INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                    period_type, period_start, period_end, target_value)
VALUES (:ACCTB, 'order', 'order_count', 'Other tenant', :ADMINB, 'month',
        DATE '2026-05-01', DATE '2026-05-31', 99);

SELECT qa('S24 the target report never shows another tenant''s targets',
  (SELECT count(*) = 0
     FROM jsonb_array_elements(
            execute_report(:ACCT, 'target', ARRAY['target'], ARRAY['target_value'])) e
    WHERE e->>'target' = 'Other tenant'));

DELETE FROM target_achievements WHERE account_id IN (:ACCT, :ACCTB);
DELETE FROM targets WHERE account_id IN (:ACCT, :ACCTB);

-- ── S25: the repair path, on the state production was actually in ──────────
-- S20-S24 above all run against a database built from CORRECTED migrations,
-- where 20261222120000 already writes both lines. So they never exercise the
-- repair in 20261223120000 at all -- and that repair was REFUSED by its own
-- guard the first time it met production.
--
-- The reason was line endings. Splice migrations are pasted into the Supabase
-- SQL editor from a Windows checkout, so the text they add arrives with CRLF
-- while the function around it has LF. Production held 272 line feeds and 16
-- carriage returns, all on pasted blocks. An anchor written with \n matched
-- nothing.
--
-- This rebuilds that exact state -- the half-patch, with CRLF -- and asserts
-- the repair copes. It fails on an anchor that is not ending-agnostic, which
-- is what the first version was.
do $do$
declare
  v_def  text;
  v_half text := E'  ELSIF p_module = ''target'' THEN\n    v_base_table := ''targets'';\n    v_registry_modules := ARRAY[''target''];';
  v_crlf text := E'  ELSIF p_module = ''target'' THEN\r\n    v_base_table := ''targets'';';
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname='public' and p.proname='execute_report'
   order by p.pronargs desc limit 1;

  if position(v_half in v_def) = 0 then
    raise exception 'S25 setup: the target branch is not in the expected shape';
  end if;

  -- Put the database back into production's broken state.
  execute replace(v_def, v_half, v_crlf);
end
$do$;

SELECT qa('S25a setup really did break it — the registry line is gone',
  (SELECT position('v_registry_modules := ARRAY[''target'']' in pg_get_functiondef(p.oid)) = 0
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname='public' AND p.proname='execute_report'
    ORDER BY p.pronargs DESC LIMIT 1));

SELECT qa('S25b setup really did introduce the CRLF that refused the patch',
  (SELECT position(E'\r' in pg_get_functiondef(p.oid)) > 0
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname='public' AND p.proname='execute_report'
    ORDER BY p.pronargs DESC LIMIT 1));

-- And the failure as the user met it: the report answers record_count again.
SELECT qa('S25c broken again, exactly as production was',
  (SELECT execute_report(:ACCT, 'target', ARRAY['employee'], ARRAY['target_value'])->0 ? 'record_count'));

-- Run the REAL migration file, not a copy of its logic: a copy would pass
-- while the shipped file still refused.
-- \ir, not \i: \i resolves against psql's working directory, so the suite
-- would pass or fail depending on where it was launched from.
\ir ../migrations/20261223120000_target_report_registry_modules.sql

SELECT qa('S25d the repair finished the patch despite the CRLF',
  (SELECT position('v_registry_modules := ARRAY[''target'']' in pg_get_functiondef(p.oid)) > 0
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname='public' AND p.proname='execute_report'
    ORDER BY p.pronargs DESC LIMIT 1));

SELECT qa('S25e and left no carriage returns for the next splice to trip on',
  (SELECT position(E'\r' in pg_get_functiondef(p.oid)) = 0
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname='public' AND p.proname='execute_report'
    ORDER BY p.pronargs DESC LIMIT 1));

INSERT INTO targets(account_id, report_module, measure_key, label, employee_id,
                    period_type, period_start, period_end, target_value)
VALUES (:ACCT, 'order', 'order_count', 'After repair', :REP, 'month',
        DATE '2026-05-01', DATE '2026-05-31', 9);

SELECT qa('S25f and the report works again, end to end',
  (SELECT r->0 ? 'employee' AND r->0 ? 'target_value' AND NOT (r->0 ? 'record_count')
     FROM (SELECT execute_report(:ACCT, 'target',
                                 ARRAY['employee'], ARRAY['target_value']) AS r) q));

DELETE FROM target_achievements WHERE account_id IN (:ACCT, :ACCTB);
DELETE FROM targets WHERE account_id IN (:ACCT, :ACCTB);
