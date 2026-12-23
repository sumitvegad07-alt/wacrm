-- ============================================================
-- 2026-12-23 — EXTEND TEMPORARY (20261223120000).
--
-- The founder's design: an expired account sees a locked screen with a button.
-- The customer's admin presses it, confirms their company name, phone and
-- email, and gets 7 more days — ONCE. OZZO can also grant time from the
-- superadmin screen, any number of times.
--
-- Nothing in the database decides access; the app does, in one function
-- (isLockedOut, src/lib/billing/access.ts). What the database must guarantee
-- is narrower, and is all this file tests:
--
--   1. A tenant cannot extend ITSELF. Extra time is how long somebody keeps
--      working without paying, so it is exactly as commercial as the plan, and
--      accounts_update is a ROW policy that cannot restrict which columns
--      change. If this leaks, the product is free.
--   2. ONCE PER PERIOD is enforced here, not only in the route. A second press
--      must be refused by the database even if a bug, a retry or a second tab
--      gets past the route.
--   3. A tenant cannot mint its own extension row either — the row is what the
--      uniqueness rule counts, so being able to insert one is the same hole as
--      being able to write the column.
--   4. Adding extended_until to the guard did not DROP anything the guard
--      already did. The function has been re-stated by five migrations now;
--      writing this one from the original body silently removed the
--      custom_features checks, and only the suite noticed.
--
-- Establishes its own state and inherits nothing.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ACCT_B '''bbbb0000-0000-0000-0000-000000000002'''
\set ADMIN_A '''11110000-0000-0000-0000-000000000001'''

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

DELETE FROM public.subscription_extensions WHERE account_id IN (:ACCT_A, :ACCT_B);
UPDATE public.accounts
   SET extended_until = NULL,
       subscription_status = 'expired',
       subscription_expires_at = '2026-12-01T00:00:00Z'
 WHERE id = :ACCT_A;

-- ── E1-E3: the shape ─────────────────────────────────────────
SELECT qa('E1 accounts.extended_until exists and is nullable',
  (SELECT is_nullable = 'YES' AND data_type = 'timestamp with time zone'
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts'
      AND column_name = 'extended_until'),
  'accounts.extended_until must be a nullable timestamptz');

SELECT qa('E2 the request table records what the customer typed',
  (SELECT count(*) = 3
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'subscription_extensions'
      AND column_name IN ('company_name', 'contact_number', 'contact_email')),
  'company_name, contact_number and contact_email must all exist');

SELECT qa('E3 RLS is on the request table',
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.subscription_extensions'::regclass),
  'subscription_extensions must have RLS enabled');

-- ── E4-E5: OZZO can grant, through the service role ──────────
SET ROLE service_role;
INSERT INTO public.subscription_extensions
  (account_id, company_name, contact_number, contact_email,
   expires_before, status_before, extended_until, source)
VALUES (:ACCT_A, 'Acme Traders', '9876500001', 'admin@acme.test',
        '2026-12-01T00:00:00Z', 'expired', '2026-12-30T00:00:00Z', 'self');
UPDATE public.accounts SET extended_until = '2026-12-30T00:00:00Z' WHERE id = :ACCT_A;
RESET ROLE;

SELECT qa('E4 OZZO can grant extra time through the service role',
  (SELECT extended_until = '2026-12-30T00:00:00Z'::timestamptz
     FROM public.accounts WHERE id = :ACCT_A),
  'the route write path must work');

SELECT qa('E5 the request keeps the details as typed',
  (SELECT company_name = 'Acme Traders' AND contact_number = '9876500001'
      AND contact_email = 'admin@acme.test'
     FROM public.subscription_extensions WHERE account_id = :ACCT_A AND source = 'self'),
  'the contact details the founder collects must be stored verbatim');

-- ── E6-E7: ONCE PER PERIOD ───────────────────────────────────
-- The unique index is partial on source='self', keyed by the expiry date in
-- force when they asked. A second press while still expired is refused.
SELECT qa_refused('E6 a second self-service press in the SAME period is refused by the database',
  'SET ROLE service_role; INSERT INTO public.subscription_extensions
     (account_id, company_name, contact_number, contact_email, expires_before, extended_until, source)
   VALUES (' || quote_literal(:ACCT_A) || ', ''Acme Traders'', ''9876500001'', ''admin@acme.test'',
           ''2026-12-01T00:00:00Z'', ''2027-01-15T00:00:00Z'', ''self'')');

RESET ROLE;

-- The right to ask comes back when OZZO moves the expiry date, i.e. when the
-- customer has actually renewed. Same account, new period, allowed.
SELECT qa_allowed('E7 a press in a NEW period is allowed, because they renewed',
  'SET ROLE service_role; INSERT INTO public.subscription_extensions
     (account_id, company_name, contact_number, contact_email, expires_before, extended_until, source)
   VALUES (' || quote_literal(:ACCT_A) || ', ''Acme Traders'', ''9876500001'', ''admin@acme.test'',
           ''2027-06-01T00:00:00Z'', ''2027-06-08T00:00:00Z'', ''self'')');

RESET ROLE;

-- OZZO's own grants are not limited: the partial index ignores source='ozzo'.
SELECT qa_allowed('E8 OZZO may grant time twice in the same period',
  'SET ROLE service_role; INSERT INTO public.subscription_extensions
     (account_id, company_name, contact_number, contact_email, expires_before, extended_until, source)
   VALUES (' || quote_literal(:ACCT_A) || ', ''Acme Traders'', ''-'', ''-'',
           ''2026-12-01T00:00:00Z'', ''2027-01-20T00:00:00Z'', ''ozzo'')');

RESET ROLE;
SELECT qa_allowed('E9 and a third time, still in the same period',
  'SET ROLE service_role; INSERT INTO public.subscription_extensions
     (account_id, company_name, contact_number, contact_email, expires_before, extended_until, source)
   VALUES (' || quote_literal(:ACCT_A) || ', ''Acme Traders'', ''-'', ''-'',
           ''2026-12-01T00:00:00Z'', ''2027-01-25T00:00:00Z'', ''ozzo'')');

RESET ROLE;

-- ── E10-E13: a tenant cannot extend itself ───────────────────
-- The whole reason extended_until is a guarded column rather than a key in
-- accounts.settings, which every tenant admin may write.
SELECT set_config('test.uid', :ADMIN_A, false);
SET ROLE authenticated;

SELECT qa_refused('E10 a tenant admin cannot extend their own account',
  'UPDATE public.accounts SET extended_until = ''2027-12-31T00:00:00Z''
     WHERE id = ' || quote_literal(:ACCT_A));

SELECT qa_refused('E11 nor clear it to escape the record of having used it',
  'UPDATE public.accounts SET extended_until = NULL
     WHERE id = ' || quote_literal(:ACCT_A));

SELECT qa_refused('E12 extra time hidden inside an innocent-looking update is still refused',
  'UPDATE public.accounts SET name = name, extended_until = ''2027-12-31T00:00:00Z''
     WHERE id = ' || quote_literal(:ACCT_A));

SELECT qa_refused('E13 a tenant cannot mint its own extension row either',
  'INSERT INTO public.subscription_extensions
     (account_id, company_name, contact_number, contact_email, extended_until)
   VALUES (' || quote_literal(:ACCT_A) || ', ''Acme'', ''1'', ''a@b.test'', ''2027-12-31T00:00:00Z'')');

RESET ROLE;

SELECT qa('E14 none of E10-E13 changed the account',
  (SELECT extended_until = '2026-12-30T00:00:00Z'::timestamptz
     FROM public.accounts WHERE id = :ACCT_A),
  'the four refused writes must have changed nothing');

-- ── E15: a tenant may READ its own requests, never another's ──
SELECT set_config('test.uid', :ADMIN_A, false);
SET ROLE authenticated;

SELECT qa('E15 a tenant sees its own extension requests and no one else''s',
  (SELECT count(*) > 0 FROM public.subscription_extensions WHERE account_id = :ACCT_A)
  AND (SELECT count(*) = 0 FROM public.subscription_extensions WHERE account_id = :ACCT_B),
  'the SELECT policy must scope to the caller''s own account');

RESET ROLE;

-- ── E16-E17: the guard still guards everything it used to ────
-- Cheap, and it is the exact failure this migration caused once: re-stating the
-- function from an older body dropped the checks newer migrations had added.
SELECT qa('E16 the guard still watches every commercial column',
  (SELECT prosrc LIKE '%subscription_plan%'
      AND prosrc LIKE '%subscription_status%'
      AND prosrc LIKE '%subscription_expires_at%'
      AND prosrc LIKE '%addon_lines%'
      AND prosrc LIKE '%portal_seats_limit%'
      AND prosrc LIKE '%user_count%'
      AND prosrc LIKE '%addons%'
      AND prosrc LIKE '%custom_features%'
      AND prosrc LIKE '%extended_until%'
     FROM pg_proc WHERE proname = 'guard_account_commercial_columns'),
  'the live guard body is missing a column it used to watch — see the warning in 20261223120000');

SELECT qa('E17 the key-shape check added in 20261127120000 is still there',
  (SELECT prosrc LIKE '%a-z0-9_%'
     FROM pg_proc WHERE proname = 'guard_account_commercial_columns'),
  'the custom-feature key-shape refusal was dropped by a later CREATE OR REPLACE');
