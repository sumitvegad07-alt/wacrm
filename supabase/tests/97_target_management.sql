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
