-- ============================================================
-- 2026-12-18 — Multiple Shifts
-- (migration 20261218120000_shift_management.sql)
--
-- Until now every employee in an account was judged against ONE company-wide
-- shift on accounts.settings.tracking_settings, so a night dispatch team read
-- as Late Start and Short Present every single day.
--
-- These scenarios pin the parts that are easy to get wrong and invisible when
-- wrong:
--
--   * the fallback. A tenant who has not switched the feature on, and an
--     employee nobody has assigned, must both resolve to the ACCOUNT shift.
--     Neither is an error, and getting this wrong silently re-judges every
--     existing tenant's whole history.
--   * history freezing. resolve_shift_for is asked about a DATE, so moving
--     somebody to a night shift in December must not re-judge November. This
--     is the entire reason assignments are date-effective instead of being
--     stamped onto a punch record.
--   * the overlap constraint. Two shifts covering one day for one person has
--     no correct answer, so the database refuses it rather than letting the
--     resolver pick arbitrarily by row order.
--   * field-by-field fallback. A NULL in working_days / holiday_list_id /
--     max_extra_minutes_per_day means "inherit", never "zero". A shift with a
--     zero-day week would make every calendar day a weekly off and wipe out
--     every Absent and every leave day in the account.
--   * tenant isolation on both new tables.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT   '''aaaa0000-0000-0000-0000-000000000001'''
\set ACCTB  '''bbbb0000-0000-0000-0000-000000000002'''
\set ADMIN  '''aaaa1111-0000-0000-0000-000000000001'''
\set REP    '''aaaa1111-0000-0000-0000-000000000002'''
\set ADMINB '''bbbb1111-0000-0000-0000-000000000001'''
\set NIGHT  '''98980000-0000-0000-0000-000000000001'''
\set DAYSH  '''98980000-0000-0000-0000-000000000002'''
\set SHIFTB '''98980000-0000-0000-0000-00000000000b'''
\set HLIST  '''98980000-0000-0000-0000-0000000000a1'''

-- ── Clean slate, so the file re-runs ──────────────────────────────────────
DELETE FROM employee_shift_assignments WHERE account_id IN (:ACCT, :ACCTB);
DELETE FROM shifts                     WHERE account_id IN (:ACCT, :ACCTB);
DELETE FROM holidays      WHERE holiday_list_id = :HLIST;
DELETE FROM holiday_lists WHERE id = :HLIST;
UPDATE profiles SET holiday_list_id = NULL WHERE account_id = :ACCT;
UPDATE accounts
   SET settings = settings - 'tracking_settings',
       module_settings = COALESCE(module_settings, '{}'::jsonb) - 'multi_shift'
 WHERE id = :ACCT;

-- ── Fixtures ──────────────────────────────────────────────────────────────
-- A company shift that is NOT the built-in default, so a test asserting the
-- fallback cannot pass by accidentally matching DEFAULT_TRACKING.
UPDATE accounts SET settings = jsonb_set(
  settings, '{tracking_settings}',
  '{"start_time":"09:30","end_time":"18:30","grace_minutes":10,
    "interval_minutes":10,"working_days":[1,2,3,4,5,6],
    "max_extra_minutes_per_day":180}'::jsonb, true)
 WHERE id = :ACCT;

INSERT INTO holiday_lists(id, account_id, name) VALUES (:HLIST, :ACCT, 'QA List 98');
UPDATE profiles SET holiday_list_id = :HLIST WHERE id = :REP;

INSERT INTO shifts(id, account_id, name, start_time, end_time, break_minutes,
                   grace_minutes, working_days, holiday_list_id,
                   max_extra_minutes_per_day)
VALUES
 (:NIGHT, :ACCT, 'Night Dispatch 98', '00:00', '06:00', 0, 15,
  '{2,3,4,5,6,0}'::smallint[], :HLIST, 240),
 -- Every optional column left NULL on purpose: this row is what proves
 -- "NULL means inherit", not "NULL means zero".
 (:DAYSH, :ACCT, 'Day Sales 98', '09:00', '18:00', 60, 15, NULL, NULL, NULL);

-- ── S1-S2: the fallback, which is every tenant until they opt in ─────────
SELECT qa('S1 multi_shift off resolves to the account shift',
  (SELECT start_time FROM resolve_shift_for(:ACCT, :REP, DATE '2026-12-18')) = '09:30');

-- Assigned, but the feature is still off. The assignment must be ignored
-- entirely: switching the module on is what activates it, not the row.
INSERT INTO employee_shift_assignments(account_id, profile_id, shift_id, effective_from)
VALUES (:ACCT, :REP, :NIGHT, DATE '2026-12-01');

SELECT qa('S2 an assignment is ignored while multi_shift is off',
  (SELECT shift_id FROM resolve_shift_for(:ACCT, :REP, DATE '2026-12-18')) IS NULL);

-- ── Switch the feature on ────────────────────────────────────────────────
UPDATE accounts
   SET module_settings = COALESCE(module_settings, '{}'::jsonb) || '{"multi_shift":true}'::jsonb
 WHERE id = :ACCT;

-- ── S3-S5: resolution ────────────────────────────────────────────────────
SELECT qa('S3 an assigned shift wins once multi_shift is on',
  (SELECT start_time FROM resolve_shift_for(:ACCT, :REP, DATE '2026-12-18')) = '00:00');

SELECT qa('S4 a date BEFORE effective_from falls back to the account shift',
  (SELECT start_time FROM resolve_shift_for(:ACCT, :REP, DATE '2026-11-30')) = '09:30');

-- An employee nobody has assigned is an ordinary case, not an error. If this
-- raised, one unassigned employee would break the whole attendance page.
SELECT qa('S5 an unassigned employee falls back without raising',
  (SELECT shift_id FROM resolve_shift_for(:ACCT, :ADMIN, DATE '2026-12-18')) IS NULL);

-- ── S6-S7: history freezes ───────────────────────────────────────────────
-- Close the night row and move the rep to the day shift from 1 Jan. November
-- and December must keep reading as they did.
UPDATE employee_shift_assignments
   SET effective_to = DATE '2026-12-31'
 WHERE profile_id = :REP AND effective_to IS NULL;
INSERT INTO employee_shift_assignments(account_id, profile_id, shift_id, effective_from)
VALUES (:ACCT, :REP, :DAYSH, DATE '2027-01-01');

SELECT qa('S6 December is still judged against the shift it was on',
  (SELECT start_time FROM resolve_shift_for(:ACCT, :REP, DATE '2026-12-18')) = '00:00');

SELECT qa('S7 January is judged against the new shift',
  (SELECT start_time FROM resolve_shift_for(:ACCT, :REP, DATE '2027-01-15')) = '09:00');

SELECT qa('S8 both assignment boundaries are inclusive',
  (SELECT start_time FROM resolve_shift_for(:ACCT, :REP, DATE '2026-12-31')) = '00:00'
  AND (SELECT start_time FROM resolve_shift_for(:ACCT, :REP, DATE '2027-01-01')) = '09:00');

-- ── S9-S11: NULL means inherit, never zero ───────────────────────────────
SELECT qa('S9 a NULL working_days inherits the account week',
  (SELECT working_days FROM resolve_shift_for(:ACCT, :REP, DATE '2027-01-15'))
    = '{1,2,3,4,5,6}'::smallint[]);

SELECT qa('S10 a NULL holiday_list_id inherits the employee list',
  (SELECT holiday_list_id FROM resolve_shift_for(:ACCT, :REP, DATE '2027-01-15')) = :HLIST);

SELECT qa('S11 a NULL cap inherits the account cap',
  (SELECT max_extra_minutes_per_day FROM resolve_shift_for(:ACCT, :REP, DATE '2027-01-15')) = 180);

SELECT qa('S12 a shift that sets working_days uses its own',
  (SELECT working_days FROM resolve_shift_for(:ACCT, :REP, DATE '2026-12-18'))
    = '{0,2,3,4,5,6}'::smallint[]);

-- NOTE ON %L: every format() here quotes its arguments with %L, never %s. The
-- psql variables above carry their OWN quotes ('''...'''), so %s drops them and
-- emits a BARE uuid -- which Postgres reads as a column name and rejects with
-- "column aaaa0000 does not exist". That error is itself a refusal, so with %s
-- every qa_refused scenario below passed while testing nothing at all: S13,
-- S14, S16, S17, S18, S19 and S24 would all have passed with no constraint on
-- the table. Only S15 and S21 -- the two qa_allowed cases -- failed and gave
-- the mistake away. Caught 2026-12-18 on the run that first applied the
-- migration.

-- ── S13-S15: the overlap constraint ──────────────────────────────────────
-- Two shifts covering one day for one person has no correct answer, so it must
-- be impossible rather than resolved arbitrarily by row order.
SELECT qa_refused('S13 an overlapping assignment is refused', format(
  'INSERT INTO employee_shift_assignments(account_id, profile_id, shift_id, effective_from, effective_to)
     VALUES (%L, %L, %L, DATE ''2026-12-15'', DATE ''2026-12-20'')', :ACCT, :REP, :DAYSH));

SELECT qa_refused('S14 a second open-ended assignment is refused', format(
  'INSERT INTO employee_shift_assignments(account_id, profile_id, shift_id, effective_from)
     VALUES (%L, %L, %L, DATE ''2027-06-01'')', :ACCT, :REP, :NIGHT));

SELECT qa_allowed('S15 a non-overlapping historical assignment is allowed', format(
  'INSERT INTO employee_shift_assignments(account_id, profile_id, shift_id, effective_from, effective_to)
     VALUES (%L, %L, %L, DATE ''2026-01-01'', DATE ''2026-10-31'')', :ACCT, :ADMIN, :DAYSH));

SELECT qa_refused('S16 effective_to before effective_from is refused', format(
  'INSERT INTO employee_shift_assignments(account_id, profile_id, shift_id, effective_from, effective_to)
     VALUES (%L, %L, %L, DATE ''2027-03-01'', DATE ''2027-02-01'')', :ACCT, :ADMINB, :DAYSH));

-- ── S17-S19: column validation ───────────────────────────────────────────
SELECT qa_refused('S17 a malformed start_time is refused', format(
  'INSERT INTO shifts(account_id, name, start_time, end_time)
     VALUES (%L, ''Bad 98'', ''25:00'', ''06:00'')', :ACCT));

SELECT qa_refused('S18 an out-of-range weekday is refused', format(
  'INSERT INTO shifts(account_id, name, start_time, end_time, working_days)
     VALUES (%L, ''Bad Days 98'', ''09:00'', ''18:00'', ''{1,2,9}''::smallint[])', :ACCT));

SELECT qa_refused('S19 an empty working_days array is refused', format(
  'INSERT INTO shifts(account_id, name, start_time, end_time, working_days)
     VALUES (%L, ''Empty Days 98'', ''09:00'', ''18:00'', ''{}''::smallint[])', :ACCT));

SELECT qa_refused('S20 two shifts with the same name in one account are refused', format(
  'INSERT INTO shifts(account_id, name, start_time, end_time)
     VALUES (%L, ''Night Dispatch 98'', ''01:00'', ''07:00'')', :ACCT));

-- ── S21: a midnight-crossing shift is VALID ──────────────────────────────
-- The founder's own example is 00:00-06:00. Nothing may treat end <= start as
-- a validation failure.
SELECT qa_allowed('S21 a shift whose end precedes its start is allowed', format(
  'INSERT INTO shifts(account_id, name, start_time, end_time)
     VALUES (%L, ''Wrap 98'', ''22:00'', ''06:00'')', :ACCT));

-- ── S22-S23: tenant isolation ────────────────────────────────────────────
INSERT INTO shifts(id, account_id, name, start_time, end_time)
VALUES (:SHIFTB, :ACCTB, 'Tenant B Shift 98', '08:00', '17:00');

SELECT qa('S22 resolve_shift_for will not read another tenant''s shift',
  (SELECT shift_id FROM resolve_shift_for(:ACCT, :ADMINB, DATE '2026-12-18')) IS NULL);

SELECT qa_refused('S23 an assignment across tenants is refused', format(
  'INSERT INTO employee_shift_assignments(account_id, profile_id, shift_id, effective_from)
     VALUES (%L, %L, %L, DATE ''2026-12-01'')', :ACCT, :REP, :SHIFTB));

-- ── S24: RLS is actually on ──────────────────────────────────────────────
SELECT qa('S24 RLS is enabled on both new tables',
  (SELECT bool_and(relrowsecurity) FROM pg_class
    WHERE relname IN ('shifts', 'employee_shift_assignments')));

-- ── Restore tenant A, so a file added after this one sees the fixture ─────
-- This file is last in the runner today, but the run order is load-bearing and
-- the next person to append a file must not inherit multi_shift switched on and
-- a rewritten tracking_settings.
UPDATE accounts
   SET settings = settings - 'tracking_settings',
       module_settings = COALESCE(module_settings, '{}'::jsonb) - 'multi_shift'
 WHERE id = :ACCT;
UPDATE profiles SET holiday_list_id = NULL WHERE account_id = :ACCT;
