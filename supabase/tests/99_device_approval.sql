-- ============================================================
-- 2026-12-22 — device approval becomes an account setting
-- (migration 20261222150000_device_approval_optional.sql).
--
-- The founder's complaint was that the SAME phone is asked for approval over
-- and over. The scenarios below pin down what must still be true after the
-- switch exists, because the dangerous failure here is not "an admin is
-- annoyed" — it is "a rejected phone lets itself back in".
--
-- Everything runs as the account's AGENT (auth.uid() = agent-a), because
-- device_register is what the phone calls and it reads auth.uid().
-- ============================================================
\set ON_ERROR_STOP off

\set ACCT_A  '''aaaa0000-0000-0000-0000-000000000001'''
\set AGENT_U '''11110000-0000-0000-0000-000000000002'''
\set AGENT_P '''aaaa1111-0000-0000-0000-000000000002'''

-- Clean slate: earlier files never touch this table, but a re-run of THIS file
-- would otherwise start with the rows it created last time.
DELETE FROM employee_devices WHERE profile_id = :AGENT_P;
UPDATE accounts SET settings = settings - 'device_settings' WHERE id = :ACCT_A;

SELECT set_config('test.uid', :AGENT_U, false);

-- ── 1. Default behaviour is UNCHANGED ───────────────────────────────────────
-- Every tenant has no `device_settings` key at all, so this is the case that
-- decides whether the migration was safe to apply at all.

SELECT qa(
  'device: first phone is trusted',
  (public.device_register('install-1', 'Phone One', 'SM-A076B', 'Android 14', '1.2.0', 'aaaa111122223333') ->> 'status') = 'active'
);

SELECT qa(
  'device: a SECOND phone still waits for an admin',
  (public.device_register('install-2', 'Phone Two', 'SM-A235F', 'Android 13', '1.2.0', 'bbbb111122223333') ->> 'status') = 'pending'
);

-- The whole point of the complaint: opening the app again on a phone that is
-- already known must never create a second row or change the answer.
SELECT qa(
  'device: the same install is recognised, not re-approved',
  (public.device_register('install-1', 'Phone One', 'SM-A076B', 'Android 14', '1.2.0', 'aaaa111122223333') ->> 'matched_by') = 'device_id'
);

SELECT qa(
  'device: re-opening creates no extra row',
  (SELECT count(*) FROM employee_devices WHERE profile_id = :AGENT_P) = 2
);

-- A reinstall loses the install id. The fingerprint is what carries the
-- approval across, and it must carry the EXISTING status, not a fresh one.
SELECT qa(
  'device: a reinstall of an approved phone stays approved',
  (public.device_register('install-1-reinstalled', 'Phone One', 'SM-A076B', 'Android 14', '1.2.0', 'aaaa111122223333') ->> 'status') = 'active'
);

-- ── 2. The switch, turned OFF ───────────────────────────────────────────────
UPDATE accounts
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{device_settings}',
                            '{"require_approval": false}'::jsonb, true)
 WHERE id = :ACCT_A;

SELECT qa(
  'device: with approval off, a new phone is let straight in',
  (public.device_register('install-3', 'Phone Three', 'CPH2745', 'Android 15', '1.2.0', 'cccc111122223333') ->> 'status') = 'active'
);

-- THE RULE THAT MUST SURVIVE THE SWITCH. Turning the gate off is a convenience
-- for new phones; it must not launder a phone an admin deliberately refused.
UPDATE employee_devices SET status = 'rejected'
 WHERE profile_id = :AGENT_P AND device_id = 'install-2';

SELECT qa(
  'device: approval off does NOT un-reject a refused phone',
  (public.device_register('install-2', 'Phone Two', 'SM-A235F', 'Android 13', '1.2.0', 'bbbb111122223333') ->> 'status') = 'rejected'
);

SELECT qa(
  'device: a refused phone stays refused through a reinstall, approval off',
  (public.device_register('install-2-again', 'Phone Two', 'SM-A235F', 'Android 13', '1.2.0', 'bbbb111122223333') ->> 'status') = 'rejected'
);

-- ── 3. Turning it back on ───────────────────────────────────────────────────
UPDATE accounts
   SET settings = jsonb_set(settings, '{device_settings}', '{"require_approval": true}'::jsonb, true)
 WHERE id = :ACCT_A;

SELECT qa(
  'device: switching approval back on pends the next new phone',
  (public.device_register('install-4', 'Phone Four', 'V2253', 'Android 14', '1.2.0', 'dddd111122223333') ->> 'status') = 'pending'
);

-- ── 4. A malformed setting must FAIL CLOSED ─────────────────────────────────
-- A hand-edited settings blob, or a future UI writing the wrong shape, must
-- never be read as "no approval needed". Only an explicit false opens the gate.
UPDATE accounts
   SET settings = jsonb_set(settings, '{device_settings}', '{"require_approval": "nonsense"}'::jsonb, true)
 WHERE id = :ACCT_A;

SELECT qa(
  'device: a malformed setting still requires approval',
  (public.device_register('install-5', 'Phone Five', 'I2501', 'Android 14', '1.2.0', 'eeee111122223333') ->> 'status') = 'pending',
  'fails closed'
);

UPDATE accounts SET settings = settings - 'device_settings' WHERE id = :ACCT_A;
SELECT set_config('test.uid', NULL, false);
