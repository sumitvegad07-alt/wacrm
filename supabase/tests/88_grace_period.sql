-- ============================================================
-- 2026-12-23 — subscription grace period (20261223120000).
--
-- The founder's rule: a PAYING account (status Active) keeps working for 7 days
-- past its expiry date; a TRIAL gets none. The 7 is policy and lives in
-- src/lib/billing/access.ts, so the column here is an OVERRIDE and NULL means
-- "the standard".
--
-- Nothing in the database decides access — the app does, in one function. What
-- the database must guarantee is narrower and is all this file tests:
--
--   1. A tenant admin cannot extend their OWN grace. Grace is how long somebody
--      keeps working without paying, so it is exactly as commercial as the plan
--      and the seat count, and accounts_update is a ROW policy that cannot
--      restrict which columns change.
--   2. A nonsense allowance cannot be stored. 700 days is a free account and a
--      plausible typo for 7.
--   3. Adding grace to the guard did not DROP anything the guard already did.
--      The function has been re-stated by five migrations now; writing this one
--      from the original body silently removed the custom_features checks, and
--      only the suite noticed. 88_custom_features.sql is the real proof of
--      that, and M-regress below is the cheap reminder that it can happen.
--
-- Establishes its own state and inherits nothing.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN_A '''11110000-0000-0000-0000-000000000001'''

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

UPDATE public.accounts
   SET grace_days = NULL, grace_reason = NULL, subscription_status = 'active'
 WHERE id = :ACCT_A;

-- ── G1-G3: the columns ───────────────────────────────────────
SELECT qa('G1 grace_days exists and is nullable, because NULL means the standard',
  (SELECT is_nullable = 'YES' AND data_type = 'smallint'
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts'
      AND column_name = 'grace_days'),
  'accounts.grace_days must be a nullable smallint — NULL is "use the policy"');

SELECT qa('G2 grace_reason exists, so an override can say why',
  (SELECT count(*) = 1
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts'
      AND column_name = 'grace_reason'),
  'accounts.grace_reason must exist');

SELECT qa('G3 the audit stamps exist',
  (SELECT count(*) = 2
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts'
      AND column_name IN ('grace_set_at', 'grace_set_by')),
  'grace_set_at and grace_set_by must both exist');

-- ── G4-G5: OZZO can set it, nonsense cannot be stored ────────
SET ROLE service_role;
UPDATE public.accounts
   SET grace_days = 14, grace_reason = 'Cheque in transit, confirmed on call'
 WHERE id = :ACCT_A;
RESET ROLE;

SELECT qa('G4 OZZO can set a grace override through the service role',
  (SELECT grace_days = 14 FROM public.accounts WHERE id = :ACCT_A),
  'the superadmin write path must work');

SELECT qa_refused('G5 an allowance beyond the 90-day ceiling is refused',
  'SET ROLE service_role; UPDATE public.accounts SET grace_days = 700
     WHERE id = ' || quote_literal(:ACCT_A));

SELECT qa_refused('G6 a negative allowance is refused',
  'SET ROLE service_role; UPDATE public.accounts SET grace_days = -1
     WHERE id = ' || quote_literal(:ACCT_A));

RESET ROLE;

-- ── G7-G9: a tenant cannot extend their own grace ────────────
-- The whole reason grace is a guarded column rather than a key in
-- accounts.settings, which every tenant admin may write.
SELECT set_config('test.uid', :ADMIN_A, false);
SET ROLE authenticated;

SELECT qa_refused('G7 a tenant admin cannot extend their own grace period',
  'UPDATE public.accounts SET grace_days = 90
     WHERE id = ' || quote_literal(:ACCT_A));

SELECT qa_refused('G8 a tenant admin cannot rewrite the reason either',
  'UPDATE public.accounts SET grace_reason = ''because I said so''
     WHERE id = ' || quote_literal(:ACCT_A));

SELECT qa_refused('G9 grace hidden inside an innocent-looking update is still refused',
  'UPDATE public.accounts SET name = name, grace_days = 60
     WHERE id = ' || quote_literal(:ACCT_A));

RESET ROLE;

SELECT qa('G10 none of G7-G9 changed the allowance',
  (SELECT grace_days = 14 AND grace_reason = 'Cheque in transit, confirmed on call'
     FROM public.accounts WHERE id = :ACCT_A),
  'the three refused writes must have changed nothing');

-- ── G11: clearing it puts the account back on the policy ─────
SET ROLE service_role;
UPDATE public.accounts SET grace_days = NULL, grace_reason = NULL WHERE id = :ACCT_A;
RESET ROLE;

SELECT qa('G11 the override can be cleared back to the standard',
  (SELECT grace_days IS NULL AND grace_reason IS NULL
     FROM public.accounts WHERE id = :ACCT_A),
  'blank must be storable, since blank is how an account rejoins the policy');

-- ── G-regress: the guard still guards everything it used to ──
-- Cheap, and it is the exact failure this migration caused once: re-stating the
-- function from an older body dropped the checks newer migrations had added.
SELECT qa('G12 the guard still watches every commercial column',
  (SELECT prosrc LIKE '%subscription_plan%'
      AND prosrc LIKE '%subscription_status%'
      AND prosrc LIKE '%subscription_expires_at%'
      AND prosrc LIKE '%addon_lines%'
      AND prosrc LIKE '%portal_seats_limit%'
      AND prosrc LIKE '%user_count%'
      AND prosrc LIKE '%addons%'
      AND prosrc LIKE '%custom_features%'
      AND prosrc LIKE '%grace_days%'
      AND prosrc LIKE '%grace_reason%'
     FROM pg_proc
    WHERE proname = 'guard_account_commercial_columns'),
  'the live guard body is missing a column it used to watch — see the warning in 20261223120000');

SELECT qa('G13 the key-shape check added in 20261127120000 is still there',
  (SELECT prosrc LIKE '%a-z0-9_%'
     FROM pg_proc WHERE proname = 'guard_account_commercial_columns'),
  'the custom-feature key-shape refusal was dropped by a later CREATE OR REPLACE');
