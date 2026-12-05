-- ============================================================
-- 2026-12-05 — a distributor approves a sales order. Phase 3, Task 5.
--
-- THE TRAP THIS FILE IS REALLY ABOUT (S1 + the mutation check):
-- trg_enforce_order_status_transition calls
-- has_permission(auth.uid(), NEW.account_id, 'manage_order_status'), which
-- reads `profiles` - and a portal login has no profiles row. So a portal status
-- change is refused by that trigger even from INSIDE a SECURITY DEFINER
-- function. portal_set_order_status sets app.order_status_system for the
-- statement instead of editing a trigger every order in the company depends on.
--
-- THE COST OF THAT FLAG, AND WHY S7 IS NOT A FORMALITY: the same flag also
-- skips the trigger's "Dispatched and Part Dispatch are system-only" guard. The
-- function's own four-value whitelist is therefore the ONLY thing refusing a
-- crafted manual 'Dispatched'. S7 is that guard's only witness.
--
-- Reuses the tree from 70_portal_visibility.sql but creates its OWN orders, so
-- no scenario here depends on what 76/77/89/91 left behind:
--   ORD_C1..C10  STK_A1 buys from DIST_A1   <- a customer's orders: approvable
--   ORD_O1       DIST_A1 buys from the company <- the caller's OWN: never
--   ORD_B1 (70)  tenant B                   <- invisible, other account
--
-- Order ids this file owns: ee000000-…-000000009201 upward, and …-0000000092a1.
-- Dispatch ids this file owns: da000000-…-000000009201.
-- Every one of them is removed again at the end, and S99 asserts it.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN_A '''11110000-0000-0000-0000-000000000001'''
\set PORTAL_U_A1 '''00000000-0000-0000-0000-00000000a001'''

\set DIST_A1 '''cc000000-0000-0000-0000-0000000000a1'''
\set STK_A1  '''cc000000-0000-0000-0000-0000000000a3'''
\set PROD_A  '''dd000000-0000-0000-0000-0000000000c1'''

\set ORD_S1  '''ee000000-0000-0000-0000-0000000000e2'''
\set ORD_B1  '''ee000000-0000-0000-0000-0000000000eb'''

\set ORD_C1  '''ee000000-0000-0000-0000-000000009201'''
\set ORD_C2  '''ee000000-0000-0000-0000-000000009202'''
\set ORD_C3  '''ee000000-0000-0000-0000-000000009203'''
\set ORD_C4  '''ee000000-0000-0000-0000-000000009204'''
\set ORD_C5  '''ee000000-0000-0000-0000-000000009205'''
\set ORD_C6  '''ee000000-0000-0000-0000-000000009206'''
\set ORD_C7  '''ee000000-0000-0000-0000-000000009207'''
\set ORD_C8  '''ee000000-0000-0000-0000-000000009208'''
\set ORD_C9  '''ee000000-0000-0000-0000-000000009209'''
\set ORD_C10 '''ee000000-0000-0000-0000-000000009210'''
\set ORD_C11 '''ee000000-0000-0000-0000-000000009211'''
\set ORD_O1  '''ee000000-0000-0000-0000-0000000092a1'''

\set DL_C10  '''da000000-0000-0000-0000-000000009201'''

-- ── Clean slate ──────────────────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

DELETE FROM public.dispatch_items WHERE dispatch_id::text LIKE 'da000000-%';
DELETE FROM public.order_dispatches WHERE id::text LIKE 'da000000-%';
DELETE FROM public.order_items WHERE order_id::text LIKE 'ee000000-0000-0000-0000-0000000092%';
DELETE FROM public.module_activities
 WHERE record_id::text LIKE 'ee000000-0000-0000-0000-0000000092%';
DELETE FROM public.orders WHERE id::text LIKE 'ee000000-0000-0000-0000-0000000092%';

-- Eleven orders, each in the exact status the scenario that uses it needs.
-- Written by INSERT, not by UPDATE, on purpose: trg_enforce_order_status_transition
-- is BEFORE UPDATE (086:219), so an order may be BORN 'Part Dispatch' or
-- 'Closed' without the fixture having to disable a trigger or walk a path the
-- state machine would refuse.
INSERT INTO public.orders (id, account_id, user_id, contact_id, date, sub_total, tax_total,
                           total_amount, status, classification, pricing_status,
                           placed_by_portal_contact_id) VALUES
  (:ORD_C1,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Pending',       'secondary', 'confirmed', NULL),
  (:ORD_C2,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Pending',       'secondary', 'confirmed', NULL),
  (:ORD_C3,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Pending',       'secondary', 'confirmed', NULL),
  (:ORD_C4,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Approved',      'secondary', 'confirmed', NULL),
  (:ORD_C5,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Part Dispatch', 'secondary', 'confirmed', NULL),
  (:ORD_C6,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Part Dispatch', 'secondary', 'confirmed', NULL),
  (:ORD_C7,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Closed',        'secondary', 'confirmed', NULL),
  (:ORD_C8,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Pending',       'secondary', 'confirmed', NULL),
  (:ORD_C9,  :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Approved',      'secondary', 'confirmed', NULL),
  (:ORD_C10, :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Approved',      'secondary', 'confirmed', NULL),
  (:ORD_C11, :ACCT_A, :ADMIN_A, :STK_A1, CURRENT_DATE - 2, 100, 0, 100, 'Approved',      'secondary', 'confirmed', NULL),
  (:ORD_O1,  :ACCT_A, :ADMIN_A, :DIST_A1, CURRENT_DATE - 2, 100, 0, 100, 'Pending',      'primary',   'confirmed', NULL);

INSERT INTO public.order_items (order_id, product_id, product_name, unit, quantity, price,
                                tax_rate, tax_amount, sub_total, total, position) VALUES
  (:ORD_C1,  :PROD_A, 'Portal Product A', 'pcs', 1, 100, 0, 0, 100, 100, 1),
  (:ORD_C10, :PROD_A, 'Portal Product A', 'pcs', 1, 100, 0, 0, 100, 100, 1),
  (:ORD_O1,  :PROD_A, 'Portal Product A', 'pcs', 1, 100, 0, 0, 100, 100, 1);

-- One load on ORD_C10, already In Transit, for S14. HEADER ONLY: dispatch_items
-- is what trg_sync_order_dispatch_status fires on, and a fixture that moved
-- orders.status by itself would make S14's order unreadable.
INSERT INTO public.order_dispatches (id, account_id, order_id, dispatched_at,
                                     delivery_status, in_transit_at) VALUES
  (:DL_C10, :ACCT_A, :ORD_C10, CURRENT_DATE - 1, 'In Transit', now());

SELECT qa('S0 the eleven orders start in the statuses the scenarios need',
  (SELECT count(*) FROM public.orders
    WHERE id::text LIKE 'ee000000-0000-0000-0000-0000000092%') = 12
  AND (SELECT status FROM public.orders WHERE id = :ORD_C1) = 'Pending'
  AND (SELECT status FROM public.orders WHERE id = :ORD_C11) = 'Approved'
  AND (SELECT status FROM public.orders WHERE id = :ORD_C5) = 'Part Dispatch'
  AND (SELECT status FROM public.orders WHERE id = :ORD_C7) = 'Closed'
  AND (SELECT status FROM public.orders WHERE id = :ORD_O1) = 'Pending'
  AND (SELECT contact_id FROM public.orders WHERE id = :ORD_O1) = :DIST_A1::uuid,
  'a scenario that starts in the wrong status is refused by the state machine and proves nothing about the gates');

SELECT qa('S0b the caller holds approve_orders, so a refusal below is never the right',
  (SELECT dms_rights ->> 'approve_orders' FROM public.contacts WHERE id = :DIST_A1) = 'true',
  '89 restores all eight; if it ever stops doing so, S1-S8 would pass for the wrong reason');

-- ── The thing he asked for ───────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_allowed('S1 a distributor approves their shop''s pending order',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009201'::uuid, 'Approved') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S1b and the order really is Approved, with one activity row',
  (SELECT status FROM public.orders WHERE id = :ORD_C1) = 'Approved'
  AND (SELECT count(*) FROM public.module_activities
        WHERE record_id = :ORD_C1 AND action = 'order_status_changed') = 1,
  'assert the ROW and the trail: this is the scenario that proves the app.order_status_system flag is needed at all');

SELECT qa('S1c the trail is attributed to the portal login, not to an invented employee',
  (SELECT user_id FROM public.module_activities
    WHERE record_id = :ORD_C1 AND action = 'order_status_changed') = :PORTAL_U_A1::uuid
  AND (SELECT message FROM public.module_activities
        WHERE record_id = :ORD_C1 AND action = 'order_status_changed') LIKE '%distributor portal%',
  'the Timeline must say who, and a portal login IS an auth user');

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_allowed('S2 a pending order can be rejected',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009202'::uuid, 'Rejected') $$);
SELECT qa_allowed('S2b and a pending order can be cancelled',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009203'::uuid, 'Cancelled') $$);
SELECT qa_allowed('S3 an approved order can be closed',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009204'::uuid, 'Closed') $$);
SELECT qa_allowed('S4 a part-dispatched order can be cancelled',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009205'::uuid, 'Cancelled') $$);
SELECT qa_allowed('S4b and a part-dispatched order can be closed',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009206'::uuid, 'Closed') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S4c all five really moved, and each wrote exactly one activity row',
  (SELECT status FROM public.orders WHERE id = :ORD_C2) = 'Rejected'
  AND (SELECT status FROM public.orders WHERE id = :ORD_C3) = 'Cancelled'
  AND (SELECT status FROM public.orders WHERE id = :ORD_C4) = 'Closed'
  AND (SELECT status FROM public.orders WHERE id = :ORD_C5) = 'Cancelled'
  AND (SELECT status FROM public.orders WHERE id = :ORD_C6) = 'Closed'
  AND (SELECT count(*) FROM public.module_activities
        WHERE record_id IN (:ORD_C2,:ORD_C3,:ORD_C4,:ORD_C5,:ORD_C6)
          AND action = 'order_status_changed') = 5,
  'five allowed calls, five rows — no double logging and no silent no-op');

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

-- ── The state machine, reused and not restated ───────────────
SELECT qa_refused('S5 a closed order cannot be reopened',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009207'::uuid, 'Approved') $$);
SELECT qa_refused('S5b nor cancelled',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009207'::uuid, 'Cancelled') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S5c and the closed order is still closed',
  (SELECT status FROM public.orders WHERE id = :ORD_C7) = 'Closed',
  'Closed has no outgoing pair in order_status_transition_allowed');
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

-- S5d, and it is the only thing that makes S5 a test of THIS function.
-- trg_enforce_order_status_transition validates the same transition and is NOT
-- skipped by the app.order_status_system flag, so taking our check out leaves
-- the write refused anyway - by the trigger, with 'Illegal order status
-- transition: Closed -> Approved'. What changes is what the distributor READS.
-- So the sentence is what is asserted, and the sentence is what the mutation
-- check watches.
DO $$ BEGIN
  PERFORM public.portal_set_order_status(
    'ee000000-0000-0000-0000-000000009207'::uuid, 'Approved');
  PERFORM set_config('test.s5_msg', 'NO ERROR', false);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('test.s5_msg', SQLERRM, false);
END $$;
SELECT qa('S5d and it is this function''s own sentence, not the trigger''s',
  current_setting('test.s5_msg', true)
    LIKE '%An order that is Closed cannot be set to Approved%',
  format('message was: %s', current_setting('test.s5_msg', true)));

-- ── THE LINE THE MONEY DRAWS (R6) ────────────────────────────
-- A distributor approving their own purchase order would be the buyer
-- approving the seller's paperwork, on the primary ledger.
SELECT qa_refused('S6 a distributor cannot approve their OWN purchase order',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-0000000092a1'::uuid, 'Approved') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S6b and their own order really did not move',
  (SELECT status FROM public.orders WHERE id = :ORD_O1) = 'Pending'
  AND (SELECT count(*) FROM public.module_activities WHERE record_id = :ORD_O1) = 0,
  'assert the ROW, not the error — a refusal that wrote anyway is the dangerous kind');
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

-- ── S7: the cost of decision D6, and its only witness ────────
--
-- DELIBERATELY ON AN *APPROVED* ORDER (ORD_C11), AND NOT ON THE PENDING ONE
-- THE PLAN NAMED. ('Pending','Dispatched') is not a legal pair, so a Pending
-- order would have been refused by order_status_transition_allowed whether or
-- not the whitelist existed - the scenario would have passed for a reason that
-- has nothing to do with the rule it claims to test, exactly as 76's D4 did on
-- 2026-11-16. From Approved, BOTH ('Approved','Dispatched') and
-- ('Approved','Part Dispatch') are legal and the flag skips the trigger's
-- system-only guard, so the four-value whitelist is the only thing left
-- standing. Removing it makes both calls succeed, which is what the mutation
-- check watches.
SELECT qa_refused('S7 the portal cannot set an APPROVED order Dispatched by hand',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009211'::uuid, 'Dispatched') $$);
SELECT qa_refused('S7b nor Part Dispatch, which is just as legal a transition from Approved',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009211'::uuid, 'Part Dispatch') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S7c and the order is untouched, so the whitelist refused before the UPDATE',
  (SELECT status FROM public.orders WHERE id = :ORD_C11) = 'Approved'
  AND (SELECT count(*) FROM public.module_activities WHERE record_id = :ORD_C11) = 0,
  'app.order_status_system skips the trigger''s system-only guard as well, so the whitelist is the only thing left');

SELECT qa('S7d and the transition it asked for really was a legal one',
  public.order_status_transition_allowed('Approved', 'Dispatched')
  AND public.order_status_transition_allowed('Approved', 'Part Dispatch')
  AND NOT public.order_status_transition_allowed('Pending', 'Dispatched'),
  'the last clause is why S7 is not on a Pending order: there, the state machine would have refused it for us');
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('S8 Pending is not something the portal may set either',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009208'::uuid, 'Pending') $$);
SELECT qa_refused('S8b and a value that is not a status at all is refused, not cast',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009208'::uuid, 'banana') $$);

-- ── S9: a right checked in the browser is not a right ────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"approve_orders": false}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('S9 approve_orders off refuses the same call that worked in S1',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009208'::uuid, 'Approved') $$);

-- The SENTENCE, not just the refusal. A distributor who is told "that order is
-- not one of yours" when the real answer is "your company switched this off"
-- rings the company about a bug that is not there. Captured through a GUC
-- rather than a temp table: set_config needs no grant to any role.
DO $$ BEGIN
  PERFORM public.portal_set_order_status(
    'ee000000-0000-0000-0000-000000009208'::uuid, 'Approved');
  PERFORM set_config('test.s9_msg', 'NO ERROR', false);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('test.s9_msg', SQLERRM, false);
END $$;
SELECT qa('S9b and it says the right was not given, not that the order is somebody else''s',
  current_setting('test.s9_msg', true) LIKE '%has not given this login permission%',
  format('message was: %s', current_setting('test.s9_msg', true)));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S9c and nothing moved while the right was off',
  (SELECT status FROM public.orders WHERE id = :ORD_C8) = 'Pending');
UPDATE public.contacts SET dms_rights = dms_rights || '{"approve_orders": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa_allowed('S9d the same call, with approve_orders back on, is allowed',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009208'::uuid, 'Approved') $$);

-- ── S10: a revoked login ─────────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET portal_access = false, portal_access_revoked_at = now()
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('S10 a login whose access was revoked cannot change an order',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009209'::uuid, 'Closed') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S10b and ORD_C9 is still Approved',
  (SELECT status FROM public.orders WHERE id = :ORD_C9) = 'Approved',
  'portal_caller() is NULL for a revoked login, and the first gate is what refuses');
UPDATE public.contacts SET portal_access = true, portal_access_revoked_at = NULL
 WHERE id = :DIST_A1;

-- ── S11: another tenant's order reads like a typo ────────────
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('S11 another tenant''s order cannot be approved',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-0000000000eb'::uuid, 'Approved') $$);

DO $$ BEGIN
  PERFORM public.portal_set_order_status(
    'ee000000-0000-0000-0000-0000000000eb'::uuid, 'Approved');
  PERFORM set_config('test.s11_msg', 'NO ERROR', false);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('test.s11_msg', SQLERRM, false);
END $$;
SELECT qa('S11b and it reads exactly like a typo, revealing nothing',
  current_setting('test.s11_msg', true) LIKE '%not one of yours to change%',
  format('message was: %s', current_setting('test.s11_msg', true)));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S11c and tenant B''s order is untouched',
  (SELECT status FROM public.orders WHERE id = :ORD_B1) = 'Pending');
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

-- ── S12: a double tap is not an error ────────────────────────
-- Captured rather than called inline: with the early return removed, this call
-- RAISES ('Approved' -> 'Approved' is not a legal pair), and a bare
-- `SELECT qa(... f() ...)` would abort the whole file under ON_ERROR_STOP -
-- recording nothing, which the mutation check would read as a sleeping guard.
DO $$
DECLARE v jsonb;
BEGIN
  v := public.portal_set_order_status(
         'ee000000-0000-0000-0000-000000009209'::uuid, 'Approved');
  PERFORM set_config('test.s12', coalesce(v ->> 'unchanged', 'null'), false);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('test.s12', 'ERROR: ' || SQLERRM, false);
END $$;
SELECT qa('S12 approving an already-approved order answers unchanged, not an error',
  current_setting('test.s12', true) = 'true',
  format('a slow connection and a second tap must not read as a failure; answer was: %s',
         current_setting('test.s12', true)));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S12b and the replay wrote no second activity row',
  (SELECT count(*) FROM public.module_activities
    WHERE record_id = :ORD_C9 AND action = 'order_status_changed') = 0,
  'ORD_C9 was BORN Approved, so a row here would be a log entry for nothing happening');

-- ── S13: the flag is never granted to the role ───────────────
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

-- The outcome of the raw write is DELIBERATELY ignored: an UPDATE that matches
-- no RLS-visible row touches nothing and RAISES NOTHING, so qa_refused would
-- record it as ALLOWED. (The same trap as Plan 2's O10/U3, and D18c in 91.)
-- What must be true is that the ROW did not move.
DO $$ BEGIN
  UPDATE public.orders SET status = 'Closed'
   WHERE id = 'ee000000-0000-0000-0000-000000009210';
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S13 a raw UPDATE as the portal role moves nothing',
  (SELECT status FROM public.orders WHERE id = :ORD_C10) = 'Approved',
  'app.order_status_system is set INSIDE the function and granted to no role, and orders_update still needs account membership');

-- ── S14/S15: what the order screen is given ──────────────────
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('S14 the order detail carries each load''s delivery state',
  (public.portal_order_detail(:ORD_C10) -> 'dispatches' -> 0 ->> 'delivery_status') = 'In Transit'
  AND (public.portal_order_detail(:ORD_C10) -> 'dispatches' -> 0 ->> 'in_transit_at') IS NOT NULL
  AND (public.portal_order_detail(:ORD_C10) -> 'dispatches' -> 0 ->> 'delivered_at') IS NULL
  AND public.portal_order_detail(:ORD_C10) -> 'dispatches' -> 0 ? 'delivery_note',
  'the portal derives its badge from these four keys and asks no second question');

SELECT qa('S15 is_own_order is true on their own purchase order and false on a shop''s',
  (public.portal_order_detail(:ORD_O1) ->> 'is_own_order') = 'true'
  AND (public.portal_order_detail(:ORD_C10) ->> 'is_own_order') = 'false',
  'the screen draws status buttons from this, instead of comparing ids in the browser');

-- ── S16: 70_portal_visibility T6, re-run verbatim ────────────
-- The whole payload is checked as TEXT so that a field added later cannot slip
-- an employee's details in front of an outsider. Decision D8 is why no
-- delivered-by name was added above: it would fail this, and correctly.
SELECT qa('S16 the booker''s name is still allowed through; nothing ELSE about them is',
  public.portal_orders('all')::text NOT LIKE '%user_id%'
  AND public.portal_orders('all')::text NOT LIKE '%@%'
  AND public.portal_orders('all')::text NOT LIKE '%employee_code%'
  AND public.portal_orders('all')::text NOT LIKE '%territory%'
  AND coalesce(public.portal_order_detail(:ORD_S1)::text, '') NOT LIKE '%@%'
  AND coalesce(public.portal_order_detail(:ORD_C10)::text, '') NOT LIKE '%@%'
  AND coalesce(public.portal_order_detail(:ORD_C10)::text, '') NOT LIKE '%marked_by%',
  'T6 from 70, plus the order this file gave a delivered load to');

-- ── S17: an employee is not a portal caller ──────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SET ROLE authenticated;
SELECT qa_refused('S17 an ordinary employee cannot use the portal function at all',
  $$ SELECT public.portal_set_order_status(
       'ee000000-0000-0000-0000-000000009210'::uuid, 'Closed') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('S17b and ORD_C10 is still Approved',
  (SELECT status FROM public.orders WHERE id = :ORD_C10) = 'Approved',
  'the CRM has update_order_status for this; the portal gate is only ever for a portal login');

-- ── Put the tenant back ──────────────────────────────────────
DELETE FROM public.dispatch_items WHERE dispatch_id::text LIKE 'da000000-%';
DELETE FROM public.order_dispatches WHERE id::text LIKE 'da000000-%';
DELETE FROM public.order_items WHERE order_id::text LIKE 'ee000000-0000-0000-0000-0000000092%';
DELETE FROM public.module_activities
 WHERE record_id::text LIKE 'ee000000-0000-0000-0000-0000000092%';
DELETE FROM public.orders WHERE id::text LIKE 'ee000000-0000-0000-0000-0000000092%';

SELECT qa('S99 the file put the tenant back as it found it',
  (SELECT count(*) FROM public.orders
    WHERE id::text LIKE 'ee000000-0000-0000-0000-0000000092%') = 0
  AND (SELECT count(*) FROM public.order_dispatches WHERE id::text LIKE 'da000000-%') = 0
  AND (SELECT dms_rights ->> 'approve_orders' FROM public.contacts WHERE id = :DIST_A1) = 'true'
  AND (SELECT portal_access AND portal_access_revoked_at IS NULL
         FROM public.contacts WHERE id = :DIST_A1)
  AND (SELECT status FROM public.orders WHERE id = :ORD_S1) IS NOT NULL,
  'the next file must not fail for something this one left behind');

RESET ROLE;
