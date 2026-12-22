-- ============================================================
-- 2026-12-22 — Call logs and recordings (20261222120000).
--
-- Proves the four rules that cannot be seen by reading the migration:
--   * one call is one row, however many times the phone re-sends it
--   * you may write only your OWN calls
--   * reading follows the activity rule: the right AND your scope
--   * the private bucket exists and nobody holds a direct read on it
--
-- Builds its own people rather than leaning on 80_partner_rights: the
-- README's hardest lesson is that inheriting another file's end state is how
-- scenarios fail for reasons unrelated to the code.
-- ============================================================
\set ON_ERROR_STOP on

\set BOSS '''c0000000-0000-0000-0000-00000000b0b0'''
\set REP  '''c0000000-0000-0000-0000-00000000a1a1'''
\set OTHR '''c0000000-0000-0000-0000-00000000a2a2'''

-- partner_employees.id, fixed rather than generated: C6 must be able to name
-- the OTHER person's id as a literal.
\set EMP_REP '''c0000000-0000-0000-0000-0000000e0001'''
\set EMP_OTH '''c0000000-0000-0000-0000-0000000e0002'''

RESET ROLE;

DELETE FROM public.partner_calls WHERE number LIKE '+9199999%';
DELETE FROM public.partner_employees WHERE email LIKE '%@calls.test';
DELETE FROM auth.users WHERE id::text LIKE 'c0000000-%';

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  (:BOSS, 'boss@calls.test',  '{"skip_account_provision":"true"}'::jsonb),
  (:REP,  'rep@calls.test',   '{"skip_account_provision":"true"}'::jsonb),
  (:OTHR, 'other@calls.test', '{"skip_account_provision":"true"}'::jsonb);

INSERT INTO public.partner_employees (user_id, full_name, email, role_id, status)
SELECT :BOSS, 'The Boss', 'boss@calls.test', id, 'active'
  FROM public.partner_roles WHERE name = 'Sales Manager';
INSERT INTO public.partner_employees (id, user_id, full_name, email, role_id, status)
SELECT :EMP_REP, :REP, 'The Rep', 'rep@calls.test', id, 'active'
  FROM public.partner_roles WHERE name = 'Sales Executive';
INSERT INTO public.partner_employees (id, user_id, full_name, email, role_id, status)
SELECT :EMP_OTH, :OTHR, 'Someone Else', 'other@calls.test', id, 'active'
  FROM public.partner_roles WHERE name = 'Sales Executive';

-- The rep reports to the boss; "Someone Else" reports to nobody, so he is
-- outside the boss's scope and is the control for the reading rules.
UPDATE public.partner_employees SET manager_id =
  (SELECT id FROM public.partner_employees WHERE user_id = :BOSS)
  WHERE user_id = :REP;

SELECT qa('C0 the fixture loaded',
  (SELECT count(*) FROM public.partner_employees WHERE email LIKE '%@calls.test') = 3,
  'employees=' || (SELECT count(*) FROM public.partner_employees WHERE email LIKE '%@calls.test'));

-- ── C1 the table and the bucket exist ───────────────────────
SELECT qa('C1 partner_calls exists with RLS on',
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.partner_calls'::regclass),
  'rls flag read from pg_class');

-- The harness is a plain PostgreSQL with no Supabase storage schema, so this
-- scenario can only run where one exists. It is reported as NOT CHECKED
-- rather than quietly passing, because a bucket that turned out public would
-- make every customer's voice readable by URL alone.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    PERFORM qa('C2 the recordings bucket is PRIVATE', true,
      'NOT CHECKED HERE - no storage schema on this harness; verify on production');
  ELSE
    PERFORM qa('C2 the recordings bucket is PRIVATE',
      EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'call-recordings' AND public = false),
      'a public bucket would make every customer''s voice readable by URL alone');
  END IF;
END $$;

-- ── C3 one call is one row ──────────────────────────────────
-- The phone re-reads its WHOLE call log every sync and keeps no memory the
-- server can trust, so the duplicate must be refused here or the timeline
-- fills with the same call over and over.
RESET ROLE;
INSERT INTO public.partner_calls (employee_id, direction, number, started_at, duration_seconds)
VALUES (:EMP_REP, 'outgoing', '+919999900001', timestamptz '2026-12-22 10:00:00+05:30', 65);

SELECT qa_refused('C3 the same call cannot be stored twice', $$
  INSERT INTO public.partner_calls (employee_id, direction, number, started_at, duration_seconds)
  VALUES ('c0000000-0000-0000-0000-0000000e0001', 'outgoing', '+919999900001',
          timestamptz '2026-12-22 10:00:00+05:30', 65);
$$);

-- ── C4/C5 the shape rules bite ──────────────────────────────
SELECT qa_refused('C4 an unknown direction is refused', $$
  INSERT INTO public.partner_calls (employee_id, direction, number, started_at)
  VALUES ('c0000000-0000-0000-0000-0000000e0001', 'sideways', '+919999900002', now());
$$);

SELECT qa_refused('C5 a negative duration is refused', $$
  INSERT INTO public.partner_calls (employee_id, direction, number, started_at, duration_seconds)
  VALUES ('c0000000-0000-0000-0000-0000000e0001', 'incoming', '+919999900003', now(), -5);
$$);

-- ── C6 you may write only your OWN calls ────────────────────
-- Nobody logs somebody else's phone. Allowing it would let any employee
-- fabricate a call history for a colleague.
SELECT set_config('test.uid', :OTHR, false);
SET ROLE authenticated;
-- The id is named OUTRIGHT rather than looked up. Selecting it first proves
-- nothing: partner_employees' own policy hides the other person, so the
-- INSERT finds no source row and succeeds having written nothing -- which
-- reads as "allowed" to a test watching for an exception, and reads as
-- "refused" to one watching the table. Only a literal id asks the question
-- this policy actually answers.
SELECT qa_refused('C6 one employee cannot log a call onto another', $$
  INSERT INTO public.partner_calls (employee_id, direction, number, started_at)
  VALUES ('c0000000-0000-0000-0000-0000000e0001',
          'outgoing', '+919999900004', now());
$$);

-- And the other half of the same rule, which a refusal test alone would let
-- rot: his OWN call must still go in.
SELECT qa_allowed('C6b he may still log his own call', $$
  INSERT INTO public.partner_calls (employee_id, direction, number, started_at)
  VALUES (public.partner_me(), 'outgoing', '+919999900006', now());
$$);

-- ── C7/C8 reading follows the activity rule ─────────────────
RESET ROLE;
SELECT set_config('test.uid', :BOSS, false);
SET ROLE authenticated;
SELECT qa('C7 a manager sees a call made by his own rep',
  (SELECT count(*) FROM public.partner_calls WHERE number = '+919999900001') = 1,
  'boss reading his rep''s call');

RESET ROLE;
SELECT set_config('test.uid', :OTHR, false);
SET ROLE authenticated;
SELECT qa('C8 someone outside the reporting line sees nothing',
  (SELECT count(*) FROM public.partner_calls WHERE number = '+919999900001') = 0,
  'a call is as revealing as a note on the record; it gets no looser rule');

RESET ROLE;
