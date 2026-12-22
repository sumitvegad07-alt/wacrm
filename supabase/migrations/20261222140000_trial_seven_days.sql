-- ============================================================================
-- Free sign-up trial: 10 days -> 7 days.
--
-- Founder's instruction, 2026-12-22: "from now by default our new sign up
-- (trial account) will be for 7 days only not 10 days."
--
-- WHY THIS IS A PATCH AND NOT A FRESH `CREATE OR REPLACE`
-- `handle_new_user` is the signup trigger: it provisions the account, the
-- owner profile, the plan's module_settings and every master default. It has
-- been redefined by at least five migrations (038, 20260901120000,
-- 20260929153000, and the portal/commercial work since), and the same pattern
-- that bit `execute_report` applies here — the body running on production is
-- not guaranteed to be the newest body in this repo. Re-stating the whole
-- function from the newest file in git would silently roll back anything
-- applied straight to the database.
--
-- So this reads the LIVE body with pg_get_functiondef, changes the one literal
-- it came for, and puts it back. Everything else about the function is carried
-- across untouched, whatever it currently is.
--
-- Five questions, per docs/engineering/WORKING-AGREEMENT.md:
--  1. Second FK between two tables?           No. No DDL at all.
--  2. Does a touched column appear in a       `subscription_expires_at` does, but
--     .select() string in either repo?        its TYPE and MEANING are unchanged;
--                                             only the value a brand-new row gets.
--  3. New trigger/policy/constraint on a      No. The trigger already exists; its
--     written table?                          function body changes by 3 chars.
--  4. Can an existing row fail a new rule?    No. Accounts already created keep the
--                                             expiry they were given — this is not
--                                             retrospective, which is what "from now"
--                                             means.
--  5. A tenant who has not configured this?   Nothing happens. It only runs on signup.
--
-- Reversible: run this file again with '7 days' and '10 days' swapped.
-- ============================================================================

do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef(p.oid)
    into v_def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'handle_new_user';

  if v_def is null then
    raise exception 'public.handle_new_user() not found — signup is already broken, fix that first';
  end if;

  -- Both spellings, because a hand-applied patch may have normalised the
  -- whitespace. `interval` is case-insensitive in SQL but the literal is not.
  v_new := replace(v_def, 'interval ''10 days''', 'interval ''7 days''');
  v_new := replace(v_new, 'INTERVAL ''10 days''', 'INTERVAL ''7 days''');

  if v_new = v_def then
    -- Not an error: it is already 7 days, or someone has since written the
    -- expiry a different way. Say so loudly rather than pretending to succeed.
    raise warning 'handle_new_user has no 10-day trial literal; nothing changed. Check the trial length by hand.';
    return;
  end if;

  execute v_new;
  raise notice 'handle_new_user: new sign-up trials are now 7 days.';
end
$$;
