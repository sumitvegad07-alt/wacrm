-- ============================================================
-- 2026-11-30 — per-distributor DMS rights. Phase 1 Task 1.
--
-- Reuses the tree 70_portal_visibility.sql builds and creates NO contacts, so
-- it owns no phone block and cannot collide with 71's 6400000xxx range.
--
--   Tenant A                              Tenant B
--     DIST_A1  (login PORTAL_U_A1)          DIST_B1 (login PORTAL_U_B1)
--     DIST_A2  (login PORTAL_U_A2)
--
-- X1-X3 measure the BACKFILL, which has already run by the time this file
-- executes (it is in the migration). X4 onward set rights explicitly as the
-- admin and then read them back as the distributor.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN_A '''11110000-0000-0000-0000-000000000001'''
\set PORTAL_U_A1 '''00000000-0000-0000-0000-00000000a001'''
\set DIST_A1 '''cc000000-0000-0000-0000-0000000000a1'''
\set DIST_A2 '''cc000000-0000-0000-0000-0000000000a2'''

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('X0 the tree from 70 is still here, so X1-X12 measure something',
  (SELECT count(*) FROM public.contacts WHERE id IN (:DIST_A1, :DIST_A2)) = 2
  AND (SELECT portal_user_id FROM public.contacts WHERE id = :DIST_A1) = :PORTAL_U_A1::uuid,
  '70_portal_visibility must run before this file');

-- ── The backfill ─────────────────────────────────────────────
-- THE ORDER PROBLEM, AND WHY \ir IS HERE. The runner applies every migration
-- BEFORE it runs a single scenario file, so by the time the migration's UPDATE
-- executed, 70_portal_visibility had not yet created DIST_A1 — the backfill
-- never saw it, and asserting on its outcome here would only be reading the
-- column DEFAULT.
--
-- So the pre-state is built on purpose and the REAL migration is re-executed
-- from the REAL file. It is idempotent by construction (ADD COLUMN IF NOT
-- EXISTS, CREATE OR REPLACE, and an UPDATE whose WHERE is `dms_rights = '{}'`),
-- and \ir resolves relative to THIS file rather than to psql's working
-- directory, so it does not depend on where the runner was invoked.
--
-- Re-running the shipped file is the point: a copy of the UPDATE pasted in here
-- would pass while the migration itself was wrong.
RESET ROLE;
-- Snapshot every OTHER login contact (tenant B's DIST_B1, 70's stockist, ...) so the
-- re-executed backfill below cannot leave them holding rights they did not have.
-- Restored at the end of this file; later files assert on DIST_B1.
DROP TABLE IF EXISTS pg_temp.dms_rights_snapshot;
CREATE TEMP TABLE dms_rights_snapshot AS
  SELECT id, dms_rights FROM public.contacts
   WHERE portal_user_id IS NOT NULL AND id NOT IN (:DIST_A1, :DIST_A2);
SELECT quote_literal(settings::text) AS orig_settings FROM public.accounts WHERE id = :ACCT_A \gset
UPDATE public.contacts SET dms_rights = '{}'::jsonb WHERE id IN (:DIST_A1, :DIST_A2);
\ir ../migrations/20261130120000_dms_rights.sql
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('X1 a contact that already had a portal login holds all eight rights',
  (SELECT count(*) FROM public.contacts c, jsonb_each(c.dms_rights)
    WHERE c.id = :DIST_A1) = 8,
  'the backfill must not leave a live distributor with nothing');

SELECT qa('X2 and every one of them is true',
  (SELECT bool_and(value = 'true'::jsonb)
     FROM public.contacts c, jsonb_each(c.dms_rights)
    WHERE c.id = :DIST_A1),
  'a distributor can already dispatch and take payments today');

SELECT qa('X3 no contact without a portal login was touched',
  (SELECT bool_and(dms_rights = '{}'::jsonb) FROM public.contacts
    WHERE account_id = :ACCT_A AND portal_user_id IS NULL),
  'the backfill is scoped to rows that have a login');

SELECT qa('X3b DIST_A2 got all eight too, not only DIST_A1',
  (SELECT count(*) FROM public.contacts c, jsonb_each(c.dms_rights)
    WHERE c.id = :DIST_A2 AND value = 'true'::jsonb) = 8,
  'X1 and X2 only ever looked at DIST_A1');

-- ── A REVOKED login is still backfilled ──────────────────────
-- portal_user_id survives a revoke, so restoring access must not come back with
-- fewer rights. Revoke A2, wipe its rights, run the real migration again.
UPDATE public.contacts
   SET portal_access = false, portal_access_revoked_at = now(),
       dms_rights = '{}'::jsonb
 WHERE id = :DIST_A2;
\ir ../migrations/20261130120000_dms_rights.sql
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('X3c a revoked login (portal_access false) is still backfilled with all eight',
  (SELECT portal_access = false AND portal_user_id IS NOT NULL
          AND (SELECT count(*) FROM jsonb_each(dms_rights) WHERE value = 'true'::jsonb) = 8
     FROM public.contacts WHERE id = :DIST_A2),
  'restoring a revoked distributor must not come back with fewer rights');

UPDATE public.contacts
   SET portal_access = true, portal_access_revoked_at = NULL
 WHERE id = :DIST_A2;

-- ── portal_right as the distributor ──────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X4 a granted right reads true',
  public.portal_right('dispatch_goods') = true);

SELECT qa('X5 a key that is not in the object at all reads false, and does not raise',
  public.portal_right('no_such_right') = false,
  'an absent key is not granted; it must not be an error either');

-- ── A right explicitly switched off ──────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = dms_rights || '{"dispatch_goods": false}'::jsonb
 WHERE id = :DIST_A1;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa('X6 a right set false reads false',
  public.portal_right('dispatch_goods') = false);

SELECT qa('X6b and the other seven are unaffected',
  public.portal_right('record_payment') = true,
  'one checkbox must not clear the rest');

-- ── A value that is not a boolean ────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = dms_rights || '{"dispatch_goods": "yes"}'::jsonb
 WHERE id = :DIST_A1;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa_allowed('X7 a non-boolean value is false rather than an exception',
  'SELECT public.portal_right(''dispatch_goods'')');
SELECT qa('X7b and it is false',
  public.portal_right('dispatch_goods') = false,
  'a ::boolean cast here would raise and take the whole screen down');

-- ── portal_me: the payload the portal reads its rights from ──
-- Put DIST_A1 back to all eight first (X7 left a non-boolean in dispatch_goods).
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = '{"place_order":true,"add_shop":true,"approve_orders":true,
                      "dispatch_goods":true,"mark_in_transit":true,"mark_delivered":true,
                      "record_payment":true,"view_reports":true}'::jsonb
 WHERE id = :DIST_A1;
UPDATE public.accounts
   SET settings = COALESCE(settings, '{}'::jsonb)
       || jsonb_build_object('dms_settings',
            COALESCE(settings->'dms_settings', '{}'::jsonb)
            || jsonb_build_object('allow_customer_create', true))
 WHERE id = :ACCT_A;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa('X9 portal_me still returns collection_route',
  public.portal_me() ? 'collection_route',
  'a rewrite of portal_me from the plan text dropped this key');

SELECT qa('X10 portal_me rights carries exactly the eight keys',
  (SELECT count(*) FROM jsonb_object_keys(public.portal_me() -> 'rights')) = 8);

SELECT qa('X11 add_shop is true with the account switch ON and the right ON',
  (public.portal_me() -> 'rights' ->> 'add_shop') = 'true');

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.accounts
   SET settings = settings
       || jsonb_build_object('dms_settings',
            (settings->'dms_settings') || jsonb_build_object('allow_customer_create', false))
 WHERE id = :ACCT_A;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa('X12 add_shop is false with the switch OFF even while the contact right is ON',
  (public.portal_me() -> 'rights' ->> 'add_shop') = 'false',
  'add_shop is the AND of the account switch and the contact right');

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X12a and the contact right really is still ON, so X12 is the switch alone',
  (SELECT dms_rights ->> 'add_shop' FROM public.contacts WHERE id = :DIST_A1) = 'true');
UPDATE public.accounts
   SET settings = settings
       || jsonb_build_object('dms_settings',
            (settings->'dms_settings') || jsonb_build_object('allow_customer_create', true))
 WHERE id = :ACCT_A;
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa('X12b add_shop is false with the switch ON but the contact right OFF',
  (public.portal_me() -> 'rights' ->> 'add_shop') = 'false');

-- ── No portal caller at all ──────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SET ROLE authenticated;
SELECT qa('X8 an employee is not a portal caller, so every right is false',
  public.portal_right('dispatch_goods') = false
  AND public.portal_right('place_order') = false,
  'portal_right is only ever about a portal login');

-- ── Put DIST_A1 back, so later files see the backfilled state ─
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = '{"place_order":true,"add_shop":true,"approve_orders":true,
                      "dispatch_goods":true,"mark_in_transit":true,"mark_delivered":true,
                      "record_payment":true,"view_reports":true}'::jsonb
 WHERE id = :DIST_A1;

-- DIST_A2 holds the backfilled eight; every other login contact (DIST_B1, ...) goes
-- back exactly as it was, and the account setting goes back as found.
UPDATE public.contacts
   SET dms_rights = (SELECT dms_rights FROM public.contacts WHERE id = :DIST_A1)
 WHERE id = :DIST_A2;
UPDATE public.contacts c SET dms_rights = sn.dms_rights
  FROM dms_rights_snapshot sn WHERE c.id = sn.id;
UPDATE public.accounts SET settings = :orig_settings::jsonb WHERE id = :ACCT_A;
RESET ROLE;
