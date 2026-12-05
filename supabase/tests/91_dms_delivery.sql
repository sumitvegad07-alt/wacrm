-- ============================================================
-- 2026-12-05 — delivery lives on the LOAD. Phase 2, Task 1.
--
-- THE ONE PROPERTY EVERYTHING ELSE RESTS ON (R1): marking a load In Transit or
-- Delivered must not move `orders.status`. If it ever does, the dispatch
-- auto-close to `Closed` stops meaning "fully dispatched" and the company's
-- SALES FIGURE moves with it (20260816210000_sales_report_module.sql says so
-- in its own words), along with outstanding-config, sfa-analytics and
-- portal_report_sales.
--
-- Reuses the tree and the orders from 70_portal_visibility.sql:
--   ORD_P1  DIST_A1 buys from the company   <- the portal caller's OWN order
--   ORD_S1  STK_A1 buys from DIST_A1        <- a customer's order: markable
--   ORD_S2  DLR_A1 buys via the portal      <- cancelled and restored here
--   ORD_X1  DLR_A2, under DIST_A2           <- invisible to DIST_A1
--   ORD_B1  tenant B                        <- invisible, other account
--
-- Dispatch ids this file owns: df000000-…-00000000f1 upward. 76 owns the
-- dd000000-…-d1..d6 block and this file never touches it.
-- Employee role ids this file owns: e9100000-…-0001..0003.
--
-- Loads are inserted HEADER-ONLY, with no dispatch_items. That is deliberate:
-- dispatch_items is the table trg_sync_order_dispatch_status fires on, and a
-- fixture that moves orders.status by itself would make R1 unreadable. Nothing
-- in the delivery functions looks at lines.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ACCT_B '''bbbb0000-0000-0000-0000-000000000002'''
\set ADMIN_A '''11110000-0000-0000-0000-000000000001'''
\set AGENT_A '''11110000-0000-0000-0000-000000000002'''
\set PROF_AGENT_A '''aaaa1111-0000-0000-0000-000000000002'''
\set PORTAL_U_A1 '''00000000-0000-0000-0000-00000000a001'''

\set DIST_A1 '''cc000000-0000-0000-0000-0000000000a1'''
\set STK_A1  '''cc000000-0000-0000-0000-0000000000a3'''

\set ORD_P1  '''ee000000-0000-0000-0000-0000000000e1'''
\set ORD_S1  '''ee000000-0000-0000-0000-0000000000e2'''
\set ORD_S2  '''ee000000-0000-0000-0000-0000000000e3'''
\set ORD_B1  '''ee000000-0000-0000-0000-0000000000eb'''

\set DL_S1   '''df000000-0000-0000-0000-0000000000f1'''
\set DL_S1B  '''df000000-0000-0000-0000-0000000000f2'''
\set DL_P1   '''df000000-0000-0000-0000-0000000000f3'''
\set DL_DEAD '''df000000-0000-0000-0000-0000000000f4'''
\set DL_FUT  '''df000000-0000-0000-0000-0000000000f5'''
\set DL_TODAY '''df000000-0000-0000-0000-0000000000f6'''
\set DL_B1   '''df000000-0000-0000-0000-0000000000f7'''
\set DL_NOTE '''df000000-0000-0000-0000-0000000000f8'''
\set DL_PERM '''df000000-0000-0000-0000-0000000000f9'''

\set ROLE_BOTH '''e9100000-0000-0000-0000-000000000001'''
\set ROLE_DELIV '''e9100000-0000-0000-0000-000000000002'''
\set ROLE_NONE '''e9100000-0000-0000-0000-000000000003'''

-- ── Clean slate ──────────────────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

DELETE FROM public.dispatch_items WHERE dispatch_id::text LIKE 'df000000-%';
DELETE FROM public.order_dispatches WHERE id::text LIKE 'df000000-%';
DELETE FROM public.employee_roles WHERE id::text LIKE 'e9100000-%';

-- The account's own day, which is what RULE 3 compares against. Captured here
-- so every date below is built from the SAME answer the function will compute,
-- rather than from the server's clock.
SELECT public.account_timezone(:ACCT_A::uuid) AS tz_a,
       (now() AT TIME ZONE public.account_timezone(:ACCT_A::uuid))::date::text AS today_a,
       ((now() AT TIME ZONE public.account_timezone(:ACCT_A::uuid))::date + 1)::text AS tmrw_a
  \gset

SELECT qa('V0 the account has a timezone and an account-local today',
  :'tz_a' <> '' AND :'today_a' <> '',
  'every date rule below is measured in the account''s day, not the server''s');

-- ORD_S1 and ORD_P1 are put where this file needs them EXPLICITLY, and their
-- real statuses are captured first so the file can hand them back.
--
-- THE FLAG IS NOT ENOUGH HERE, and finding that out cost a run. By the time
-- this file executes, 76 and 77 have left ORD_S1 at **Closed**, and `Closed`
-- has NO outgoing pair in order_status_transition_allowed. The transition
-- check in trg_enforce_order_status_transition runs BEFORE its permission
-- branch, so app.order_status_system cannot get past it — the file aborted on
-- `Illegal order status transition: Closed -> Part Dispatch` and recorded 1 of
-- 56 scenarios.
--
-- So the trigger is switched off for the setup and for the restore, which is
-- the same escape hatch 70 used for trg_enforce_customer_parent. It is also
-- exactly why a scenario must never inherit another file's leftovers (76's own
-- lesson, learned again).
SELECT status AS s1_orig FROM public.orders WHERE id = :ORD_S1 \gset
SELECT status AS p1_orig FROM public.orders WHERE id = :ORD_P1 \gset

ALTER TABLE public.orders DISABLE TRIGGER trg_enforce_order_status_transition;
UPDATE public.orders SET status = 'Part Dispatch' WHERE id = :ORD_S1;
UPDATE public.orders SET status = 'Approved' WHERE id = :ORD_P1;
ALTER TABLE public.orders ENABLE TRIGGER trg_enforce_order_status_transition;

-- The loads. dispatch_number is left for trg_set_dispatch_number: a second
-- generator is a second series.
INSERT INTO public.order_dispatches (id, account_id, order_id, dispatched_at) VALUES
  (:DL_S1,    :ACCT_A, :ORD_S1, :'today_a'::date),
  (:DL_S1B,   :ACCT_A, :ORD_S1, :'today_a'::date),
  (:DL_P1,    :ACCT_A, :ORD_P1, :'today_a'::date),
  (:DL_DEAD,  :ACCT_A, :ORD_S2, :'today_a'::date),
  (:DL_FUT,   :ACCT_A, :ORD_S1, :'tmrw_a'::date),
  (:DL_TODAY, :ACCT_A, :ORD_S1, :'today_a'::date),
  (:DL_NOTE,  :ACCT_A, :ORD_S1, :'today_a'::date),
  (:DL_PERM,  :ACCT_A, :ORD_S1, :'today_a'::date);
INSERT INTO public.order_dispatches (id, account_id, order_id, dispatched_at) VALUES
  (:DL_B1, :ACCT_B, :ORD_B1, (now() AT TIME ZONE public.account_timezone(:ACCT_B::uuid))::date);

SELECT qa('V0b every load starts at Not sent, which draws no badge at all',
  (SELECT bool_and(delivery_status = 'Not sent') FROM public.order_dispatches
    WHERE id::text LIKE 'df000000-%')
  AND (SELECT count(*) FROM public.order_dispatches WHERE id::text LIKE 'df000000-%') = 9,
  'the column DEFAULT is the pre-state for every scenario below');

SELECT qa('V0c and none of them was given a dispatch number by this file',
  (SELECT bool_and(dispatch_number IS NOT NULL AND dispatch_number <> '')
     FROM public.order_dispatches WHERE id::text LIKE 'df000000-%'),
  'trg_set_dispatch_number owns the series; the fixture must not');

-- The three roles, and Agent A wears them one at a time. Agent A is
-- account_role 'agent', NOT owner or admin — has_permission short-circuits to
-- true for those two, so an admin proves nothing about a permission key.
INSERT INTO public.employee_roles(id, account_id, name, permissions, status) VALUES
  (:ROLE_BOTH,  :ACCT_A, 'V Delivery both',
   '{"view_dispatch":true,"mark_dispatch_in_transit":true,"mark_dispatch_delivered":true}', 'active'),
  (:ROLE_DELIV, :ACCT_A, 'V Delivery boy',
   '{"view_dispatch":true,"mark_dispatch_delivered":true}', 'active'),
  (:ROLE_NONE,  :ACCT_A, 'V Viewer only',
   '{"view_dispatch":true}', 'active');

SELECT coalesce(employee_role_id::text, '') AS agent_role_before
  FROM public.profiles WHERE id = :PROF_AGENT_A \gset

-- ============================================================
-- R1 — THE KEYSTONE. Read orders.status before, as the admin, with \gset.
-- ============================================================
SELECT status AS s1_before FROM public.orders WHERE id = :ORD_S1 \gset

SELECT qa('R1a ORD_S1 is Part Dispatch before any load is marked',
  :'s1_before' = 'Part Dispatch',
  'if this is not Part Dispatch, R1 measures nothing');

UPDATE public.profiles SET employee_role_id = :ROLE_BOTH WHERE id = :PROF_AGENT_A;
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_allowed('D11a an employee with both keys marks a load In Transit',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'In Transit', 'left the godown') $$, :DL_S1));

SELECT qa_allowed('D11b and then Delivered',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_S1));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('R1 THE KEYSTONE — a delivery marking did NOT move orders.status',
  (SELECT status FROM public.orders WHERE id = :ORD_S1) = :'s1_before',
  'order_dispatches carries only INSERT triggers, so an UPDATE of it fires nothing. If this ever fails, the sales figure has moved.');

SELECT qa('D11c both timestamps were stamped, and the earlier one survived',
  (SELECT in_transit_at IS NOT NULL AND delivered_at IS NOT NULL
     FROM public.order_dispatches WHERE id = :DL_S1),
  'In Transit then Delivered leaves both, because each CASE only writes its own column');

SELECT qa('D11d the employee is named in delivery_marked_by and the contact column is empty',
  (SELECT delivery_marked_by = :PROF_AGENT_A::uuid AND delivery_marked_by_contact_id IS NULL
     FROM public.order_dispatches WHERE id = :DL_S1),
  'two who-columns: an employee is a profiles row, a distributor is not');

SELECT qa('D23 exactly one Timeline row per marking, on the ORDER',
  (SELECT count(*) FROM public.module_activities
    WHERE module_name = 'order' AND record_id = :ORD_S1
      AND action = 'dispatch_delivery_marked') = 2,
  'a disputed delivery is settled on the order''s Timeline, so each marking lands there');

-- ============================================================
-- R2 — a second load on a delivered order. The ROWS are what this file can
-- assert; the fallback from Delivered to Part Delivered is the TypeScript case
-- table in src/lib/orders/delivery.test.ts, which is the only place the badge
-- is computed.
-- ============================================================
SELECT qa('R2 one load Delivered and a second still Not sent, on the same order',
  (SELECT count(*) FROM public.order_dispatches
    WHERE order_id = :ORD_S1 AND delivery_status = 'Delivered') >= 1
  AND (SELECT count(*) FROM public.order_dispatches
    WHERE order_id = :ORD_S1 AND delivery_status = 'Not sent') >= 1,
  'orderDeliveryState() turns exactly this pair into Part Delivered — a stored column would read Delivered');

-- ============================================================
-- The transition rules
-- ============================================================
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_refused('D13 a Delivered load cannot be sent back to In Transit',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'In Transit') $$, :DL_S1));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT coalesce(delivered_at::text, '') AS s1_delivered_at
  FROM public.order_dispatches WHERE id = :DL_S1 \gset
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_allowed('D14 marking Delivered again is a replay, not an error',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_S1));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D14b and the replay did not re-stamp delivered_at',
  (SELECT delivered_at::text FROM public.order_dispatches WHERE id = :DL_S1) = :'s1_delivered_at',
  'a double tap on one bar of signal must change nothing');

SELECT qa('D14c nor did it write a third Timeline row',
  (SELECT count(*) FROM public.module_activities
    WHERE module_name = 'order' AND record_id = :ORD_S1
      AND action = 'dispatch_delivery_marked') = 2,
  'the replay returns before the UPDATE and before the activity row');

SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_allowed('D12 Not sent straight to Delivered is allowed (the shop was next door)',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_S1B));

SELECT qa_refused('D15a a load cannot be set back to Not sent',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Not sent') $$, :DL_TODAY));

SELECT qa_refused('D15b nor to an order status',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Closed') $$, :DL_TODAY));

SELECT qa_refused('D15c nor to something invented',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'banana') $$, :DL_TODAY));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D15d and none of the three refusals touched the row',
  (SELECT delivery_status = 'Not sent' AND in_transit_at IS NULL AND delivered_at IS NULL
     FROM public.order_dispatches WHERE id = :DL_TODAY),
  'assert the ROW, not the error — a refusal that wrote anyway is the dangerous kind');

-- ============================================================
-- R10 — goods on a dead order are a return, not a delivery
-- ============================================================
-- Cancelled has no outgoing transition, and the transition check in
-- trg_enforce_order_status_transition runs BEFORE its permission branch, so
-- the flag cannot restore this order afterwards. The trigger is therefore
-- switched off for these two statements only — the same escape hatch 70 used
-- for trg_enforce_customer_parent.
ALTER TABLE public.orders DISABLE TRIGGER trg_enforce_order_status_transition;
SELECT status AS s2_before FROM public.orders WHERE id = :ORD_S2 \gset
UPDATE public.orders SET status = 'Cancelled' WHERE id = :ORD_S2;
ALTER TABLE public.orders ENABLE TRIGGER trg_enforce_order_status_transition;

SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_refused('R10 a load on a CANCELLED order cannot be marked Delivered',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_DEAD));

SELECT qa_refused('R10b nor In Transit',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'In Transit') $$, :DL_DEAD));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('R10c and the load is untouched',
  (SELECT delivery_status = 'Not sent' FROM public.order_dispatches WHERE id = :DL_DEAD),
  'a return is recorded as a return, not as a delivery');

ALTER TABLE public.orders DISABLE TRIGGER trg_enforce_order_status_transition;
UPDATE public.orders SET status = :'s2_before' WHERE id = :ORD_S2;
ALTER TABLE public.orders ENABLE TRIGGER trg_enforce_order_status_transition;

SELECT qa('R10d ORD_S2 was put back exactly as it was found',
  (SELECT status FROM public.orders WHERE id = :ORD_S2) = :'s2_before',
  'a scenario file that leaves an order dead breaks the next file for a reason that looks unrelated');

-- ============================================================
-- RULE 3 — a delivery cannot precede the dispatch, in the ACCOUNT's day
-- ============================================================
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_refused('D16a a load dated TOMORROW in the account''s day cannot be delivered today',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_FUT));

SELECT qa_allowed('D16b a load dated TODAY in the account''s day can',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_TODAY));

-- D16c is the one that discriminates between the account's day and the
-- SERVER's. It is the trap reports-and-dates-are-account-local records: a
-- delivery logged the same evening in IST reads as the day before in UTC and
-- is refused.
--
-- It can only discriminate while the two calendars actually differ, which
-- depends on the clock, so it SAYS which of the two it measured instead of
-- reporting a pass that proves nothing.
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT quote_literal(coalesce(settings, '{}'::jsonb)::text) AS orig_settings
  FROM public.accounts WHERE id = :ACCT_A \gset
UPDATE public.accounts
   SET settings = coalesce(settings, '{}'::jsonb) || '{"timezone":"Pacific/Kiritimati"}'::jsonb
 WHERE id = :ACCT_A;

SELECT (now() AT TIME ZONE 'Pacific/Kiritimati')::date::text AS kiri_today,
       (now() AT TIME ZONE 'UTC')::date::text                AS utc_today
  \gset

UPDATE public.order_dispatches SET dispatched_at = :'kiri_today'::date,
       delivery_status = 'Not sent', in_transit_at = NULL, delivered_at = NULL
 WHERE id = :DL_NOTE;

SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_allowed('D16c a load dated the ACCOUNT''s today is deliverable even when the server''s date differs',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_NOTE));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D16d — note which calendar D16c actually measured',
  true,
  CASE WHEN :'kiri_today' <> :'utc_today'
       THEN 'DISCRIMINATING: account day ' || :'kiri_today' || ' differs from server day ' || :'utc_today'
       ELSE 'NOT discriminating right now: both calendars read ' || :'utc_today'
            || '. D16c still asserts the rule; the account-timezone SOURCE is covered by the mutation check.' END);

UPDATE public.accounts SET settings = :orig_settings::jsonb WHERE id = :ACCT_A;

-- AND THE LOAD'S DATE GOES BACK TOO, which is a bug this file shipped with and
-- which only the clock exposed. D16c dated DL_NOTE in Kiribati time (UTC+14)
-- and left it there. From 15:30 IST onward Kiribati is already on the next
-- day, so DL_NOTE was dated TOMORROW in the account's own calendar once the
-- timezone above was restored — and D22b, five scenarios later, was then
-- correctly refused by RULE 3 for a reason that had nothing to do with what it
-- was testing. The suite passed every morning and failed every afternoon.
--
-- A scenario that borrows another scenario's row has to hand it back in the
-- state it found it, exactly as this file does for orders.status.
UPDATE public.order_dispatches SET dispatched_at = :'today_a'::date
 WHERE id = :DL_NOTE;

SELECT qa('D16e the account''s timezone AND the load''s date were both put back',
  public.account_timezone(:ACCT_A::uuid) = :'tz_a'
  AND (SELECT dispatched_at FROM public.order_dispatches WHERE id = :DL_NOTE)
      = :'today_a'::date,
  'every later file reads dates through this setting, and D22 reads this load');

-- ============================================================
-- D10 — a note is set, never cleared
-- ============================================================
UPDATE public.order_dispatches
   SET delivery_status = 'Not sent', in_transit_at = NULL, delivered_at = NULL,
       delivery_note = NULL, dispatched_at = :'today_a'::date
 WHERE id = :DL_PERM;

SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_allowed('D25a In Transit with a note',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'In Transit', 'driver has the LR') $$, :DL_PERM));
SELECT qa_allowed('D25b then Delivered with no note at all',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered', NULL) $$, :DL_PERM));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D25 the note typed at In Transit survived the Delivered marking',
  (SELECT delivery_note FROM public.order_dispatches WHERE id = :DL_PERM) = 'driver has the LR',
  'coalesce(nullif(btrim(p_note),''''), delivery_note) — a note is set, never cleared (D10)');

-- ============================================================
-- Gate 1 — the employee permission keys
-- ============================================================
UPDATE public.order_dispatches
   SET delivery_status = 'Not sent', in_transit_at = NULL, delivered_at = NULL
 WHERE id IN (:DL_TODAY, :DL_NOTE);

UPDATE public.profiles SET employee_role_id = :ROLE_NONE WHERE id = :PROF_AGENT_A;
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_refused('D17a an employee holding neither key cannot mark In Transit',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'In Transit') $$, :DL_TODAY));
SELECT qa_refused('D17b nor Delivered',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_TODAY));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D17c and the load did not move',
  (SELECT delivery_status = 'Not sent' FROM public.order_dispatches WHERE id = :DL_TODAY),
  'a right checked in the browser is not a right');

-- The DELIVERY BOY: view_dispatch + mark_dispatch_delivered and nothing else.
-- He is the reason the two keys are separate, and the reason the write happens
-- inside a definer function at all: 20260913120000 tightened the RLS UPDATE
-- policy on order_dispatches to require edit_dispatch, which he must not have.
UPDATE public.profiles SET employee_role_id = :ROLE_DELIV WHERE id = :PROF_AGENT_A;
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_refused('D18a the delivery boy cannot mark In Transit — that is not his key',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'In Transit') $$, :DL_TODAY));

SELECT qa_allowed('D18b but he can mark it Delivered, which is the whole point of the role',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_TODAY));

-- D18c asks the ONLY question worth asking about a raw write, and it is not
-- "was it refused?".
--
-- An UPDATE that matches no RLS-visible row touches nothing, RAISES NOTHING,
-- and reports back as allowed — so qa_refused() here passes on a hole and
-- fails on a working guard, which is exactly what it did on the first run.
-- Plan 2's O10 and U3 made the same mistake. The right question is whether the
-- ROW MOVED.
UPDATE public.order_dispatches SET delivery_status = 'In Transit' WHERE id = :DL_NOTE;

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D18c a raw write by the delivery boy changes nothing — the RLS UPDATE policy needs edit_dispatch',
  (SELECT delivery_status = 'Not sent' AND in_transit_at IS NULL
     FROM public.order_dispatches WHERE id = :DL_NOTE),
  'This is WHY both gates are SECURITY DEFINER. 20260913120000 tightened order_dispatches_update to require edit_dispatch, which a Delivery Boy role must not hold — so the only way he can mark a load is through the function whose gate is his own delivery permission.');

-- Another tenant's load. The profiles lookup is keyed on the LOAD's account,
-- so a guessed id from tenant B finds no profile and is refused before the
-- permission key is even consulted.
UPDATE public.profiles SET employee_role_id = :ROLE_BOTH WHERE id = :PROF_AGENT_A;
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_refused('D19 an employee of tenant A cannot mark tenant B''s load',
  format($$ SELECT public.set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_B1));

SELECT qa_refused('D19b and a load id that does not exist is refused, not ignored',
  $$ SELECT public.set_dispatch_delivery('df000000-0000-0000-0000-00000000dead'::uuid, 'Delivered') $$);

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D19c tenant B''s load is untouched',
  (SELECT delivery_status = 'Not sent' FROM public.order_dispatches WHERE id = :DL_B1),
  'cross-tenant is the one failure a customer never forgives');

-- ============================================================
-- D24 — the internal applier is not reachable
-- ============================================================
SELECT set_config('test.uid', :AGENT_A, false);
SET ROLE authenticated;

SELECT qa_refused('D24 authenticated cannot call apply_dispatch_delivery directly',
  format($$ SELECT public.apply_dispatch_delivery(%L::uuid, 'Delivered', NULL, NULL, NULL) $$, :DL_NOTE));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D24b and it wrote nothing',
  (SELECT delivery_status = 'Not sent' FROM public.order_dispatches WHERE id = :DL_NOTE),
  'both gates are definer, so they may call it; nobody else may');

-- ============================================================
-- Gate 2 — the portal. DIST_A1 holds all eight rights after 89.
-- ============================================================
SELECT qa('W0 DIST_A1 holds mark_in_transit and mark_delivered before the portal scenarios',
  (SELECT dms_rights ->> 'mark_in_transit' FROM public.contacts WHERE id = :DIST_A1) = 'true'
  AND (SELECT dms_rights ->> 'mark_delivered' FROM public.contacts WHERE id = :DIST_A1) = 'true',
  '89_dms_rights leaves DIST_A1 with the backfilled eight; W1-W6 measure something only if so');

-- The date is set here as well as the status, and SAID OUT LOUD below: D16c
-- borrows this very load to prove the account-day rule, and a scenario that
-- inherits a date from one five scenarios earlier is a scenario that fails on
-- a clock rather than on a defect.
UPDATE public.order_dispatches
   SET delivery_status = 'Not sent', in_transit_at = NULL, delivered_at = NULL,
       dispatched_at = :'today_a'::date
 WHERE id IN (:DL_NOTE, :DL_P1);

SELECT qa('W0b both loads D22-D25 use are dated the ACCOUNT''s today',
  (SELECT bool_and(dispatched_at = :'today_a'::date) FROM public.order_dispatches
    WHERE id IN (:DL_NOTE, :DL_P1)),
  'dated later than today, D22b is refused by RULE 3 and proves nothing about the portal gate');

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_allowed('D22a a distributor marks a load to one of their SHOPS In Transit',
  format($$ SELECT public.portal_set_dispatch_delivery(%L::uuid, 'In Transit', 'on the bike') $$, :DL_NOTE));

SELECT qa_allowed('D22b and then Delivered',
  format($$ SELECT public.portal_set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_NOTE));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('D22 the DISTRIBUTOR is named, and no employee is',
  (SELECT delivery_marked_by_contact_id = :DIST_A1::uuid AND delivery_marked_by IS NULL
     FROM public.order_dispatches WHERE id = :DL_NOTE),
  'a portal caller is not a profiles row; forcing one would name an employee who never touched the goods');

SELECT qa('D22c and orders.status still has not moved',
  (SELECT status FROM public.orders WHERE id = :ORD_S1) = :'s1_before',
  'R1 again, this time through the portal gate');

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

-- THE LINE (decision D7). Their customers' loads are theirs to speak for;
-- their own inbound load from the company is the company's. DL_P1 is a load on
-- ORD_P1, which DIST_A1 itself placed on the company — and ORD_P1 is Approved,
-- so this refusal cannot be coming from a status rule instead. That is the
-- trap Plan 6's D4 fell into.
SELECT qa_refused('D21 a distributor cannot mark their OWN inbound load Delivered',
  format($$ SELECT public.portal_set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_P1));

SELECT qa_refused('D21b and another tenant''s load is refused with the same sentence as a typo',
  format($$ SELECT public.portal_set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_B1));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D21c neither load moved',
  (SELECT delivery_status = 'Not sent' FROM public.order_dispatches WHERE id = :DL_P1)
  AND (SELECT delivery_status = 'Not sent' FROM public.order_dispatches WHERE id = :DL_B1),
  'ORD_P1 is Approved, so D21 is refused by the OWNERSHIP rule and by nothing else');

-- The right, withdrawn.
UPDATE public.contacts SET dms_rights = dms_rights || '{"mark_delivered": false}'::jsonb
 WHERE id = :DIST_A1;
UPDATE public.order_dispatches
   SET delivery_status = 'Not sent', in_transit_at = NULL, delivered_at = NULL
 WHERE id = :DL_S1B;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa_refused('D20 without mark_delivered the database refuses, whatever the browser drew',
  format($$ SELECT public.portal_set_dispatch_delivery(%L::uuid, 'Delivered') $$, :DL_S1B));

SELECT qa_allowed('D20b and mark_in_transit, which they still hold, still works',
  format($$ SELECT public.portal_set_dispatch_delivery(%L::uuid, 'In Transit') $$, :DL_S1B));

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SELECT qa('D20c the two portal rights are independent',
  (SELECT delivery_status = 'In Transit' FROM public.order_dispatches WHERE id = :DL_S1B),
  'mark_in_transit and mark_delivered are separate keys, as the spec''s eight are');

UPDATE public.contacts SET dms_rights = dms_rights || '{"mark_delivered": true}'::jsonb
 WHERE id = :DIST_A1;

-- ── D26-D28: what the load's OWN screen is given ─────────────
-- portal_dispatch_detail is re-emitted by this migration with the four
-- delivery keys. The row is set here as the ADMIN rather than through the
-- gates, because what is under test is the PAYLOAD, not the write — and a
-- scenario that depends on which of D11-D25 ran last would fail for the wrong
-- reason the first time one of them is reordered.
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

UPDATE public.order_dispatches
   SET delivery_status = 'Delivered',
       in_transit_at   = now() - interval '2 hours',
       delivered_at    = now() - interval '1 hour',
       delivery_note   = 'Left with the shop boy'
 WHERE id = :DL_NOTE;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('D26 the load screen is given all four delivery keys',
  (public.portal_dispatch_detail(:DL_NOTE) ->> 'delivery_status') = 'Delivered'
  AND (public.portal_dispatch_detail(:DL_NOTE) ->> 'delivered_at') IS NOT NULL
  AND (public.portal_dispatch_detail(:DL_NOTE) ->> 'in_transit_at') IS NOT NULL
  AND (public.portal_dispatch_detail(:DL_NOTE) ->> 'delivery_note') = 'Left with the shop boy',
  'the load''s own page reads this function, not order_dispatches - a portal login cannot SELECT that table');

SELECT qa('D27 and it still names nobody, delivery or not',
  public.portal_dispatch_detail(:DL_NOTE)::text NOT LIKE '%@%'
  AND public.portal_dispatch_detail(:DL_NOTE)::text NOT LIKE '%marked_by%'
  AND public.portal_dispatch_detail(:DL_NOTE)::text NOT LIKE '%driver%',
  'decision D8: delivery_marked_by is recorded in the table and never shown to an outsider');

SELECT qa('D28 and the caller''s OWN inbound load is still not shown at all',
  public.portal_dispatch_detail(:DL_P1) IS NULL,
  'the re-emission must not have dropped the `o.contact_id is distinct from portal_caller()` line - which is why this file asserts it after the re-emission and not only before');

-- ── Put everything back ──────────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

DELETE FROM public.module_activities
 WHERE action = 'dispatch_delivery_marked'
   AND record_id IN (:ORD_S1, :ORD_P1, :ORD_S2);
DELETE FROM public.dispatch_items WHERE dispatch_id::text LIKE 'df000000-%';
DELETE FROM public.order_dispatches WHERE id::text LIKE 'df000000-%';
DELETE FROM public.employee_roles WHERE id::text LIKE 'e9100000-%';

UPDATE public.profiles
   SET employee_role_id = nullif(:'agent_role_before', '')::uuid
 WHERE id = :PROF_AGENT_A;

-- Both orders go back to the status this file found them in, not to a status
-- this file thinks is tidy. Trigger off, because the real one may be Closed
-- and Closed has no outgoing pair.
ALTER TABLE public.orders DISABLE TRIGGER trg_enforce_order_status_transition;
UPDATE public.orders SET status = :'s1_orig' WHERE id = :ORD_S1;
UPDATE public.orders SET status = :'p1_orig' WHERE id = :ORD_P1;
ALTER TABLE public.orders ENABLE TRIGGER trg_enforce_order_status_transition;

SELECT qa('V99 the file put the tenant back as it found it',
  (SELECT count(*) FROM public.order_dispatches WHERE id::text LIKE 'df000000-%') = 0
  AND (SELECT count(*) FROM public.employee_roles WHERE id::text LIKE 'e9100000-%') = 0
  AND (SELECT employee_role_id FROM public.profiles WHERE id = :PROF_AGENT_A)
      IS NOT DISTINCT FROM nullif(:'agent_role_before', '')::uuid
  AND public.account_timezone(:ACCT_A::uuid) = :'tz_a'
  AND (SELECT status FROM public.orders WHERE id = :ORD_S2) = :'s2_before'
  AND (SELECT status FROM public.orders WHERE id = :ORD_S1) = :'s1_orig'
  AND (SELECT status FROM public.orders WHERE id = :ORD_P1) = :'p1_orig',
  'the next file must not fail for something this one left behind');

RESET ROLE;
