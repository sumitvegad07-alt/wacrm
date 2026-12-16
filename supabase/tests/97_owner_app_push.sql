-- ============================================================
-- 2026-12-16 — the owner app and the CRM app shared one push mailbox
-- (migration 20261216180000_owner_app_push_separation.sql)
--
-- send_pending_push() joined push_tokens to notifications on user_id ALONE.
-- The founder is ONE user_id about to carry two apps — the OZZO CRM and the
-- private owner app — so every CRM alert for him would also have rung in the
-- owner app, and every owner alert (OZZO's own books, OZZO's own leads) would
-- have rung inside the CRM app his customers' reps use the same build of.
--
-- Scenarios are recorded with qa() so the runner counts them. An earlier draft
-- of this file used RAISE EXCEPTION only: the run printed a hard ERROR and
-- still reported "All scenarios passed", because nothing had been written to
-- qa_results. A test the tally cannot see is not a test.
--
-- Reuses Tenant A from 00_fixture.sql rather than creating an account: a new
-- auth.users row fires on_auth_user_created, which provisions a WHOLE TENANT
-- and collides with idx_accounts_one_per_owner, silently aborting everything
-- after it. That is the trap 96_punch_notifications.sql dances around; this
-- file avoids it by needing no new login at all.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT  '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN '''aaaa1111-0000-0000-0000-000000000001'''

-- ── pg_net is not installed in the throwaway cluster ──────────────────────
-- send_pending_push() calls net.http_post(). The real extension exists only on
-- Supabase, so without a stub this file could test only a hand-copied version
-- of the join rather than the function that actually ships. Stubbing the one
-- call is what lets the REAL function be exercised here.
CREATE SCHEMA IF NOT EXISTS net;
CREATE OR REPLACE FUNCTION net.http_post(
  url text,
  body jsonb DEFAULT '{}'::jsonb,
  params jsonb DEFAULT '{}'::jsonb,
  headers jsonb DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000
) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;

-- ── Clean slate, so the file re-runs ──────────────────────────────────────
DELETE FROM notifications WHERE recipient_user_id = :ADMIN;
DELETE FROM push_tokens   WHERE user_id = :ADMIN;

-- send_pending_push() is GLOBAL: it considers every unpushed row in the whole
-- database, not this file's. 96_punch_notifications.sql leaves punch alerts
-- sitting unpushed, so 97.6 would be counting their rows too the day somebody
-- registers a device for those users. Stamping them first means this file
-- measures only what this file inserted.
UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL;

-- A phone registered exactly as every phone in the field was, before `app`
-- existed: the column is not named.
INSERT INTO push_tokens (account_id, user_id, expo_token, platform)
VALUES (:ACCT, :ADMIN, 'ExponentPushToken[crm-97]', 'android');

-- The new owner phone.
INSERT INTO push_tokens (account_id, user_id, expo_token, platform, app)
VALUES (:ACCT, :ADMIN, 'ExponentPushToken[owner-97]', 'android', 'ozzo-owner');

-- 97.1 — the row that did not name an app defaulted to the CRM, so no phone
-- already installed moves.
SELECT qa('97.1 existing-style token defaults to ozzo-crm',
  (SELECT count(*) = 1 FROM push_tokens
    WHERE expo_token = 'ExponentPushToken[crm-97]' AND app = 'ozzo-crm'),
  'a token registered without naming app must stay on the CRM');

-- 97.2 — the constraint refuses an app nobody ships.
SELECT qa_refused('97.2 an unknown app is refused', $$
  INSERT INTO push_tokens (account_id, user_id, expo_token, platform, app)
  VALUES ('aaaa0000-0000-0000-0000-000000000001',
          'aaaa1111-0000-0000-0000-000000000001',
          'ExponentPushToken[bogus-97]', 'android', 'something-else')
$$);

-- ── The separation itself ─────────────────────────────────────────────────
INSERT INTO notifications (account_id, recipient_user_id, category, title, body, app)
VALUES (:ACCT, :ADMIN, 'owner_lead', 'New lead', 'Someone filled the form', 'ozzo-owner');

INSERT INTO notifications (account_id, recipient_user_id, category, title, body)
VALUES (:ACCT, :ADMIN, 'team_activity', 'Rep punched in', 'A rep started the day');

-- 97.3 — the owner alert reaches the owner phone, once.
SELECT qa('97.3 owner alert pairs with the owner phone',
  (SELECT count(*) = 1
     FROM notifications n
     JOIN push_tokens t ON t.user_id = n.recipient_user_id AND t.app = n.app
    WHERE n.recipient_user_id = 'aaaa1111-0000-0000-0000-000000000001'
      AND n.app = 'ozzo-owner'
      AND t.expo_token = 'ExponentPushToken[owner-97]'),
  'the owner app must receive its own alerts');

-- 97.4 — and NOT the CRM phone. This is the whole point of the migration.
SELECT qa('97.4 owner alert does not reach the CRM app',
  (SELECT count(*) = 0
     FROM notifications n
     JOIN push_tokens t ON t.user_id = n.recipient_user_id AND t.app = n.app
    WHERE n.recipient_user_id = 'aaaa1111-0000-0000-0000-000000000001'
      AND n.app = 'ozzo-owner'
      AND t.expo_token = 'ExponentPushToken[crm-97]'),
  'OZZO business alerts must never ring in the customer-facing app');

-- 97.5 — and the other direction, which is the one a rep would notice.
SELECT qa('97.5 CRM alert does not reach the owner app',
  (SELECT count(*) = 0
     FROM notifications n
     JOIN push_tokens t ON t.user_id = n.recipient_user_id AND t.app = n.app
    WHERE n.recipient_user_id = 'aaaa1111-0000-0000-0000-000000000001'
      AND n.app = 'ozzo-crm'
      AND t.expo_token = 'ExponentPushToken[owner-97]'),
  'field alerts must not clutter the private app');

-- ── The real function, not a copy of its join ─────────────────────────────
-- 97.6 — two notifications, each with exactly one matching device. This CALLS
-- the shipped function; everything above only described its join.
SELECT qa('97.6 send_pending_push matches one device per alert',
  send_pending_push() = 2,
  'expected exactly two matched messages');

-- 97.7 — everything is stamped, so nothing is reconsidered every minute for
-- ever. 20261216120000 made that true for stale rows; it must stay true for a
-- row whose app has no device registered.
SELECT qa('97.7 no alert is left to retry for ever',
  (SELECT count(*) = 0 FROM notifications
    WHERE recipient_user_id = 'aaaa1111-0000-0000-0000-000000000001'
      AND pushed_at IS NULL),
  'an unstamped row is reconsidered every single minute');

-- ── What the earlier migration added must still be there ──────────────────
-- This migration re-states send_pending_push() in full, so the regression it
-- could cause is silently reverting what 20261216120000 added earlier the SAME
-- DAY. Nobody would notice until a rep said the alerts had gone quiet again.
SELECT qa('97.8 the loud channel survives the rewrite',
  (SELECT prosrc LIKE '%ozzo-alerts-v1%' FROM pg_proc WHERE proname = 'send_pending_push'),
  'Android freezes a channel''s importance at creation; ozzo-alerts-v1 is the only way to be loud');

SELECT qa('97.9 the custom alert sound survives the rewrite',
  (SELECT prosrc LIKE '%ozzo_alert.wav%' FROM pg_proc WHERE proname = 'send_pending_push'),
  'the stock sound is missed in a noisy field');

SELECT qa('97.10 the stale-punch guard survives the rewrite',
  (SELECT prosrc LIKE '%stale%' FROM pg_proc WHERE proname = 'send_pending_push'),
  'a punch synced hours late belongs in the bell but must not ring a phone');

SELECT qa('97.11 the per-app join is in the shipped function',
  (SELECT prosrc LIKE '%t.app%' FROM pg_proc WHERE proname = 'send_pending_push'),
  'without this the whole migration is decorative');

-- ── Clean up ──────────────────────────────────────────────────────────────
DELETE FROM notifications WHERE recipient_user_id = :ADMIN;
DELETE FROM push_tokens   WHERE user_id = :ADMIN;
