-- ============================================================
-- 2026-12-27: AI Bundle, Snap & Speak (20261227180000).
--
-- The questions this answers, in order of what they would cost:
--   1. Can a company get AI entries nobody sold it, by any path a tenant holds?
--   2. Can it get more than its limit: two users, one last entry, a retry?
--   3. Can one person run up OZZO's AI bill with failures, which are free to them?
--   4. Does a person lose an entry they did not use?
--
-- Refusals are checked by their CODE (or SQLSTATE), never by "something failed".
--
-- The file makes two companies of its own and deletes them at the end, so the
-- shared tenants are never touched. Deleting them is also the cascade scenario.
-- ============================================================
\set ON_ERROR_STOP on

\set C '''cafe0000-0000-0000-0000-0000000000a1'''
\set D '''cafe0000-0000-0000-0000-0000000000a2'''
\set ADM '''cafe1111-0000-0000-0000-000000000001'''
\set U1 '''cafe1111-0000-0000-0000-000000000002'''
\set U2 '''cafe1111-0000-0000-0000-000000000003'''
\set DADM '''cafe1111-0000-0000-0000-000000000004'''
\set ROLE_ALLSIX '''cafe2222-0000-0000-0000-000000000001'''
\set ROLE_ONE '''cafe2222-0000-0000-0000-000000000002'''

RESET ROLE;

-- Read from the catalog before anything below grants or applies anything: the
-- migration itself must hand these three to the server.
SELECT qa('AI00 the migration lets the server call reserve, finish and admin_usage',
  count(*) = 3, coalesce(string_agg(p.proname, ','), 'none'))
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('ai_bundle_reserve', 'ai_bundle_finish', 'ai_bundle_admin_usage')
   AND has_function_privilege('service_role', p.oid, 'EXECUTE');

-- ── Tools ────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.id(n int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('a1b00000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;

/** Run a statement as an API role. 'ok:<rows>' or the SQLSTATE. */
CREATE FUNCTION pg_temp.try_as(p_role text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('role', p_role, true);
  EXECUTE p_sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('role', 'none', true);
  RETURN 'ok:' || n;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END $$;

/** ai_bundle_reserve exactly as the server calls it: as service_role. */
CREATE FUNCTION pg_temp.res(p_acct uuid, p_user uuid, n int, p_type text DEFAULT 'customer', p_kind text DEFAULT 'photo')
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('role', 'service_role', true);
  r := public.ai_bundle_reserve(p_acct, p_user, pg_temp.id(n), p_type, p_kind);
  PERFORM set_config('role', 'none', true);
  RETURN r;
END $$;

/** 'ok' or the refusal code. */
CREATE FUNCTION pg_temp.code(p_acct uuid, p_user uuid, n int, p_type text DEFAULT 'customer', p_kind text DEFAULT 'photo')
RETURNS text LANGUAGE sql AS
$$ SELECT CASE WHEN (r->>'ok')::boolean THEN 'ok' ELSE r->>'code' END FROM pg_temp.res(p_acct, p_user, n, p_type, p_kind) r $$;

CREATE FUNCTION pg_temp.fin(p_acct uuid, n int, p_outcome text, p_strong boolean DEFAULT false, p_cost numeric DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('role', 'service_role', true);
  r := public.ai_bundle_finish(p_acct, pg_temp.id(n), p_outcome, p_strong, 'model-' || p_outcome,
                               100, 20, 1.5, p_cost, CASE WHEN p_outcome = 'failed' THEN 'unreadable' END);
  PERFORM set_config('role', 'none', true);
  RETURN r;
END $$;

/** ai_bundle_status as this signed-in person. */
CREATE FUNCTION pg_temp.st(p_user uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('test.uid', p_user::text, true);
  PERFORM set_config('role', 'authenticated', true);
  r := public.ai_bundle_status();
  PERFORM set_config('role', 'none', true);
  RETURN r;
END $$;

/** Clean entries and packs, and C back to a known bundle: 2 seats x p_each. */
CREATE FUNCTION pg_temp.fresh(p_each int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.ai_bundle_usage WHERE account_id::text LIKE 'cafe0000%';
  DELETE FROM public.ai_bundle_packs WHERE account_id::text LIKE 'cafe0000%';
  INSERT INTO public.ai_bundle_accounts AS b (account_id, enabled, seats, entries_per_user)
  VALUES ('cafe0000-0000-0000-0000-0000000000a1', true, 2, p_each)
  ON CONFLICT (account_id) DO UPDATE
    SET enabled = true, seats = 2, entries_per_user = p_each, ends_on = NULL,
        max_voice_seconds = 60, strong_percent = 30;
END $$;

-- Two REAL sessions, for the locks. The first runs p_first and holds its
-- transaction open. The second starts p_second, and only when it is waiting for
-- a lock (or has finished without waiting) does the first commit. Answers what
-- the second got. Every wait has a limit, so a mistake fails and cannot hang.
CREATE EXTENSION IF NOT EXISTS dblink SCHEMA public;
CREATE FUNCTION pg_temp.race(p_first text, p_second text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  c text := format('host=127.0.0.1 port=%s dbname=%L user=%L connect_timeout=5 options=''-c lock_timeout=8000 -c statement_timeout=10000 -c idle_in_transaction_session_timeout=20000''',
                   current_setting('port'), current_database(), session_user);
  v_pid int;
  r text;
BEGIN
  PERFORM public.dblink_connect('aib_a', c), public.dblink_connect('aib_b', c);
  PERFORM public.dblink_exec('aib_a', 'BEGIN');
  PERFORM * FROM public.dblink('aib_a', p_first) t(x text);
  SELECT x INTO v_pid FROM public.dblink('aib_b', 'SELECT pg_backend_pid()') t(x int);
  PERFORM public.dblink_send_query('aib_b', p_second);
  FOR i IN 1..100 LOOP
    PERFORM pg_sleep(0.05), pg_stat_clear_snapshot();
    EXIT WHEN public.dblink_is_busy('aib_b') = 0
      OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = v_pid AND wait_event_type = 'Lock');
  END LOOP;
  PERFORM public.dblink_exec('aib_a', 'COMMIT');
  SELECT x INTO r FROM public.dblink_get_result('aib_b', false) t(x text);
  PERFORM public.dblink_disconnect('aib_a'), public.dblink_disconnect('aib_b');
  RETURN r;
END $$;
CREATE FUNCTION pg_temp.res_sql(p_user uuid, n int) RETURNS text LANGUAGE sql AS
$$ SELECT format('SELECT coalesce(r->>''code'', ''ok'') FROM public.ai_bundle_reserve(''cafe0000-0000-0000-0000-0000000000a1'', %L, %L, ''customer'', ''photo'') r', p_user, pg_temp.id(n)) $$;
CREATE FUNCTION pg_temp.fin_sql(n int, p_outcome text) RETURNS text LANGUAGE sql AS
$$ SELECT format('SELECT public.ai_bundle_finish(''cafe0000-0000-0000-0000-0000000000a1'', %L, %L, false, null, 0, 0, 0, 0, null)::text', pg_temp.id(n), p_outcome) $$;

-- ── Two companies of our own ─────────────────────────────────
ALTER TABLE auth.users DISABLE TRIGGER USER;
DELETE FROM public.profiles WHERE account_id IN (:C, :D);
DELETE FROM public.accounts WHERE id IN (:C, :D);
DELETE FROM auth.users WHERE id IN (:ADM, :U1, :U2, :DADM);
INSERT INTO auth.users (id, email) VALUES
  (:ADM, 'aib-admin@test.local'), (:U1, 'aib-u1@test.local'),
  (:U2, 'aib-u2@test.local'), (:DADM, 'aib-d@test.local');
INSERT INTO public.accounts (id, name, owner_user_id, subscription_plan, module_settings, user_count) VALUES
  (:C, 'AI Bundle C', :ADM, 'CRM_SFA', '{"quotation":true,"expense":true,"payment":true}', 7),
  (:D, 'AI Bundle D', :DADM, 'CRM_SFA', '{"quotation":true,"expense":true,"payment":true}', 7);
INSERT INTO public.employee_roles (id, account_id, name, permissions) VALUES
  (:ROLE_ALLSIX, :C, 'AIB all six', '{"create_contacts":true,"create_leads":true,"create_orders":true,"create_quotations":true,"create_expenses":true,"create_payments":true}'),
  (:ROLE_ONE, :C, 'AIB one', '{"create_contacts":true}');
INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role, employee_role_id) VALUES
  (:ADM, 'AIB Admin', 'aib-admin@test.local', :C, 'admin', NULL),
  (:U1, 'AIB One', 'aib-u1@test.local', :C, 'agent', :ROLE_ALLSIX),
  (:U2, 'AIB Two', 'aib-u2@test.local', :C, 'agent', :ROLE_ONE),
  (:DADM, 'AIB D', 'aib-d@test.local', :D, 'admin', NULL);
ALTER TABLE auth.users ENABLE TRIGGER USER;

-- ── A: off means off ─────────────────────────────────────────
SELECT qa('AI01 a company with no row is off, with zeros',
  s->>'enabled' = 'false' AND s->>'used' = '0' AND s->>'limit' = '0' AND s->>'remaining' = '0'
  AND s ? 'max_voice_seconds' AND s ? 'resets_on', s::text) FROM pg_temp.st(:ADM) s;

SELECT qa('AI02 a company with no row cannot reserve: not_enabled',
  r->>'ok' = 'false' AND r->>'code' = 'not_enabled' AND r->>'limit' = '0', r::text)
  FROM pg_temp.res(:C, :ADM, 1) r;

SELECT qa('AI03 a refusal leaves no usage row',
  (SELECT count(*) FROM public.ai_bundle_usage WHERE account_id = :C) = 0, '');

INSERT INTO public.ai_bundle_accounts (account_id) VALUES (:C);
SELECT qa('AI04 a row is off until somebody switches it on, with the agreed start values',
  pg_temp.code(:C, :ADM, 1) = 'not_enabled'
  AND (SELECT NOT enabled AND entries_per_user = 150 AND max_voice_seconds = 60 AND strong_percent = 30
              AND seats IS NULL AND ends_on IS NULL FROM public.ai_bundle_accounts WHERE account_id = :C), '');

SELECT pg_temp.fresh(5);
SELECT qa('AI05 switched on: status answers this company''s figures',
  s->>'enabled' = 'true' AND s->>'limit' = '10' AND s->>'used' = '0' AND s->>'remaining' = '10'
  AND s->>'max_voice_seconds' = '60', s::text) FROM pg_temp.st(:U2) s;
SELECT qa('AI06 the other company still sees off',
  s->>'enabled' = 'false' AND s->>'limit' = '0', s::text) FROM pg_temp.st(:DADM) s;
SELECT qa('AI07 a signed-in person with no profile sees off, not an error',
  s->>'enabled' = 'false' AND s->>'limit' = '0', s::text)
  FROM pg_temp.st('cafe1111-0000-0000-0000-0000000000ff') s;

-- ── B: nobody but the server ─────────────────────────────────
INSERT INTO public.ai_bundle_packs (account_id, month, entries) VALUES (:C, public.ai_bundle_month(now()), 5);
SELECT pg_temp.code(:C, :ADM, 1) AS seeded \gset
SELECT set_config('test.uid', :ADM, false);

-- First with the table privileges handed back, which is what the harness and
-- Supabase's own defaults do: row-level security must hold by itself.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_bundle_accounts, public.ai_bundle_packs, public.ai_bundle_usage
  TO authenticated, anon;
SET ROLE authenticated;
SELECT (SELECT count(*) FROM public.ai_bundle_accounts) + (SELECT count(*) FROM public.ai_bundle_packs)
     + (SELECT count(*) FROM public.ai_bundle_usage) AS seen \gset
RESET ROLE;
SELECT qa('AI10 with grants in place, RLS alone shows a tenant admin nothing',
  :seen = 0 AND (SELECT count(*) FROM public.ai_bundle_accounts) > 0
  AND (SELECT count(*) FROM public.ai_bundle_packs) > 0 AND (SELECT count(*) FROM public.ai_bundle_usage) > 0,
  'admin saw ' || :seen);
SELECT qa('AI11 with grants in place, RLS alone stops a tenant admin writing',
  got = ARRAY['ok:0','42501','42501','ok:0'], got::text)
  FROM (SELECT ARRAY[
    pg_temp.try_as('authenticated', 'UPDATE public.ai_bundle_accounts SET entries_per_user = 9999 WHERE true'),
    pg_temp.try_as('authenticated', 'INSERT INTO public.ai_bundle_packs(account_id, month, entries) VALUES (''cafe0000-0000-0000-0000-0000000000a1'', ''2026-12-01'', 999)'),
    pg_temp.try_as('authenticated', 'INSERT INTO public.ai_bundle_accounts(account_id, enabled) VALUES (''cafe0000-0000-0000-0000-0000000000a2'', true)'),
    pg_temp.try_as('authenticated', 'DELETE FROM public.ai_bundle_usage WHERE true')] AS got) x;

-- Now do what Supabase's default privileges do to every new function, and apply
-- the migration a second time. It must take all of it back, and lose no data.
DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'ai\_bundle\_%' LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;
SELECT count(*) AS usage_before FROM public.ai_bundle_usage \gset
\ir ../migrations/20261227180000_ai_bundle.sql
\ir ../migrations/20261228120000_ai_bundle_visit.sql
\ir ../migrations/20261228120000_ai_bundle_visit.sql

SELECT qa('AI12 the migration runs twice and loses nothing',
  (SELECT count(*) FROM public.ai_bundle_usage) = :usage_before AND :usage_before > 0
  AND (SELECT enabled FROM public.ai_bundle_accounts WHERE account_id = :C), '');

SELECT qa('AI13 a tenant admin is refused on all three tables: 42501 every time',
  count(*) = 12 AND bool_and(got = '42501'), string_agg(got, ','))
  FROM (SELECT pg_temp.try_as('authenticated', format(s, t)) AS got
          FROM unnest(ARRAY['ai_bundle_accounts','ai_bundle_packs','ai_bundle_usage']) t,
               unnest(ARRAY['SELECT 1 FROM public.%I', 'INSERT INTO public.%I DEFAULT VALUES',
                            'UPDATE public.%I SET account_id = account_id WHERE true',
                            'DELETE FROM public.%I WHERE true']) s) x;
SELECT qa('AI14 so is anon',
  count(*) = 3 AND bool_and(got = '42501'), string_agg(got, ','))
  FROM (SELECT pg_temp.try_as('anon', format('SELECT 1 FROM public.%I', t)) AS got
          FROM unnest(ARRAY['ai_bundle_accounts','ai_bundle_packs','ai_bundle_usage']) t) x;

SELECT qa('AI15 a tenant admin cannot call reserve, finish or admin_usage: 42501',
  got = ARRAY['42501','42501','42501'], got::text)
  FROM (SELECT ARRAY[
    pg_temp.try_as('authenticated', format('SELECT public.ai_bundle_reserve(%L, %L, %L, ''customer'', ''photo'')', :C, :ADM, pg_temp.id(2))),
    pg_temp.try_as('authenticated', format('SELECT public.ai_bundle_finish(%L, %L, ''failed'', false, null, 0, 0, 0, 0, null)', :C, pg_temp.id(1))),
    pg_temp.try_as('authenticated', 'SELECT * FROM public.ai_bundle_admin_usage(''2026-12-01'')')] AS got) x;
SELECT qa('AI16 anon cannot call status: 42501, and a signed-in person can',
  pg_temp.try_as('anon', 'SELECT public.ai_bundle_status()') = '42501'
  AND pg_temp.try_as('authenticated', 'SELECT public.ai_bundle_status()') = 'ok:1', '');
SELECT qa('AI17 status and "nothing left" are the ONLY ai_bundle functions a tenant role can run',
  coalesce(string_agg(DISTINCT p.proname, ','), '') = 'ai_bundle_credits_asked,ai_bundle_status'
  AND bool_and(r.rolname = 'authenticated'), string_agg(r.rolname || ':' || p.proname, ','))
  FROM pg_proc p, pg_roles r
 WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'ai\_bundle\_%'
   AND r.rolname IN ('anon', 'authenticated') AND has_function_privilege(r.oid, p.oid, 'EXECUTE');
SELECT qa('AI18 the server can read and write the tables',
  count(*) = 3 AND bool_and(got LIKE 'ok:%'), string_agg(got, ','))
  FROM (SELECT pg_temp.try_as('service_role', format('UPDATE public.%I SET note = note WHERE true', t)) AS got
          FROM unnest(ARRAY['ai_bundle_accounts','ai_bundle_packs']) t
        UNION ALL SELECT pg_temp.try_as('service_role', 'UPDATE public.ai_bundle_usage SET model = model WHERE true')) x;

-- ── C: right, plan line and module for each record type ──────
SELECT pg_temp.fresh(50);
SELECT qa('AI20 all six are allowed with the right, the line and the module',
  count(*) = 6 AND bool_and(c = 'ok'), string_agg(t || '=' || c, ' '))
  FROM (SELECT t, pg_temp.code(:C, :U1, 100 + o::int, t) c
          FROM unnest(ARRAY['customer','lead','order','quotation','expense','payment']) WITH ORDINALITY u(t, o)) x;
SELECT qa('AI21 with only create_contacts, only customer is allowed: the rest no_right',
  string_agg(c, ',' ORDER BY o) = 'ok,no_right,no_right,no_right,no_right,no_right', string_agg(t || '=' || c, ' '))
  FROM (SELECT t, o, pg_temp.code(:C, :U2, 110 + o::int, t) c
          FROM unnest(ARRAY['customer','lead','order','quotation','expense','payment']) WITH ORDINALITY u(t, o)) x;

UPDATE public.employee_roles SET permissions = permissions - 'create_contacts' WHERE id = :ROLE_ONE;
SELECT qa('AI22 without create_contacts, customer is no_right too',
  pg_temp.code(:C, :U2, 120) = 'no_right', '');
UPDATE public.employee_roles SET permissions = '{"create_contacts":true}' WHERE id = :ROLE_ONE;

DELETE FROM public.ai_bundle_usage WHERE account_id = :C;
UPDATE public.accounts SET subscription_plan = 'CRM' WHERE id = :C;
SELECT qa('AI23 plan CRM: customer, lead, quotation only',
  string_agg(c, ',' ORDER BY o) = 'ok,ok,no_right,ok,no_right,no_right', string_agg(t || '=' || c, ' '))
  FROM (SELECT t, o, pg_temp.code(:C, :U1, 130 + o::int, t) c
          FROM unnest(ARRAY['customer','lead','order','quotation','expense','payment']) WITH ORDINALITY u(t, o)) x;
UPDATE public.accounts SET subscription_plan = 'WFA' WHERE id = :C;
SELECT qa('AI24 plan WFA: customer and expense only',
  string_agg(c, ',' ORDER BY o) = 'ok,no_right,no_right,no_right,ok,no_right', string_agg(t || '=' || c, ' '))
  FROM (SELECT t, o, pg_temp.code(:C, :U1, 140 + o::int, t) c
          FROM unnest(ARRAY['customer','lead','order','quotation','expense','payment']) WITH ORDINALITY u(t, o)) x;
UPDATE public.accounts SET subscription_plan = 'SFA' WHERE id = :C;
SELECT qa('AI25 plan SFA: lead and quotation are refused, even to an admin',
  string_agg(c, ',' ORDER BY o) = 'ok,no_right,ok,no_right,ok,ok', string_agg(t || '=' || c, ' '))
  FROM (SELECT t, o, pg_temp.code(:C, :ADM, 150 + o::int, t) c
          FROM unnest(ARRAY['customer','lead','order','quotation','expense','payment']) WITH ORDINALITY u(t, o)) x;
UPDATE public.accounts SET subscription_plan = 'CRM_SFA' WHERE id = :C;

DELETE FROM public.ai_bundle_usage WHERE account_id = :C;
UPDATE public.accounts SET module_settings = '{"quotation":false,"expense":false,"payment":false}' WHERE id = :C;
SELECT qa('AI26 modules switched off: quotation, expense and payment refused, the rest not',
  string_agg(c, ',' ORDER BY o) = 'ok,ok,ok,no_right,no_right,no_right', string_agg(t || '=' || c, ' '))
  FROM (SELECT t, o, pg_temp.code(:C, :ADM, 160 + o::int, t) c
          FROM unnest(ARRAY['customer','lead','order','quotation','expense','payment']) WITH ORDINALITY u(t, o)) x;
UPDATE public.accounts SET module_settings = '{}' WHERE id = :C;
SELECT qa('AI27 module keys absent: quotation and expense are on, payment is off, as in the apps',
  pg_temp.code(:C, :ADM, 170, 'quotation') = 'ok' AND pg_temp.code(:C, :ADM, 171, 'expense') = 'ok'
  AND pg_temp.code(:C, :ADM, 172, 'payment') = 'no_right', '');
UPDATE public.accounts SET module_settings = '{"quotation":true,"expense":true,"payment":true}' WHERE id = :C;

SELECT qa('AI28 an unknown type, unknown kind or missing id is bad_request',
  got = ARRAY['bad_request','bad_request','bad_request'], got::text)
  FROM (SELECT ARRAY[pg_temp.code(:C, :ADM, 180, 'invoice'), pg_temp.code(:C, :ADM, 181, 'customer', 'video'),
                     public.ai_bundle_reserve(:C, :ADM, NULL, 'customer', 'photo')->>'code'] AS got) x;

-- ── C2: a whole visit in one voice note ──────────────────────
DELETE FROM public.ai_bundle_usage WHERE account_id = :C;
SELECT qa('AI29a a visit needs the right to check in, not the rights of its parts',
  pg_temp.code(:C, :U1, 190, 'visit') = 'no_right', pg_temp.code(:C, :U1, 190, 'visit'));
UPDATE public.employee_roles SET permissions = '{"mobile_visit_checkin":true}' WHERE id = :ROLE_ONE;
SELECT qa('AI29b with the right to check in and nothing else, a visit is allowed',
  pg_temp.code(:C, :U2, 191, 'visit') = 'ok' AND pg_temp.code(:C, :U2, 192, 'order') = 'no_right', '');
UPDATE public.accounts SET subscription_plan = 'CRM' WHERE id = :C;
SELECT qa('AI29c plan CRM has no field visits, even for an admin',
  pg_temp.code(:C, :ADM, 193, 'visit') = 'no_right', '');
UPDATE public.accounts SET subscription_plan = 'WFA' WHERE id = :C;
SELECT qa('AI29d plan WFA has them', pg_temp.code(:C, :U2, 194, 'visit', 'voice') = 'ok', '');
UPDATE public.accounts SET subscription_plan = 'CRM_SFA' WHERE id = :C;
UPDATE public.employee_roles SET permissions = '{"create_contacts":true}' WHERE id = :ROLE_ONE;
SELECT qa('AI29e a visit is counted once, like every other entry',
  (SELECT count(*) = 2 AND bool_and(record_type = 'visit') FROM public.ai_bundle_usage WHERE account_id = :C), '');
SELECT qa('AI29f status tells the phone that a whole visit can be read, only where the bundle is on',
  pg_temp.st(:ADM)->>'visit' = 'true' AND pg_temp.st(:ADM)->>'more' = 'true'
  AND coalesce(pg_temp.st(:DADM)->>'visit', 'false') = 'false' AND coalesce(pg_temp.st(:DADM)->>'more', 'false') = 'false', '');

-- Several expenses, activities and leave: each with its own right, on every plan that has it.
SELECT qa('AI29g the right to add customers is no right for any of the three',
  pg_temp.code(:C, :U2, 195, 'expenses') = 'no_right' AND pg_temp.code(:C, :U2, 196, 'activity') = 'no_right'
  AND pg_temp.code(:C, :U2, 197, 'leave') = 'no_right', '');
UPDATE public.accounts SET subscription_plan = 'CRM' WHERE id = :C;
UPDATE public.employee_roles SET permissions = '{"create_task":true,"view_leaves":true,"create_expenses":true}' WHERE id = :ROLE_ONE;
SELECT qa('AI29h plan CRM: activities and leave yes, expenses no',
  pg_temp.code(:C, :U2, 195, 'expenses') = 'no_right' AND pg_temp.code(:C, :U2, 196, 'activity') = 'ok'
  AND pg_temp.code(:C, :U2, 197, 'leave') = 'ok', '');
UPDATE public.accounts SET subscription_plan = 'WFA' WHERE id = :C;
SELECT qa('AI29i plan WFA: expenses too', pg_temp.code(:C, :U2, 195, 'expenses') = 'ok', '');
UPDATE public.accounts SET subscription_plan = 'CRM_SFA' WHERE id = :C;
UPDATE public.employee_roles SET permissions = '{"create_contacts":true}' WHERE id = :ROLE_ONE;

-- Somebody taps Photo or Speak and nothing is left.
CREATE FUNCTION pg_temp.asked(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  PERFORM set_config('test.uid', p_user::text, true);
  PERFORM set_config('role', 'authenticated', true);
  r := public.ai_bundle_credits_asked()::text;
  PERFORM set_config('role', 'none', true);
  RETURN r;
END $$;
SELECT pg_temp.fresh(5);
SELECT qa('AI29j entries left: nobody is told anything',
  pg_temp.asked(:U1) = 'false' AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE category = 'ai_credits'), '');
SELECT pg_temp.fresh(0);
-- Asked first: one statement does not see the rows it has just written.
SELECT pg_temp.asked(:U1) AS told \gset
SELECT qa('AI29k nothing left: every admin is told, and only the admins of this company',
  :'told' = 'true'
  AND (SELECT count(*) = 1 AND bool_and(n.account_id = :C AND p.user_id = :ADM) FROM public.notifications n
         JOIN public.profiles p ON p.id = n.recipient_user_id WHERE n.category = 'ai_credits'), '');
SELECT qa('AI29l a second try in the same month tells nobody again',
  pg_temp.asked(:U2) = 'false' AND (SELECT count(*) = 1 FROM public.notifications WHERE category = 'ai_credits'), '');
UPDATE public.notifications SET data = '{"month":"2020-01-01"}' WHERE category = 'ai_credits';
SELECT qa('AI29m the admin who taps it is not told by the bell',
  pg_temp.asked(:ADM) = 'false' AND (SELECT count(*) = 1 FROM public.notifications WHERE category = 'ai_credits'), '');
SELECT qa('AI29n a new month is a new message', pg_temp.asked(:U1) = 'true', '');
SELECT qa('AI29o a company without the bundle: nothing', pg_temp.asked(:DADM) = 'false', '');
SELECT qa('AI29p without signing in it cannot be called',
  NOT has_function_privilege('anon', 'public.ai_bundle_credits_asked()', 'EXECUTE'), '');
DELETE FROM public.notifications WHERE category = 'ai_credits';

-- ── D: who the person is ─────────────────────────────────────
SELECT pg_temp.fresh(5);
SELECT qa('AI30 somebody from another company: no_right, even an admin there',
  pg_temp.code(:C, :DADM, 200) = 'no_right', '');
UPDATE public.profiles SET status = 'inactive' WHERE user_id = :U1;
SELECT qa('AI31 a deactivated user cannot reserve (no_right) and sees off',
  pg_temp.code(:C, :U1, 201) = 'no_right' AND pg_temp.st(:U1)->>'enabled' = 'false', '');
UPDATE public.profiles SET status = 'active' WHERE user_id = :U1;
SELECT qa('AI32 and works again when reactivated', pg_temp.code(:C, :U1, 201) = 'ok', '');
UPDATE public.accounts SET deleted_at = now() WHERE id = :C;
SELECT qa('AI33 a deleted company cannot reserve (no_right) and sees off',
  pg_temp.code(:C, :ADM, 202) = 'no_right' AND pg_temp.st(:ADM)->>'enabled' = 'false', '');
UPDATE public.accounts SET deleted_at = NULL WHERE id = :C;

UPDATE public.ai_bundle_accounts SET ends_on = (now() AT TIME ZONE 'Asia/Kolkata')::date WHERE account_id = :C;
SELECT qa('AI34 the last day still works',
  pg_temp.code(:C, :ADM, 203) = 'ok' AND pg_temp.st(:ADM)->>'enabled' = 'true', '');
UPDATE public.ai_bundle_accounts SET ends_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE account_id = :C;
SELECT qa('AI35 the day after, it is off: not_enabled, and zeros',
  pg_temp.code(:C, :ADM, 204) = 'not_enabled' AND s->>'enabled' = 'false' AND s->>'limit' = '0' AND s->>'used' = '0', s::text)
  FROM pg_temp.st(:ADM) s;

SELECT qa('AI36 the last day ends at midnight in India, 18:30 UTC',
  public.ai_bundle_day('2026-12-31 18:29:59+00') = '2026-12-31'
  AND public.ai_bundle_day('2026-12-31 18:30:00+00') = '2027-01-01', '');
SELECT qa('AI37 status and reserve both ask that function for today (read from their source)',
  count(*) = 2, coalesce(string_agg(proname, ','), 'none'))
  FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('ai_bundle_status', 'ai_bundle_reserve')
   AND prosrc LIKE '%ends_on%public.ai_bundle_day(now())%';

-- ── E: the shared limit ──────────────────────────────────────
SELECT pg_temp.fresh(1);
SELECT qa('AI40 the limit is the company''s: two users share it',
  a->>'ok' = 'true' AND a->>'used' = '1' AND a->>'limit' = '2' AND a->>'remaining' = '1' AND a->>'max_voice_seconds' = '60',
  a::text) FROM pg_temp.res(:C, :U1, 300) a;
SELECT qa('AI41 the second user takes the last entry',
  b->>'ok' = 'true' AND b->>'used' = '2' AND b->>'remaining' = '0', b::text) FROM pg_temp.res(:C, :U2, 301) b;
SELECT qa('AI42 nobody can take it again: limit_reached, with the figures',
  r->>'ok' = 'false' AND r->>'code' = 'limit_reached' AND r->>'used' = '2' AND r->>'limit' = '2' AND r->>'remaining' = '0'
  AND pg_temp.code(:C, :U1, 303) = 'limit_reached', r::text) FROM pg_temp.res(:C, :ADM, 302) r;
SELECT qa('AI43 a failed read gives the entry back',
  f->>'used' = '1' AND f->>'remaining' = '1' AND pg_temp.code(:C, :ADM, 302) = 'ok', f::text)
  FROM pg_temp.fin(:C, 300, 'failed') f;
SELECT qa('AI44 the failed one needs a free place to be tried again: limit_reached',
  pg_temp.code(:C, :U1, 300) = 'limit_reached', '');
SELECT qa('AI45 a refused retry does not use up one of its tries',
  (SELECT tries FROM public.ai_bundle_usage WHERE account_id = :C AND request_id = pg_temp.id(300)) = 1, '');

INSERT INTO public.ai_bundle_packs (account_id, month, entries) VALUES
  (:C, public.ai_bundle_month(now()), 3), (:C, public.ai_bundle_month(now()), 1),
  (:C, (public.ai_bundle_month(now()) + interval '1 month')::date, 100),
  (:C, (public.ai_bundle_month(now()) - interval '1 month')::date, 1000);
SELECT qa('AI46 packs add up, for their own month only',
  s->>'limit' = '6' AND s->>'remaining' = '4', s::text) FROM pg_temp.st(:U1) s;
SELECT qa('AI47 the pack''s entries can be used', pg_temp.code(:C, :U1, 304) = 'ok', '');

DELETE FROM public.ai_bundle_packs WHERE account_id = :C;
SELECT qa('AI48 remaining is never below zero when the limit is cut under what is used',
  s->>'used' = '3' AND s->>'limit' = '2' AND s->>'remaining' = '0', s::text) FROM pg_temp.st(:U1) s;

UPDATE public.ai_bundle_accounts SET seats = NULL WHERE account_id = :C;
SELECT qa('AI49 no seats set: the paid user count is used',
  s->>'limit' = '7', s::text) FROM pg_temp.st(:U1) s;
UPDATE public.accounts SET user_count = 0 WHERE id = :C;
UPDATE public.profiles SET status = 'inactive' WHERE user_id = :U2;
SELECT qa('AI50 no paid user count either: the active people are counted',
  s->>'limit' = '2', s::text) FROM pg_temp.st(:U1) s;
UPDATE public.accounts SET user_count = 7 WHERE id = :C;
UPDATE public.profiles SET status = 'active' WHERE user_id = :U2;

-- ── F: retries of one entry ──────────────────────────────────
SELECT pg_temp.fresh(1);
SELECT pg_temp.code(:C, :U1, 400) AS a, pg_temp.fin(:C, 400, 'done') AS b, pg_temp.code(:C, :U1, 401) AS c,
       pg_temp.fin(:C, 401, 'done') AS d \gset z_
SELECT qa('AI60 a done entry sent again needs no free place and is counted once',
  r->>'ok' = 'true' AND r->>'used' = '2' AND r->>'remaining' = '0', r::text) FROM pg_temp.res(:C, :U1, 400) r;
SELECT qa('AI61 a done entry stays done and counted when the retry fails',
  f->>'used' = '2' AND (SELECT state FROM public.ai_bundle_usage WHERE account_id = :C AND request_id = pg_temp.id(400)) = 'done',
  f::text) FROM pg_temp.fin(:C, 400, 'failed') f;
SELECT qa('AI62 three tries for one entry, then too_many_tries',
  a = 'ok' AND b = 'too_many_tries', a || ',' || b)
  FROM (SELECT pg_temp.code(:C, :U1, 400) a, pg_temp.code(:C, :U1, 400) b) x;
SELECT qa('AI63 the same id from another user, type or kind is bad_request',
  got = ARRAY['bad_request','bad_request','bad_request'], got::text)
  FROM (SELECT ARRAY[pg_temp.code(:C, :ADM, 401), pg_temp.code(:C, :U1, 401, 'lead'),
                     pg_temp.code(:C, :U1, 401, 'customer', 'voice')] AS got) x;
SELECT qa('AI64 those three left the entry as it was',
  tries = 1 AND user_id = :U1 AND record_type = 'customer' AND kind = 'photo', '')
  FROM public.ai_bundle_usage WHERE account_id = :C AND request_id = pg_temp.id(401);

INSERT INTO public.ai_bundle_accounts (account_id, enabled, seats, entries_per_user) VALUES (:D, true, 1, 5)
  ON CONFLICT (account_id) DO UPDATE SET enabled = true, seats = 1, entries_per_user = 5;
SELECT qa('AI65 another company using the same id gets its own entry and learns nothing',
  r->>'ok' = 'true' AND r->>'used' = '1' AND r->>'limit' = '5'
  AND (SELECT tries FROM public.ai_bundle_usage WHERE account_id = :C AND request_id = pg_temp.id(401)) = 1, r::text)
  FROM pg_temp.res(:D, :DADM, 401) r;
SELECT pg_temp.fin(:D, 401, 'failed') AS x \gset z_
SELECT qa('AI66 and finishing it does not touch ours',
  (SELECT state FROM public.ai_bundle_usage WHERE account_id = :C AND request_id = pg_temp.id(401)) = 'done'
  AND (SELECT state FROM public.ai_bundle_usage WHERE account_id = :D AND request_id = pg_temp.id(401)) = 'failed', '');

-- ── G: reservations nobody finished ──────────────────────────
SELECT pg_temp.fresh(1);
SELECT pg_temp.code(:C, :U1, 500) AS a, pg_temp.code(:C, :U1, 501) AS b \gset z_
UPDATE public.ai_bundle_usage SET reserved_at = now() - interval '9 minutes' WHERE account_id = :C;
SELECT qa('AI70 a reservation 9 minutes old still holds its place',
  pg_temp.code(:C, :U2, 502) = 'limit_reached', '');
UPDATE public.ai_bundle_usage SET reserved_at = now() - interval '11 minutes'
 WHERE account_id = :C AND request_id = pg_temp.id(500);
SELECT qa('AI71 one 11 minutes old does not',
  pg_temp.st(:U1)->>'used' = '1' AND pg_temp.code(:C, :U2, 502) = 'ok', '');
SELECT qa('AI72 the old one cannot slip back in when the places are gone',
  pg_temp.code(:C, :U1, 500) = 'limit_reached', '');
SELECT qa('AI73 a live reservation sent again keeps its own place at a full limit',
  r->>'ok' = 'true' AND r->>'used' = '2', r::text) FROM pg_temp.res(:C, :U1, 501) r;

-- ── G2: two sessions at the same moment ─────────────────────
SELECT pg_temp.fresh(1);
SELECT pg_temp.code(:C, :ADM, 550) AS a \gset z_
SELECT pg_temp.race(pg_temp.res_sql(:U1, 551), pg_temp.res_sql(:U2, 552)) AS got \gset
SELECT qa('AI74 two sessions ask for the last entry: the second waits, then gets limit_reached',
  :'got' = 'limit_reached' AND (SELECT count(*) FROM public.ai_bundle_usage WHERE account_id = :C) = 2, :'got');

-- 560 is stale and 561, 562 filled the limit. Its late 'done' is being written
-- while the phone sends it again: that retry must see the done.
SELECT pg_temp.fresh(1);
SELECT pg_temp.code(:C, :U1, 560) AS a \gset z_
UPDATE public.ai_bundle_usage SET reserved_at = now() - interval '11 minutes' WHERE account_id = :C;
SELECT pg_temp.code(:C, :U2, 561) AS a, pg_temp.code(:C, :U2, 562) AS b \gset z_
SELECT pg_temp.race(pg_temp.fin_sql(560, 'done'), pg_temp.res_sql(:U1, 560)) AS got \gset
SELECT qa('AI75 a retry waits for the finish of the same entry, and sees that it is done',
  :'got' = 'ok' AND :'z_a' = 'ok' AND :'z_b' = 'ok', :'got');

-- The limit is full. 570 fails while its own retry is waiting, so a place is free
-- by the time the retry goes on. A count taken before the wait would say full.
SELECT pg_temp.fresh(1);
SELECT pg_temp.code(:C, :U1, 570) AS a, pg_temp.code(:C, :U2, 571) AS b \gset z_
SELECT pg_temp.race(pg_temp.fin_sql(570, 'failed'), pg_temp.res_sql(:U1, 570)) AS got \gset
SELECT qa('AI76 a retry counts again after waiting, and takes the place its failed try gave back',
  :'got' = 'ok' AND (SELECT state = 'reserved' AND tries = 2 FROM public.ai_bundle_usage
                      WHERE account_id = :C AND request_id = pg_temp.id(570)), :'got');

-- ── H: 30 tries an hour for one person ───────────────────────
SELECT pg_temp.fresh(50);
SELECT count(*) FILTER (WHERE pg_temp.code(:C, :U1, 600 + n) = 'ok') AS oks FROM generate_series(1, 29) n \gset
SELECT qa('AI80 try 30 is allowed, 31 is too_many_tries, and a colleague is not held up',
  :oks = 29 AND a = 'ok' AND b = 'too_many_tries' AND c = 'ok', :oks || ',' || a || ',' || b || ',' || c)
  FROM (SELECT pg_temp.code(:C, :U1, 630) a, pg_temp.code(:C, :U1, 631) b, pg_temp.code(:C, :U2, 632) c) x;
SELECT qa('AI81 failures count too, although they are free',
  (pg_temp.fin(:C, 601, 'failed') IS NOT NULL) AND pg_temp.code(:C, :U1, 633) = 'too_many_tries', '');
UPDATE public.ai_bundle_usage SET reserved_at = now() - interval '61 minutes' WHERE account_id = :C AND user_id = :U1;
SELECT qa('AI82 an hour later the person can go on', pg_temp.code(:C, :U1, 634) = 'ok', '');

-- 15 old entries, one try each, long ago. Retrying them must run into the limit:
-- a rule that looked at when a row was CREATED would never see these tries.
SELECT pg_temp.fresh(50);
INSERT INTO public.ai_bundle_usage (request_id, account_id, user_id, record_type, kind, month, state, tries, reserved_at, created_at)
SELECT pg_temp.id(700 + n), :C, :U1, 'customer', 'photo', public.ai_bundle_month(now()), 'failed', 1,
       now() - interval '3 hours', now() - interval '3 hours' FROM generate_series(1, 20) n;
SELECT count(*) FILTER (WHERE c = 'ok') AS oks, count(*) FILTER (WHERE c = 'too_many_tries') AS slow
  FROM (SELECT pg_temp.code(:C, :U1, 700 + n) c FROM generate_series(1, 20) n
        UNION ALL SELECT pg_temp.code(:C, :U1, 700 + n) FROM generate_series(1, 20) n) x \gset
SELECT qa('AI83 retrying old entries cannot get round the hour limit',
  :oks <= 30 AND :slow > 0 AND :oks + :slow = 40, :oks || ' ok, ' || :slow || ' refused');

-- ── I: the stronger AI ───────────────────────────────────────
SELECT pg_temp.fresh(5);                      -- limit 10, 30% -> 3 strong
SELECT pg_temp.code(:C, :ADM, 800) a, pg_temp.fin(:C, 800, 'done', true) b,
       pg_temp.code(:C, :ADM, 801) c, pg_temp.fin(:C, 801, 'done', true) d,
       pg_temp.code(:C, :ADM, 802) e, pg_temp.fin(:C, 802, 'done', false) f \gset z_
SELECT qa('AI90 two strong of three used: the stronger AI is still allowed',
  r->>'allow_strong' = 'true', r::text) FROM pg_temp.res(:C, :ADM, 803) r;
SELECT pg_temp.fin(:C, 803, 'done', true) AS a \gset z_
SELECT qa('AI91 three of three: no more strong reads, but the entry itself is fine',
  r->>'ok' = 'true' AND r->>'allow_strong' = 'false', r::text) FROM pg_temp.res(:C, :ADM, 804) r;
UPDATE public.ai_bundle_accounts SET strong_percent = 31 WHERE account_id = :C;
SELECT qa('AI92 part of an entry is rounded up: 31% of 10 is 4',
  r->>'allow_strong' = 'true', r::text) FROM pg_temp.res(:C, :ADM, 805) r;
UPDATE public.ai_bundle_accounts SET strong_percent = 0 WHERE account_id = :C;
SELECT qa('AI93 0% means never', r->>'allow_strong' = 'false', r::text) FROM pg_temp.res(:C, :ADM, 806) r;

-- A strong read that failed is free to the customer and paid for by OZZO.
SELECT pg_temp.fresh(5);                      -- limit 10, 30% -> 3 strong
SELECT pg_temp.code(:C, :ADM, 810) a, pg_temp.fin(:C, 810, 'failed', true) b,
       pg_temp.code(:C, :ADM, 811) c, pg_temp.fin(:C, 811, 'failed', true) d,
       pg_temp.code(:C, :ADM, 812) e, pg_temp.fin(:C, 812, 'failed', true) f \gset z_
SELECT qa('AI94 a failed strong read uses the strong share but not an entry',
  r->>'ok' = 'true' AND r->>'allow_strong' = 'false' AND r->>'used' = '1' AND r->>'remaining' = '9', r::text)
  FROM pg_temp.res(:C, :ADM, 813) r;

-- ── J: what it cost ──────────────────────────────────────────
SELECT pg_temp.fresh(5);
SELECT pg_temp.code(:C, :U1, 900, 'customer', 'voice') a, pg_temp.fin(:C, 900, 'failed', true, 10.5) b,
       pg_temp.code(:C, :U1, 900, 'customer', 'voice') c, pg_temp.fin(:C, 900, 'done', false, 0.125) d \gset z_
SELECT qa('AI95 cost, tokens and audio add up over the tries, failures included',
  state = 'done' AND tries = 2 AND cost_paise = 10.625 AND input_tokens = 200 AND output_tokens = 40
  AND audio_seconds = 3.0 AND strong AND model = 'model-done' AND error_code IS NULL AND finished_at IS NOT NULL,
  row_to_json(u)::text) FROM public.ai_bundle_usage u WHERE account_id = :C AND request_id = pg_temp.id(900);
SELECT qa('AI96 finish answers the usage figures under the agreed names',
  f ?& ARRAY['used','limit','remaining','resets_on'] AND f->>'used' = '1' AND f->>'limit' = '10', f::text)
  FROM (SELECT :'z_d'::jsonb f) x;
SELECT qa('AI97 finishing an unknown entry raises P0002, a wrong outcome 22023',
  a = 'P0002' AND b = '22023', a || ',' || b)
  FROM (SELECT pg_temp.try_as('service_role', format('SELECT public.ai_bundle_finish(%L, %L, ''done'', false, null, 0, 0, 0, 0, null)', :C, pg_temp.id(999))) a,
               pg_temp.try_as('service_role', format('SELECT public.ai_bundle_finish(%L, %L, ''maybe'', false, null, 0, 0, 0, 0, null)', :C, pg_temp.id(900))) b) x;
SELECT pg_temp.code(:C, :U1, 901) a, pg_temp.fin(:C, 901, 'failed', false, 1) b,
       pg_temp.code(:C, :U2, 902) c, pg_temp.fin(:C, 902, 'done', false, 2) d \gset z_
SELECT qa('AI98 the admin figures: used by kind, failed, strong, cost of everything',
  seats = 2 AND entry_limit = 10 AND used = 2 AND photo = 1 AND voice = 1 AND failed = 1 AND strong = 1
  AND cost_paise = 13.625 AND last_used_at IS NOT NULL, row_to_json(a)::text)
  FROM public.ai_bundle_admin_usage(public.ai_bundle_month(now())) a WHERE account_id = :C;
SELECT qa('AI99 any day of the month gives that month''s figures',
  used = 2 AND failed = 1 AND cost_paise = 13.625 AND entry_limit = 10, row_to_json(a)::text)
  FROM public.ai_bundle_admin_usage(public.ai_bundle_month(now()) + 14) a WHERE account_id = :C;
SELECT qa('AI101 the admin list has a company with a bundle and no use that month',
  count(*) = 1 AND bool_and(used = 0 AND cost_paise = 0 AND last_used_at IS NULL), count(*)::text)
  FROM public.ai_bundle_admin_usage('2020-01-15') WHERE account_id = :C;
SELECT qa('AI100 the server may call admin_usage',
  pg_temp.try_as('service_role', 'SELECT * FROM public.ai_bundle_admin_usage(''2020-01-01'')') LIKE 'ok:%', '');

-- ── K: the month is India's ──────────────────────────────────
SELECT qa('AI110 the month turns at midnight in India, 18:30 UTC',
  public.ai_bundle_month('2026-12-31 18:29:59+00') = '2026-12-01'
  AND public.ai_bundle_month('2026-12-31 18:30:00+00') = '2027-01-01', '');
SELECT qa('AI111 the stored month and resets_on are India''s',
  u.month = date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date
  AND pg_temp.st(:ADM)->>'resets_on' = to_char(date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 month', 'YYYY-MM-DD'),
  u.month::text) FROM public.ai_bundle_usage u WHERE account_id = :C AND request_id = pg_temp.id(902);

SELECT pg_temp.fresh(1);
INSERT INTO public.ai_bundle_usage (request_id, account_id, user_id, record_type, kind, month, state, tries, reserved_at)
SELECT pg_temp.id(950 + n), :C, :U1, 'customer', 'photo', (public.ai_bundle_month(now()) - interval '1 month')::date,
       CASE WHEN n < 3 THEN 'done' ELSE 'failed' END, 1, now() - interval '40 days' FROM generate_series(1, 3) n;
SELECT qa('AI112 last month''s entries do not count this month',
  s->>'used' = '0' AND s->>'remaining' = '2', s::text) FROM pg_temp.st(:U1) s;
SELECT qa('AI113 last month''s done entry sent again stays in last month',
  r->>'ok' = 'true' AND r->>'used' = '0', r::text) FROM pg_temp.res(:C, :U1, 951) r;
SELECT qa('AI114 last month''s failed entry sent again is paid from this month',
  r->>'ok' = 'true' AND r->>'used' = '1', r::text) FROM pg_temp.res(:C, :U1, 953) r;

SELECT pg_temp.fresh(1);
INSERT INTO public.ai_bundle_usage (request_id, account_id, user_id, record_type, kind, month, reserved_at)
VALUES (pg_temp.id(960), :C, :U1, 'customer', 'photo', (public.ai_bundle_month(now()) - interval '1 month')::date, now() - interval '5 minutes');
SELECT pg_temp.code(:C, :U2, 961) AS a, pg_temp.code(:C, :U2, 962) AS b \gset z_
SELECT qa('AI115 a live reservation of last month holds no place in this one: limit_reached',
  :'z_a' = 'ok' AND :'z_b' = 'ok' AND c = 'limit_reached', c) FROM pg_temp.code(:C, :U1, 960) c;

-- ── L: the tables' own rules, and the end ────────────────────
SELECT qa('AI120 bad settings are refused by the table: 23514 every time',
  count(*) = 9 AND bool_and(got = '23514'), string_agg(got, ','))
  FROM (SELECT pg_temp.try_as('service_role', s) got FROM unnest(ARRAY[
    'UPDATE public.ai_bundle_accounts SET seats = 0 WHERE true',
    'UPDATE public.ai_bundle_accounts SET entries_per_user = 10001 WHERE true',
    'UPDATE public.ai_bundle_accounts SET entries_per_user = -1 WHERE true',
    'UPDATE public.ai_bundle_accounts SET max_voice_seconds = 121 WHERE true',
    'UPDATE public.ai_bundle_accounts SET max_voice_seconds = 4 WHERE true',
    'UPDATE public.ai_bundle_accounts SET strong_percent = 101 WHERE true',
    'INSERT INTO public.ai_bundle_packs(account_id, month, entries) VALUES (''cafe0000-0000-0000-0000-0000000000a1'', ''2026-12-02'', 5)',
    'INSERT INTO public.ai_bundle_packs(account_id, month, entries) VALUES (''cafe0000-0000-0000-0000-0000000000a1'', ''2026-12-01'', 0)',
    'UPDATE public.ai_bundle_usage SET state = ''maybe'' WHERE true']) s) x;

INSERT INTO public.ai_bundle_packs (account_id, month, entries) VALUES (:C, '2026-12-01', 5);
ALTER TABLE auth.users DISABLE TRIGGER USER;
DELETE FROM public.profiles WHERE account_id IN (:C, :D);
DELETE FROM public.accounts WHERE id IN (:C, :D);
DELETE FROM auth.users WHERE id IN (:ADM, :U1, :U2, :DADM);
ALTER TABLE auth.users ENABLE TRIGGER USER;
SELECT qa('AI121 the bundle, packs and usage vanish with their account',
  (SELECT count(*) FROM public.accounts WHERE id IN (:C, :D)) = 0
  AND (SELECT count(*) FROM public.ai_bundle_accounts WHERE account_id IN (:C, :D)) = 0
  AND (SELECT count(*) FROM public.ai_bundle_packs WHERE account_id IN (:C, :D)) = 0
  AND (SELECT count(*) FROM public.ai_bundle_usage WHERE account_id IN (:C, :D)) = 0, '');
DROP EXTENSION dblink;
SELECT set_config('test.uid', '', false);
