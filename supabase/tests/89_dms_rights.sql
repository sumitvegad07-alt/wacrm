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

-- ── X3d-X3h — an ordinary employee cannot rewrite a distributor's rights ──
-- contacts_update is a ROW policy open to every tenant member from agent up, and
-- row policies cannot restrict COLUMNS. Without the guard on dms_rights a salesman
-- can PATCH /rest/v1/contacts and open every gate, or switch every right off.
-- The writers that must keep working are the service role (the portal-access
-- route), the table owner (this file, migrations) and a platform superadmin.
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = '{"place_order":true,"add_shop":true,"approve_orders":true,
                      "dispatch_goods":true,"mark_in_transit":true,"mark_delivered":true,
                      "record_payment":true,"view_reports":true}'::jsonb
 WHERE id = :DIST_A1;

SET ROLE authenticated;
SELECT qa_refused('X3d an API caller cannot switch a distributor''s rights OFF',
  $$ UPDATE public.contacts SET dms_rights = '{}'::jsonb
      WHERE id = 'cc000000-0000-0000-0000-0000000000a1' $$);
SELECT qa_refused('X3e nor merge one key into the object',
  $$ UPDATE public.contacts SET dms_rights = dms_rights || '{"record_payment": false}'::jsonb
      WHERE id = 'cc000000-0000-0000-0000-0000000000a1' $$);
SELECT qa_refused('X3f nor create a contact that arrives already holding rights',
  $$ INSERT INTO public.contacts (account_id, user_id, name, phone, dms_rights)
     VALUES ('aaaa0000-0000-0000-0000-000000000001', '11110000-0000-0000-0000-000000000001', 'X3f sneaky', '6489990002',
             '{"place_order":true}'::jsonb) $$);
SELECT qa_allowed('X3g an ordinary edit to the same contact still works',
  $$ UPDATE public.contacts SET address = 'X3g new address'
      WHERE id = 'cc000000-0000-0000-0000-0000000000a1' $$);
SELECT qa_allowed('X3h and a new contact with no rights (the default) can still be created',
  $$ INSERT INTO public.contacts (account_id, user_id, name, phone)
     VALUES ('aaaa0000-0000-0000-0000-000000000001', '11110000-0000-0000-0000-000000000001', 'X3h plain', '6489990001') $$);
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X3i the rights really did not move',
  (SELECT count(*) FROM jsonb_each((SELECT dms_rights FROM public.contacts WHERE id = :DIST_A1))
    WHERE value = 'true'::jsonb) = 8
  AND NOT EXISTS (SELECT 1 FROM public.contacts WHERE phone = '6489990002'),
  'assert the ROW, not the error');
DELETE FROM public.contacts WHERE phone IN ('6489990001', '6489990002');
UPDATE public.contacts SET address = NULL WHERE id = :DIST_A1 AND address = 'X3g new address';

SET LOCAL ROLE service_role;
UPDATE public.contacts SET dms_rights = dms_rights || '{"view_reports": false}'::jsonb WHERE id = :DIST_A1;
RESET ROLE;
SELECT qa('X3j the service role (the portal-access route) may change them',
  (SELECT dms_rights ->> 'view_reports' FROM public.contacts WHERE id = :DIST_A1) = 'false');
UPDATE public.contacts SET dms_rights = dms_rights || '{"view_reports": true}'::jsonb WHERE id = :DIST_A1;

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

-- ============================================================
-- X20-X32 — every portal write and report asks for its right.
--
-- Phase 1 Task 2. Each gate has a PAIR of scenarios: the call refused with the
-- right off, and THE SAME CALL working with the right on. A gate wired to a
-- constant passes the first half and fails the second; qa_refused also records
-- a mistyped function name as a pass, so the second half is the only thing that
-- proves the first one is calling a function that exists.
--
-- Every refused call is otherwise VALID (a real shop, a real product, an
-- Approved order), so the right is the only thing that can have refused it.
--
-- The four reports do not raise: they answer an empty shape. Their refusal is
-- "no rows" and their b half is "rows, and the figure the admin computed".
--
-- Everything created here is removed again, and the file's own restore block at
-- the very end puts rights and the account switch back.
-- ============================================================
\set STK_A1 '''cc000000-0000-0000-0000-0000000000a3'''
\set ORD_GATE '''ee000000-0000-0000-0000-0000000000a1'''
\set GATE_PAY '''ff000000-0000-0000-0000-0000000000c1'''
\set GATE_DSP '''dd000000-0000-0000-0000-0000000000d9'''

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

-- All eight on and the company switch on: the neutral starting point.
UPDATE public.contacts
   SET dms_rights = '{"place_order":true,"add_shop":true,"approve_orders":true,
                      "dispatch_goods":true,"mark_in_transit":true,"mark_delivered":true,
                      "record_payment":true,"view_reports":true}'::jsonb
 WHERE id = :DIST_A1;
UPDATE public.accounts
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb),
                            '{dms_settings,allow_customer_create}', 'true'::jsonb, true)
 WHERE id = :ACCT_A;

-- ── The expected figures, computed by somebody who can see the tables ──
WITH RECURSIVE t AS (
  SELECT id FROM public.contacts WHERE id = :DIST_A1
  UNION ALL
  SELECT c.id FROM public.contacts c JOIN t ON c.parent_id = t.id
), below AS (SELECT id FROM t WHERE id <> :DIST_A1)
SELECT (SELECT count(*) FROM public.orders o WHERE o.contact_id IN (SELECT id FROM below))
         AS x_orders,
       (SELECT count(*) FROM public.orders o
         WHERE o.contact_id IN (SELECT id FROM below) AND o.status = 'Closed'
           AND EXISTS (SELECT 1 FROM public.order_dispatches d WHERE d.order_id = o.id))
         AS x_sales,
       (SELECT coalesce(sum(p.amount), 0) FROM public.payments p
         WHERE p.contact_id IN (SELECT id FROM below)) AS x_paid,
       (SELECT count(*) FROM public.contacts c
         WHERE c.id IN (SELECT id FROM below) AND coalesce(c.outstanding_balance, 0) <> 0)
         AS x_owing \gset

SELECT qa('X19 the second opinion found something in every report, so no b half compares nothing',
  :x_orders > 0 AND :x_sales > 0 AND :x_paid > 0 AND :x_owing > 0,
  format('orders %s sales %s paid %s owing %s', :x_orders, :x_sales, :x_paid, :x_owing));


-- ── X20: place_order ─────────────────────────────────────────
UPDATE public.contacts SET dms_rights = dms_rights || '{"place_order": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('X20 place_order off refuses portal_place_order',
  $$ SELECT public.portal_place_order(
       'ee000000-0000-0000-0000-0000000000a1'::uuid,
       'cc000000-0000-0000-0000-0000000000a3'::uuid, NULL,
       jsonb_build_array(jsonb_build_object('product_id', 'dd000000-0000-0000-0000-0000000000c1', 'quantity', 1))) $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X20a and the refused order was not created',
  (SELECT count(*) FROM public.orders WHERE id = 'ee000000-0000-0000-0000-0000000000a1') = 0);
UPDATE public.contacts SET dms_rights = dms_rights || '{"place_order": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_allowed('X20b the same order, with place_order back on, is placed',
  $$ SELECT public.portal_place_order(
       'ee000000-0000-0000-0000-0000000000a1'::uuid,
       'cc000000-0000-0000-0000-0000000000a3'::uuid, NULL,
       jsonb_build_array(jsonb_build_object('product_id', 'dd000000-0000-0000-0000-0000000000c1', 'quantity', 1))) $$);

-- ── X21: add_shop (returns NULL rather than raising) ─────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X21 add_shop off: portal_create_customer returns nothing',
  public.portal_create_customer('Gate Shop', NULL, '6490000001') IS NULL);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X21a and no shop was created',
  (SELECT count(*) FROM public.contacts WHERE phone = '6490000001') = 0);
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X21b the same call, with add_shop back on, creates the shop',
  public.portal_create_customer('Gate Shop B', NULL, '6490000003') IS NOT NULL);

-- ── X23 / X24: record_payment ────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"record_payment": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('X23 record_payment off refuses portal_record_payment',
  $$ SELECT public.portal_record_payment(
       'ff000000-0000-0000-0000-0000000000c1'::uuid,
       'cc000000-0000-0000-0000-0000000000a3'::uuid, 100) $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X23a and the refused receipt was not written',
  (SELECT count(*) FROM public.payments WHERE id = :GATE_PAY) = 0);
UPDATE public.contacts SET dms_rights = dms_rights || '{"record_payment": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_allowed('X23b the same receipt, with record_payment back on, is recorded',
  $$ SELECT public.portal_record_payment(
       'ff000000-0000-0000-0000-0000000000c1'::uuid,
       'cc000000-0000-0000-0000-0000000000a3'::uuid, 100) $$);

-- That receipt is Pending, so it is the one X24 tries to approve.
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"record_payment": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('X24 record_payment off refuses portal_set_payment_status',
  $$ SELECT public.portal_set_payment_status(
       'ff000000-0000-0000-0000-0000000000c1'::uuid, 'Approved') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X24a and the receipt is still Pending',
  (SELECT status FROM public.payments WHERE id = :GATE_PAY) = 'Pending');
UPDATE public.contacts SET dms_rights = dms_rights || '{"record_payment": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X24b the same call, with record_payment back on, approves it',
  public.portal_set_payment_status(
    'ff000000-0000-0000-0000-0000000000c1'::uuid, 'Approved') = true);

-- ── X25-X28: view_reports (empty shape, never a raise) ───────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"view_reports": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X25 view_reports off: the Sales report is empty',
  public.portal_report_sales(NULL, NULL) -> 'rows' = '[]'::jsonb
  AND public.portal_report_sales(NULL, NULL) -> 'totals' = '{}'::jsonb);
SELECT qa('X26 view_reports off: the Order report is empty',
  public.portal_report_orders(NULL, NULL) -> 'rows' = '[]'::jsonb
  AND public.portal_report_orders(NULL, NULL) -> 'totals' = '{}'::jsonb);
SELECT qa('X27 view_reports off: the Collection report is empty',
  public.portal_report_collection(NULL, NULL) -> 'rows' = '[]'::jsonb
  AND public.portal_report_collection(NULL, NULL) -> 'totals' = '{}'::jsonb);
SELECT qa('X28 view_reports off: the Outstanding report is empty, by customer',
  public.portal_report_outstanding('customer') -> 'rows' = '[]'::jsonb
  AND public.portal_report_outstanding('customer') -> 'totals' = '{}'::jsonb,
  'by customer, because by order is empty for a portal login regardless of rights');
SELECT qa('X28c and an empty answer still names its grouping, as the others do',
  public.portal_report_outstanding('customer') ->> 'group_by' = 'customer'
  AND public.portal_report_sales(NULL, NULL, 'month') ->> 'group_by' = 'month');

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"view_reports": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X25b view_reports on: Sales has the closed order the admin counted',
  (public.portal_report_sales(NULL, NULL) -> 'totals' ->> 'orders')::int = :x_sales
  AND jsonb_array_length(public.portal_report_sales(NULL, NULL) -> 'rows') > 0);
SELECT qa('X26b view_reports on: the Order report has every order the admin counted',
  (public.portal_report_orders(NULL, NULL) -> 'totals' ->> 'orders')::int >= :x_orders
  AND jsonb_array_length(public.portal_report_orders(NULL, NULL) -> 'rows') > 0,
  'X20b placed one more order below DIST_A1, hence >= and not =');
SELECT qa('X27b view_reports on: Collection has what the admin summed',
  (public.portal_report_collection(NULL, NULL) -> 'totals' ->> 'amount')::numeric >= :x_paid
  AND jsonb_array_length(public.portal_report_collection(NULL, NULL) -> 'rows') > 0,
  'X23b recorded 100 more, hence >=');
SELECT qa('X28b view_reports on: Outstanding has the shops the admin counted',
  (public.portal_report_outstanding('customer') -> 'totals' ->> 'customers')::int = :x_owing
  AND jsonb_array_length(public.portal_report_outstanding('customer') -> 'rows') > 0);

-- ── X22: dispatch_goods ──────────────────────────────────────
-- A dispatch needs an order that can still be dispatched, and 77 left ORD_S1
-- Closed (and a Closed order cannot be reopened). So the order X20b placed for
-- the shop is approved here and dispatched instead. Anything less valid would be
-- refused by the order, not by the right, and the pair would prove nothing.
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.orders SET status = 'Approved' WHERE id = :ORD_GATE;
SELECT qa('X22-pre the order X20b placed is Approved and so can be dispatched',
  (SELECT status FROM public.orders WHERE id = :ORD_GATE) = 'Approved');
UPDATE public.contacts SET dms_rights = dms_rights || '{"dispatch_goods": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('X22 dispatch_goods off refuses portal_create_dispatch',
  $$ SELECT public.portal_create_dispatch(
       'dd000000-0000-0000-0000-0000000000d9'::uuid,
       'ee000000-0000-0000-0000-0000000000a1'::uuid,
       (SELECT jsonb_agg(jsonb_build_object('order_item_id', x ->> 'order_item_id', 'quantity', 1))
          FROM jsonb_array_elements(
                 public.portal_dispatch_lines('ee000000-0000-0000-0000-0000000000a1'::uuid)) x),
       '{}'::jsonb) $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X22a and the refused load was not written',
  (SELECT count(*) FROM public.order_dispatches WHERE id = :GATE_DSP) = 0);
UPDATE public.contacts SET dms_rights = dms_rights || '{"dispatch_goods": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_allowed('X22b the same load, with dispatch_goods back on, is dispatched',
  $$ SELECT public.portal_create_dispatch(
       'dd000000-0000-0000-0000-0000000000d9'::uuid,
       'ee000000-0000-0000-0000-0000000000a1'::uuid,
       (SELECT jsonb_agg(jsonb_build_object('order_item_id', x ->> 'order_item_id', 'quantity', 1))
          FROM jsonb_array_elements(
                 public.portal_dispatch_lines('ee000000-0000-0000-0000-0000000000a1'::uuid)) x),
       '{}'::jsonb) $$);

-- The dispatch is not taken off on its own (that would drive the order backwards
-- through its status machine); it goes with the order in the clean-up below.
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('X22c the dispatch exists, so X22b measured a real write',
  (SELECT count(*) FROM public.order_dispatches WHERE id = :GATE_DSP) = 1);

-- ── add_shop can only narrow, never widen ────────────────────
UPDATE public.accounts
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb),
                            '{dms_settings,allow_customer_create}', 'false'::jsonb, true)
 WHERE id = :ACCT_A;
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X30 add_shop ticked on the contact cannot override the company switch',
  public.portal_can_create_customer() = false,
  'the effective answer is account AND contact, never OR');
SELECT qa('X30b and the create itself is still refused',
  public.portal_create_customer('Gate Shop', NULL, '6490000002') IS NULL);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.accounts
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb),
                            '{dms_settings,allow_customer_create}', 'true'::jsonb, true)
 WHERE id = :ACCT_A;
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X31 the company switch on, the contact right off: still no',
  public.portal_can_create_customer() = false,
  'both halves are required');

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa('X31b and with both on the answer is yes',
  public.portal_can_create_customer() = true);

-- ── A malformed switch must not take the portal down ─────────
-- portal_me() calls portal_can_create_customer(), so a cast that raised on
-- "yes" would now break EVERY portal screen, not just add-a-shop.
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.accounts
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb),
                            '{dms_settings,allow_customer_create}', '"yes"'::jsonb, true)
 WHERE id = :ACCT_A;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_allowed('X32 a non-boolean switch does not raise in portal_can_create_customer',
  $$ SELECT public.portal_can_create_customer() $$);
SELECT qa('X32a and it answers no',
  public.portal_can_create_customer() = false);
SELECT qa('X32b and portal_me() still returns a payload',
  public.portal_me() IS NOT NULL
  AND (public.portal_me() -> 'rights' ->> 'add_shop') = 'false');

-- ── Clean up everything this block made ──────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
DELETE FROM public.payment_handovers WHERE payment_id = :GATE_PAY;
DELETE FROM public.payments WHERE id = :GATE_PAY;
DELETE FROM public.orders WHERE id = :ORD_GATE;
DELETE FROM public.contacts WHERE phone LIKE '649000000%';
-- The account switch goes back with the file's own restore block below.

-- ── X39-X43 — the two delivery keys and the role backfill ────
-- No fixture role holds create_dispatch, and the migration ran before any
-- scenario file, so this block builds its own pre-state and re-executes the REAL
-- file with \ir (idempotent: the WHERE matches only roles holding create_dispatch).
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
INSERT INTO public.employee_roles(id, account_id, name, permissions, status) VALUES
  ('e8900000-0000-0000-0000-000000000001', :ACCT_A, 'X39 Dispatcher',
   '{"create_dispatch":true,"view_dispatch":true,"edit_dispatch":true}', 'active'),
  ('e8900000-0000-0000-0000-000000000002', :ACCT_A, 'X39 Viewer only',
   '{"view_dispatch":true}', 'active'),
  ('e8900000-0000-0000-0000-000000000003', :ACCT_A, 'X39 Dispatch false',
   '{"create_dispatch":false,"view_dispatch":true}', 'active');
\ir ../migrations/20261130140000_dispatch_marking_permissions.sql
RESET ROLE;
SELECT quote_literal(permissions::text) AS perm_after_first FROM public.employee_roles
 WHERE id = 'e8900000-0000-0000-0000-000000000001' \gset
-- Second run of the SAME shipped file: X43 compares against what the first left.
\ir ../migrations/20261130140000_dispatch_marking_permissions.sql
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('X39 a role holding create_dispatch exists, so X40 aggregates a real set',
  EXISTS (SELECT 1 FROM public.employee_roles
           WHERE coalesce((permissions ->> 'create_dispatch')::boolean, false)),
  'bool_and over an empty set is NULL and means nothing');

SELECT qa('X40 a role that could already dispatch can now mark delivery',
  (SELECT bool_and((permissions ->> 'mark_dispatch_delivered') = 'true'
               AND (permissions ->> 'mark_dispatch_in_transit') = 'true')
     FROM public.employee_roles
    WHERE coalesce((permissions ->> 'create_dispatch')::boolean, false)),
  'whoever sends the goods may say they arrived');

SELECT qa('X41 a role that could NOT dispatch was not given the keys',
  (SELECT count(*) FROM public.employee_roles
    WHERE id IN ('e8900000-0000-0000-0000-000000000002','e8900000-0000-0000-0000-000000000003')) = 2
  AND NOT EXISTS (
    SELECT 1 FROM public.employee_roles
     WHERE coalesce((permissions ->> 'create_dispatch')::boolean, false) = false
       AND ((permissions ->> 'mark_dispatch_delivered') = 'true'
         OR (permissions ->> 'mark_dispatch_in_transit') = 'true')),
  'the backfill grants from create_dispatch and from nothing else');

SELECT qa('X42 the backfill MERGED rather than replaced',
  NOT EXISTS (
    SELECT 1 FROM public.employee_roles
     WHERE (permissions ->> 'mark_dispatch_delivered') = 'true'
       AND (permissions ->> 'create_dispatch') IS DISTINCT FROM 'true')
  AND (SELECT permissions ->> 'edit_dispatch' FROM public.employee_roles
        WHERE id = 'e8900000-0000-0000-0000-000000000001') = 'true',
  'holding create_dispatch is the ONLY way to have been given the new key. The edit_dispatch check is defence in depth against other column-damaging mutations (a partial replace, or a stripped key), not what detects replace-vs-merge');

SELECT qa('X43 a second run of the backfill changes nothing (idempotent)',
  (SELECT permissions FROM public.employee_roles
    WHERE id = 'e8900000-0000-0000-0000-000000000001') = :perm_after_first::jsonb,
  'second-run object equals first-run object');

SELECT qa('X43b the dispatcher holds exactly its three rights plus the two new keys',
  (SELECT permissions FROM public.employee_roles
    WHERE id = 'e8900000-0000-0000-0000-000000000001')
  = '{"create_dispatch":true,"view_dispatch":true,"edit_dispatch":true,
      "mark_dispatch_in_transit":true,"mark_dispatch_delivered":true}'::jsonb,
  'exact object, no stray keys');

DELETE FROM public.employee_roles WHERE id::text LIKE 'e8900000-%';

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
