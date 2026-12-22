-- ============================================================
-- 2026-12-21 — the five owner alert rules
-- (migration 20261217100000_owner_alert_rules.sql)
--
-- These are ONE person's alerts about OZZO's own business: a lead arriving in
-- the partner portal, money landing, a renewal coming up, a tenant in a bad
-- state. They deliberately do NOT go through process_notification_outbox(),
-- which is per-tenant and rights-gated -- putting owner branches in the
-- generator would place owner logic on the path every tenant's notifications
-- take.
--
-- Four rules, not five. "Invoice overdue" is NOT here: platform_invoices has
-- no due_date, so "overdue" is a number of days since the invoice that nobody
-- has chosen yet. Inventing a threshold in a migration would make a
-- collections policy out of a guess.
--
-- Scenarios are recorded with qa() so the runner counts them. The lesson from
-- 97: a file that only RAISEs prints a hard ERROR and still reports "All
-- scenarios passed", because nothing reached qa_results.
--
-- Reuses Tenant A and Admin A from 00_fixture.sql and Admin A's EXISTING
-- auth.users id for the partner employee. A new auth.users row fires
-- on_auth_user_created, which provisions a whole tenant and collides with
-- idx_accounts_one_per_owner, silently aborting everything after it.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT   '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN  '''aaaa1111-0000-0000-0000-000000000001'''
\set AUSER  '''11110000-0000-0000-0000-000000000001'''
\set EMP    '''98880000-0000-0000-0000-000000000001'''
\set LEAD   '''98881111-0000-0000-0000-000000000001'''
\set SUB    '''98882222-0000-0000-0000-000000000001'''
\set PAY    '''98883333-0000-0000-0000-000000000001'''

-- ── clean slate ───────────────────────────────────────────────────────────
DELETE FROM notifications WHERE app = 'ozzo-owner';
DELETE FROM platform_payments     WHERE id = :PAY;
DELETE FROM platform_subscriptions WHERE id = :SUB;
DELETE FROM partner_leads         WHERE id = :LEAD;
DELETE FROM partner_employees     WHERE id = :EMP;

-- The founder is whoever carries is_superadmin, which is the same flag
-- requireSuperadmin() checks. No email and no uuid is written into the rules.
UPDATE profiles SET is_superadmin = true WHERE id = :ADMIN;

INSERT INTO partner_employees (id, user_id, full_name, email, status)
VALUES (:EMP, :AUSER, 'Owner Test', 'owner-test@test.local', 'active');

-- ── 98.1 a new lead rings once, in the owner app only ─────────────────────
INSERT INTO partner_leads (id, name, owner_id) VALUES (:LEAD, 'Alert Test Lead', :EMP);

DO $$
DECLARE n int; v record;
BEGIN
  SELECT count(*) INTO n FROM notifications
   WHERE app = 'ozzo-owner' AND category = 'owner_lead';
  PERFORM qa('98.1 a new lead creates exactly one owner notification', n = 1,
             'got ' || n);

  SELECT * INTO v FROM notifications
   WHERE app = 'ozzo-owner' AND category = 'owner_lead' LIMIT 1;
  PERFORM qa('98.1b it is addressed to the superadmin',
             v.recipient_user_id = 'aaaa1111-0000-0000-0000-000000000001'::uuid,
             coalesce(v.recipient_user_id::text, 'none'));
  PERFORM qa('98.1c it carries the lead name', v.body LIKE '%Alert Test Lead%',
             coalesce(v.body, 'none'));
END $$;

-- ── 98.2 money landing rings once, with the amount ────────────────────────
INSERT INTO platform_payments (id, receipt_no, fy, seq, amount, party_name, account_id)
VALUES (:PAY, 'R-98-1', '2026-27', 9801, 4500, 'Alert Test Party', :ACCT);

DO $$
DECLARE n int; v record;
BEGIN
  SELECT count(*) INTO n FROM notifications
   WHERE app = 'ozzo-owner' AND category = 'owner_money';
  PERFORM qa('98.2 a payment creates exactly one owner notification', n = 1,
             'got ' || n);

  SELECT * INTO v FROM notifications
   WHERE app = 'ozzo-owner' AND category = 'owner_money' LIMIT 1;
  PERFORM qa('98.2b the body carries the amount', v.body LIKE '%4500%',
             coalesce(v.body, 'none'));
END $$;

-- ── 98.3 the daily run does not repeat itself ─────────────────────────────
INSERT INTO platform_subscriptions (id, company_name, start_date, end_date, amount)
VALUES (:SUB, 'Renewing Soon Ltd', current_date - 350, current_date + 5, 25000);

DO $$
DECLARE first_run int; second_run int;
BEGIN
  PERFORM owner_daily_alerts();
  SELECT count(*) INTO first_run FROM notifications
   WHERE app = 'ozzo-owner' AND data->>'key' LIKE 'renewal:%';

  PERFORM owner_daily_alerts();
  SELECT count(*) INTO second_run FROM notifications
   WHERE app = 'ozzo-owner' AND data->>'key' LIKE 'renewal:%';

  PERFORM qa('98.3 a renewal within 15 days is alerted once', first_run = 1,
             'first run made ' || first_run);
  PERFORM qa('98.3b running again the same day adds nothing',
             second_run = first_run, 'second run made ' || second_run);
END $$;

-- ── 98.4 a quiet day says nothing ─────────────────────────────────────────
DO $$
DECLARE before_n int; after_n int;
BEGIN
  DELETE FROM notifications WHERE app = 'ozzo-owner';
  UPDATE platform_subscriptions SET end_date = current_date + 300 WHERE id = '98882222-0000-0000-0000-000000000001';

  SELECT count(*) INTO before_n FROM notifications WHERE app = 'ozzo-owner';
  PERFORM owner_daily_alerts();
  SELECT count(*) INTO after_n FROM notifications WHERE app = 'ozzo-owner';

  PERFORM qa('98.4 nothing due means nothing sent', after_n = before_n,
             'went from ' || before_n || ' to ' || after_n);
END $$;

-- ── 98.5 an alert that cannot be addressed must not block the business ────
DO $$
DECLARE saved boolean;
BEGIN
  UPDATE profiles SET is_superadmin = false WHERE id = 'aaaa1111-0000-0000-0000-000000000001';

  BEGIN
    INSERT INTO partner_leads (id, name, owner_id)
    VALUES ('98881111-0000-0000-0000-000000000002', 'No Owner Lead',
            '98880000-0000-0000-0000-000000000001');
    saved := true;
  EXCEPTION WHEN OTHERS THEN
    saved := false;
  END;

  -- A lead is a customer wanting to buy. Losing one because nobody could be
  -- told about it would be far worse than a missed buzz.
  PERFORM qa('98.5 a lead still saves when there is no owner to tell', saved,
             'insert raised');

  DELETE FROM partner_leads WHERE id = '98881111-0000-0000-0000-000000000002';
  UPDATE profiles SET is_superadmin = true WHERE id = 'aaaa1111-0000-0000-0000-000000000001';
END $$;

-- ── clean up, so the file re-runs ─────────────────────────────────────────
DELETE FROM notifications WHERE app = 'ozzo-owner';
DELETE FROM platform_payments      WHERE id = :PAY;
DELETE FROM platform_subscriptions WHERE id = :SUB;
DELETE FROM partner_leads          WHERE id = :LEAD;
DELETE FROM partner_employees      WHERE id = :EMP;
UPDATE profiles SET is_superadmin = false WHERE id = :ADMIN;
