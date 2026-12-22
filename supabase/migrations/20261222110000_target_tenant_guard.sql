-- ============================================================
-- Targets: an employee must belong to the target's own account.
--
-- FOUND BY THE DB SUITE, not by review: scenario S14 of
-- supabase/tests/97_target_management.sql asserted that a target naming an
-- employee from another tenant is refused. It was ALLOWED.
--
-- targets.employee_id REFERENCES profiles(id) — and that is all it checks. A
-- plain foreign key is satisfied by ANY profile row, including one belonging to
-- a different company. The shifts tables avoided this with a composite key,
-- (account_id, shift_id) -> shifts(account_id, id); targets did not, and the
-- test caught it.
--
-- RLS already stops one tenant READING another's rows, so this was never a way
-- to see somebody else's data. What it did allow was writing a target that
-- points at a stranger: the row would then be invisible to the account that
-- owns the employee and nameless on the screen of the account that created it.
--
-- The guard goes in the existing BEFORE INSERT OR UPDATE trigger rather than
-- in a composite foreign key, because the composite key would need a new
-- UNIQUE (account_id, id) on `profiles` — a live table on every tenant — and
-- this achieves the same refusal without touching it.
--
-- THE FIVE QUESTIONS
-- 1. What breaks if this is wrong? Only writes to `targets`; nothing else
--    calls this function.
-- 2. What existing data does it touch? None. A BEFORE trigger judges new rows.
-- 3. Second FK to a table already referenced? No FK is added.
-- 4. Can an existing row fail the new rule? Only if a cross-tenant target was
--    already saved while the hole was open. The check at the foot of this file
--    reports any; it does NOT delete them, because deciding what to do with
--    somebody's typed-in target is the account owner's call, not a migration's.
-- 5. Rolled back? Re-run 20261218210000's version of this function.
-- ============================================================

create or replace function public.target_validate_measure()
returns trigger
language plpgsql
as $$
declare
  k text;
  parent text := public.report_module_parent(new.report_module);
begin
  -- The employee must be in THIS account. A bare FK to profiles(id) is
  -- satisfied by any tenant's profile; this is what S14 caught.
  if not exists (
    select 1 from public.profiles p
     where p.id = new.employee_id
       and p.account_id = new.account_id
  ) then
    raise exception 'That employee does not belong to this account'
      using errcode = '23514';
  end if;

  -- Same reasoning for who created it.
  if new.created_by is not null and not exists (
    select 1 from public.profiles p
     where p.id = new.created_by
       and p.account_id = new.account_id
  ) then
    raise exception 'The creating profile does not belong to this account'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.report_registry_measures m
     where m.module_name in (new.report_module, coalesce(parent, new.report_module))
       and m.key = new.measure_key
  ) then
    raise exception 'Unknown measure %.% — targets may only use measures the reports already expose',
      new.report_module, new.measure_key
      using errcode = '23514';
  end if;

  -- Injected at read time; storing them lets a target contradict its own period.
  if new.filters ? 'user' or new.filters ? 'date_range' then
    raise exception 'filters may not contain user or date_range — both are applied when the target is read'
      using errcode = '23514';
  end if;

  for k in select jsonb_object_keys(new.filters) loop
    if not exists (
      select 1 from public.report_registry_filters f
       where f.module_name in (new.report_module, coalesce(parent, new.report_module))
         and f.key = k
    ) then
      raise exception 'Unknown filter %.% — targets may only narrow by filters the reports already expose',
        new.report_module, k
        using errcode = '23514';
    end if;
  end loop;

  new.updated_at := now();
  return new;
end;
$$;

-- Report anything the open hole already let through. Deliberately a NOTICE and
-- not a DELETE: a target somebody typed is theirs to keep or remove.
do $do$
declare
  n integer;
begin
  select count(*) into n
    from public.targets t
    left join public.profiles p
      on p.id = t.employee_id and p.account_id = t.account_id
   where p.id is null;

  if n > 0 then
    raise notice 'WARNING: % existing target(s) name an employee from another account. They are left in place; review them.', n;
  else
    raise notice 'No cross-tenant targets exist.';
  end if;
end
$do$;
