-- ============================================================
-- 2026-12-16 — a punch-in told nobody
-- (migration 20261216120000_punch_notifications_and_loud_push.sql)
--
-- A rep punching in produced no notification of any kind: there was no trigger
-- on tracking_sessions and no attendance branch in the generator. These
-- scenarios pin the parts that are easy to get wrong and invisible when wrong:
--
--   * the chain. Attendance reaches EVERY manager above the rep, not just the
--     direct one the team_activity rule uses, plus every admin.
--   * the punch-out transition. Without the WHEN clause on the trigger, every
--     later write to a closed session (end_reason, odometer, photos) would fire
--     another "punched out".
--   * the stale guard. A punch synced hours late belongs in the bell but must
--     never ring a phone, and the guard must be punch-only -- an outbox backlog
--     must not silence announcements.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT   '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN  '''aaaa1111-0000-0000-0000-000000000001'''
\set REP    '''aaaa1111-0000-0000-0000-000000000002'''
\set REPUID '''11110000-0000-0000-0000-000000000002'''
\set TL     '''aaaa1111-0000-0000-0000-00000000000b'''
\set AM     '''aaaa1111-0000-0000-0000-00000000000c'''
\set TLUID  '''11110000-0000-0000-0000-00000000000b'''
\set AMUID  '''11110000-0000-0000-0000-00000000000c'''
\set MROLE  '''eeee1111-0000-0000-0000-00000000000d'''
\set SESS   '''96960000-0000-0000-0000-000000000001'''

-- ── Clean slate, so the file re-runs ──────────────────────────────────────
DELETE FROM notifications          WHERE account_id = :ACCT;
DELETE FROM notification_outbox    WHERE account_id = :ACCT;
DELETE FROM notification_preferences WHERE account_id = :ACCT;
DELETE FROM location_pings         WHERE session_id = :SESS;
DELETE FROM tracking_sessions      WHERE account_id = :ACCT;
UPDATE profiles SET manager_id = NULL, employee_role_id = NULL WHERE account_id = :ACCT;
DELETE FROM profiles WHERE id IN (:TL, :AM);
DELETE FROM employee_roles WHERE id = :MROLE;
-- by owner_user_id too: a half-provisioned account from an aborted run blocks
-- the auth.users delete below.
DELETE FROM accounts  WHERE owner_user_id IN (:TLUID, :AMUID);
DELETE FROM auth.users WHERE id IN (:TLUID, :AMUID);

-- ── A three-level chain: rep -> TL -> AM, inside Tenant A ─────────────────
-- 00_fixture.sql re-enables on_auth_user_created on its last line, and that
-- trigger provisions a WHOLE TENANT per new login -- which collides with
-- idx_accounts_one_per_owner and silently aborts everything below. Disable it
-- around the insert exactly as the fixture does.
ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;
INSERT INTO auth.users(id, email) VALUES
 (:TLUID, 'tl-a@test.local'),
 (:AMUID, 'am-a@test.local');
ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created;

INSERT INTO profiles(id, user_id, full_name, email, account_id, account_role) VALUES
 (:TL, :TLUID, 'TL A', 'tl-a@test.local', :ACCT, 'agent'),
 (:AM, :AMUID, 'AM A', 'am-a@test.local', :ACCT, 'agent');

UPDATE profiles SET manager_id = :TL WHERE id = :REP;
UPDATE profiles SET manager_id = :AM WHERE id = :TL;

-- TL and AM are plain agents, so they need the right explicitly. Admin A is
-- all-true by account_role, which is what P5 checks.
INSERT INTO employee_roles(id, account_id, name, permissions) VALUES
 (:MROLE, :ACCT, 'QA Manager 96', '{"receive_attendance_notifications": true}'::jsonb);
UPDATE profiles SET employee_role_id = :MROLE WHERE id IN (:TL, :AM);

-- ── P1: the punch-in trigger fires exactly once ───────────────────────────
-- policy_version belongs to tracking_consent, the table defined just above this
-- one in migration 035 -- not to tracking_sessions.
INSERT INTO tracking_sessions (id, account_id, user_id, started_at, device_id)
VALUES (:SESS, :ACCT, :REPUID, now(), 'qa-device-96');

SELECT qa('P1 a punch-in emits one outbox row',
  (SELECT count(*) FROM notification_outbox
    WHERE event_type = 'punch_in' AND account_id = :ACCT) = 1);

-- ── P2-P6: fan-out ────────────────────────────────────────────────────────
-- The worker is called in its OWN statement: a single SELECT that both calls it
-- and counts rows reads the snapshot from BEFORE the insert, every time.
SELECT process_notification_outbox();

SELECT qa('P2 the direct manager is notified',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in' AND recipient_user_id = :TL));

SELECT qa('P3 the manager TWO levels up is notified',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in' AND recipient_user_id = :AM));

SELECT qa('P4 the rep is not told about their own punch',
  NOT EXISTS (SELECT 1 FROM notifications
               WHERE event_type = 'punch_in' AND recipient_user_id = :REP));

SELECT qa('P5 the account admin is notified without an explicit right',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in' AND recipient_user_id = :ADMIN));

SELECT qa('P6 the body names the rep and the punch time',
  (SELECT body FROM notifications
    WHERE event_type = 'punch_in' AND recipient_user_id = :TL LIMIT 1)
  LIKE 'Agent A punched in at %');

SELECT qa('P7 a fresh punch is not marked stale',
  (SELECT data->>'stale' FROM notifications
    WHERE event_type = 'punch_in' AND recipient_user_id = :TL LIMIT 1) = 'false');

-- ── P8: punch-out fires on the transition only ────────────────────────────
UPDATE tracking_sessions SET ended_at = now()        WHERE id = :SESS;
UPDATE tracking_sessions SET end_reason = 'manual'   WHERE id = :SESS;
UPDATE tracking_sessions SET ended_at = now()        WHERE id = :SESS;  -- already closed

SELECT qa('P8 punch_out is emitted once, not on every later write',
  (SELECT count(*) FROM notification_outbox
    WHERE event_type = 'punch_out' AND account_id = :ACCT) = 1);

-- ── P9-P10: mute is per person ────────────────────────────────────────────
INSERT INTO notification_preferences(account_id, user_id, category, muted) VALUES
 (:ACCT, :TL, 'attendance', true);
SELECT process_notification_outbox();

SELECT qa('P9 a muted manager gets nothing',
  NOT EXISTS (SELECT 1 FROM notifications
               WHERE event_type = 'punch_out' AND recipient_user_id = :TL));

SELECT qa('P10 muting one person does not silence the others',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_out' AND recipient_user_id = :AM));

-- ── P11: an inactive manager is skipped, but does not hide their boss ─────
DELETE FROM notifications       WHERE account_id = :ACCT;
DELETE FROM notification_preferences WHERE account_id = :ACCT;
UPDATE profiles SET status = 'inactive' WHERE id = :TL;
UPDATE notification_outbox SET status = 'pending', processed_at = NULL WHERE account_id = :ACCT;
SELECT process_notification_outbox();

SELECT qa('P11 an inactive direct manager is skipped',
  NOT EXISTS (SELECT 1 FROM notifications WHERE recipient_user_id = :TL));

SELECT qa('P12 the chain continues through them to the manager above',
  EXISTS (SELECT 1 FROM notifications WHERE recipient_user_id = :AM));

UPDATE profiles SET status = 'active' WHERE id = :TL;

-- ── P13: re-processing never duplicates ───────────────────────────────────
SELECT count(*) AS n_before FROM notifications WHERE account_id = :ACCT
\gset
SELECT process_notification_outbox();
SELECT qa('P13 re-running the worker creates no duplicates',
  (SELECT count(*) FROM notifications WHERE account_id = :ACCT) = :n_before);

-- ── P14-P16: the stale guard ──────────────────────────────────────────────
-- A punch that only reached the server five hours later.
DELETE FROM notifications WHERE account_id = :ACCT;
INSERT INTO notification_outbox (account_id, event_type, record_id, record_snapshot, actor_user_id, occurred_at)
VALUES (:ACCT, 'punch_in', :SESS,
        jsonb_build_object('user_id', :REPUID, 'started_at', (now() - interval '5 hours')),
        :REPUID, now() - interval '5 hours');
SELECT process_notification_outbox();

SELECT qa('P14 a five-hour-old punch is marked stale',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in' AND data->>'stale' = 'true'));

SELECT qa('P15 it is still in the bell, not dropped',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in' AND recipient_user_id = :AM));

-- P16: the guard must be PUNCH-ONLY. An outbox backlog, a stuck cron, a long
-- deploy -- any of those can leave an ordinary event sitting for hours, and
-- silencing an assignment or an announcement because of that would be a far
-- worse bug than the one the guard fixes. So: an equally old lead_created must
-- NOT be marked stale.
INSERT INTO notification_outbox (account_id, event_type, record_id, record_snapshot, actor_user_id, occurred_at)
VALUES (:ACCT, 'lead_created', :SESS,
        jsonb_build_object('user_id', :REPUID, 'name', 'Backlogged Lead'),
        :REPUID, now() - interval '5 hours');
SELECT process_notification_outbox();

SELECT qa('P16 an equally old lead alert is NOT marked stale',
  (SELECT count(*) FROM notifications
    WHERE event_type = 'lead_created' AND COALESCE(data->>'stale','false') = 'false') > 0);

SELECT qa('P17 nothing but a punch is ever marked stale',
  NOT EXISTS (SELECT 1 FROM notifications
               WHERE event_type NOT IN ('punch_in','punch_out')
                 AND data->>'stale' = 'true'));

-- ── Leave the account as we found it, for files that run after this one ───
UPDATE profiles SET manager_id = NULL, employee_role_id = NULL WHERE account_id = :ACCT;
DELETE FROM profiles WHERE id IN (:TL, :AM);
DELETE FROM employee_roles WHERE id = :MROLE;
DELETE FROM auth.users WHERE id IN (:TLUID, :AMUID);
DELETE FROM notifications       WHERE account_id = :ACCT;
DELETE FROM notification_outbox WHERE account_id = :ACCT;
DELETE FROM tracking_sessions   WHERE account_id = :ACCT;
