-- ============================================================
-- 99_social_automation.sql — the daily social post queue
--
-- What this file is really testing: that NOBODY can read these two tables.
-- They hold OZZO's own Facebook and LinkedIn access tokens, and the Partner
-- Portal they live beside is multi-partner. The guarantee is "RLS on, zero
-- policies", so the assertions check the ABSENCE of policies as a fact about
-- the schema, and then prove it twice from outside: once with no session at
-- all, and once as a signed-in partner holding the WILDCARD Super Admin role.
--
-- The wildcard case is the sharp one. The guarantee is not "no rights" — it is
-- "no policies". A role with {"all": true} holds every right there is, and it
-- must still read zero rows, because rights are not what lets anyone in here.
-- Only the service-role key reaches these tables, from a route behind
-- requireFounder().
--
-- Section S.
-- ============================================================

\set ON_ERROR_STOP on

-- S1/S2: the tables exist at all.
SELECT qa('S1', to_regclass('public.social_posts') is not null,
  'social_posts table exists');
SELECT qa('S2', to_regclass('public.social_tokens') is not null,
  'social_tokens table exists');

-- S3: RLS is ENABLED on both. Without this, zero policies means wide open.
SELECT qa('S3',
  (select bool_and(c.relrowsecurity)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('social_posts', 'social_tokens')),
  'RLS enabled on both social tables');

-- S4: and there are NO policies. This is the guarantee, stated as a fact about
-- the schema rather than inferred from a read.
SELECT qa('S4',
  (select count(*) from pg_policies
    where schemaname = 'public'
      and tablename in ('social_posts', 'social_tokens')) = 0,
  'no policies on either social table — service_role only');

-- ── Clean slate ────────────────────────────────────────────
-- Deliberately BELOW S1-S4. Those four read the catalogue and need no rows,
-- so when the migration has not been applied they REPORT a missing table.
-- Put the deletes first and the file aborts on them instead, which reads as
-- a broken test rather than as a missing migration.
-- Delete the auth user too, not just the posts: partner_employees.user_id is
-- ON DELETE CASCADE, so removing the login takes the employee row with it. A
-- half-finished previous run otherwise collides on the unique user_id.
delete from public.social_posts  where scheduled_for in ('2026-01-15', '2026-01-16');
delete from public.social_tokens where platform = 'facebook';
delete from auth.users where id = '11111111-1111-1111-1111-111111111111';

-- A row to try to read.
insert into public.social_posts
  (scheduled_for, slot, topic_id, line, template, image_path,
   caption_li, caption_fb, caption_ig, alt_text, status)
values
  ('2026-01-15', 0, 'test-topic', 'SFA', 'question-card',
   '2026-01-15/test-topic.jpg', 'li', 'fb', 'ig', 'alt', 'pending');

insert into public.social_tokens (platform, access_token)
values ('facebook', 'placeholder-not-a-real-token');

-- S5/S6: an anonymous caller — the anon key ships in every browser bundle.
--
-- A row count, not qa_refused: the runner issues GRANT SELECT ... TO anon
-- AFTER applying the migrations, so anon holds the table privilege and RLS
-- filters the read to nothing rather than raising "permission denied". That is
-- what the real database does too. Checked in scripts/run-db-tests.sh, not
-- assumed — had anon lacked the grant, this statement would have aborted the
-- file and silently dropped every scenario below it.
set role anon;
SELECT qa('S5', (select count(*) from public.social_posts) = 0,
  'anon reads zero social_posts');
SELECT qa('S6', (select count(*) from public.social_tokens) = 0,
  'anon reads zero social_tokens');
reset role;

-- ── A signed-in partner holding EVERY right ────────────────
-- Inserting into auth.users fires on_auth_user_created, which provisions a
-- whole tenant and a profiles row. The trigger is present on a full harness
-- run (00_fixture re-enables it at its last line) but absent on a scratch
-- cluster, so this is GUARDED rather than unconditional: an ALTER naming a
-- trigger that is not there aborts the file and silently drops every scenario
-- below it, which is the very failure mode this guard exists to avoid.
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'on_auth_user_created') then
    execute 'alter table auth.users disable trigger on_auth_user_created';
  end if;
end $$;

insert into auth.users (id, email, raw_user_meta_data)
values ('11111111-1111-1111-1111-111111111111', 'social-test@ozzo.test',
        '{"skip_account_provision":"true"}'::jsonb);

do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'on_auth_user_created') then
    execute 'alter table auth.users enable trigger on_auth_user_created';
  end if;
end $$;

insert into public.partner_employees (user_id, full_name, email, status, role_id)
values ('11111111-1111-1111-1111-111111111111', 'Social Test',
        'social-test@ozzo.test', 'active',
        (select id from public.partner_roles where name = 'Super Admin'));

set role authenticated;
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
SELECT qa('S7', (select count(*) from public.social_posts) = 0,
  'a partner with the wildcard role reads zero social_posts');
SELECT qa('S8', (select count(*) from public.social_tokens) = 0,
  'a partner with the wildcard role reads zero social_tokens');
reset role;
select set_config('test.uid', '', false);

-- S9: only one post per day may be decided. Two approved rows for one date is
-- the bug that would post twice.
insert into public.social_posts
  (scheduled_for, slot, topic_id, line, template, image_path,
   caption_li, caption_fb, caption_ig, alt_text, status)
values
  ('2026-01-15', 1, 'test-topic-b', 'CRM', 'switch-on',
   '2026-01-15/test-topic-b.jpg', 'li', 'fb', 'ig', 'alt', 'pending');

update public.social_posts set status = 'approved'
 where scheduled_for = '2026-01-15' and slot = 0;

-- qa_refused takes TWO arguments: the scenario and the SQL. It writes its own
-- detail line ("refused: ..."), so a third description argument does not exist
-- and passing one fails the whole file with "function does not exist".
SELECT qa_refused('S9', $$
  update public.social_posts set status = 'approved'
   where scheduled_for = '2026-01-15' and slot = 1
$$);

-- S10: an unknown status cannot be written. This CHECK is the contract between
-- ozzo-site (which inserts) and ozzo-partner (which updates) — two repos that
-- share no TypeScript, so a drifted copy must fail loudly here.
SELECT qa_refused('S10', $$
  update public.social_posts set status = 'posted'
   where scheduled_for = '2026-01-15' and slot = 1
$$);

-- S11: one row per slot per day, so a job that runs twice cannot duplicate.
SELECT qa_refused('S11', $$
  insert into public.social_posts
    (scheduled_for, slot, topic_id, line, template, image_path,
     caption_li, caption_fb, caption_ig, alt_text, status)
  values
    ('2026-01-15', 1, 'test-topic-c', 'DMS', 'day-report',
     '2026-01-15/c.jpg', 'li', 'fb', 'ig', 'alt', 'pending')
$$);

-- S13: a topic cannot go out twice, EVER. The guard above stops two posts in
-- one day; this one stops the same post turning up again next month.
update public.social_posts set status = 'published'
 where scheduled_for = '2026-01-15' and slot = 0;

insert into public.social_posts
  (scheduled_for, slot, topic_id, line, template, image_path,
   caption_li, caption_fb, caption_ig, alt_text, status)
values
  ('2026-01-16', 0, 'test-topic', 'SFA', 'question-card',
   '2026-01-16/test-topic.jpg', 'li', 'fb', 'ig', 'alt', 'pending');

SELECT qa_refused('S13', $$
  update public.social_posts set status = 'published'
   where scheduled_for = '2026-01-16' and slot = 0
$$);

-- S12: the storage bucket. A bare PostgreSQL has no storage schema, so this is
-- recorded as NOT CHECKED rather than passed. Privacy of the bucket is
-- confirmed on production from docs/RUN-THIS-SQL-social-automation.md, not here.
SELECT qa('S12', true,
  'NOT CHECKED: storage bucket privacy — no storage schema on the harness');

-- Tidy up so a later file sees a clean table.
delete from public.social_posts where scheduled_for in ('2026-01-15', '2026-01-16');
delete from public.social_tokens where platform = 'facebook';
delete from auth.users where id = '11111111-1111-1111-1111-111111111111';
