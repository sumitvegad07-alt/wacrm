-- ============================================================
-- Target Management v1
--
-- Spec: docs/engineering/specifications/target-management-v1.md
--
-- ONE measure, ONE employee, ONE period per row. "Fully customisable" is real
-- without a column per target type because WHAT is measured names a row in
-- report_registry_measures and HOW it is narrowed is a filter payload that
-- names rows in report_registry_filters. A target can therefore never measure
-- something the reports cannot, which is the whole point: the target figure and
-- the report figure are the same query.
--
-- THE FIVE QUESTIONS
-- 1. What breaks if this is wrong? Nothing existing. Both tables are new and
--    the module ships off, so a tenant that does not enable it runs no new
--    query and sees no new menu item.
-- 2. What existing data does it touch? None. No column is altered.
-- 3. Second FK to a table already referenced? Deliberately checked, because
--    orders.parent_contact_id broke every order page by being exactly that.
--    targets -> accounts once, profiles twice (employee_id and created_by).
--    TWO FKs TO profiles IS THE RISK HERE: any PostgREST embed of
--    targets->profiles must name the constraint, e.g.
--    profiles!targets_employee_id_fkey. Written down because the UI depends
--    on it.
-- 4. Can an existing row fail a new rule? No; both tables start empty.
-- 5. Rolled back how? Switch module_settings.target off. Full drop order at
--    the foot of this file.
-- ============================================================

-- ── 1. Targets ──────────────────────────────────────────────────────────────
create table if not exists public.targets (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references public.accounts(id) on delete cascade,
  -- Both halves name rows that already exist in the report registry; the
  -- trigger below refuses anything else rather than letting a target quietly
  -- measure nothing.
  report_module text not null,
  measure_key   text not null,
  -- `user` and `date_range` are injected at READ time and must never be stored
  -- here: storing them would let a target disagree with its own period.
  filters       jsonb not null default '{}'::jsonb,
  label         text not null,
  employee_id   uuid not null references public.profiles(id) on delete cascade,
  period_type   text not null check (period_type in ('month', 'quarter', 'year')),
  -- Always the true boundaries of period_type in the ACCOUNT's timezone,
  -- computed by target_period_bounds and never typed by hand.
  period_start  date not null,
  period_end    date not null,
  target_value  numeric(14,2) not null check (target_value > 0),
  notes         text,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (period_end >= period_start)
);

-- One target per person per measure per narrowing per period. The filter
-- payload is part of the key, so Beverages and Snacks can both be set for the
-- same month. jsonb equality is order-insensitive, so the same filter written
-- two ways still collides, which is what we want.
create unique index if not exists targets_unique_idx
  on public.targets (account_id, employee_id, report_module, measure_key, period_start, period_type, filters);

create index if not exists targets_lookup_idx
  on public.targets (account_id, employee_id, period_start, period_end);
create index if not exists targets_period_idx
  on public.targets (account_id, period_type, period_start);

-- ── 2. Achievement, frozen per period ───────────────────────────────────────
create table if not exists public.target_achievements (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references public.accounts(id) on delete cascade,
  target_id       uuid not null references public.targets(id) on delete cascade,
  achieved_value  numeric(14,2) not null default 0,
  achievement_pct numeric(6,2)  not null default 0,
  computed_at     timestamptz not null default now(),
  -- Non-null means FROZEN and never recomputed. This is what stops a reviewed
  -- month changing because somebody edited an old order.
  frozen_at       timestamptz null,
  unique (target_id)
);

-- ── 3. A target may only measure what the reports can ───────────────────────
-- Without this a typo in measure_key produces a target that silently reads 0
-- for ever, which looks like an employee missing their number.
-- Which module a report module borrows its measures from.
--
-- `sales` defines TWO dimensions and NO measures of its own: it reads the
-- orders table and inherits every order measure. Verified against production by
-- calling execute_report with p_module = 'sales' and p_measures =
-- ['net_amount'], which returns a row rather than an error.
--
-- This mirrors execute_report's own fallback. If that function ever learns a
-- second inheriting module, this needs the same entry or targets on it will be
-- refused for a measure the reports happily accept.
create or replace function public.report_module_parent(p_module text)
returns text
language sql
immutable
as $$
  select case p_module when 'sales' then 'order' else null end;
$$;

create or replace function public.target_validate_measure()
returns trigger
language plpgsql
as $$
declare
  k text;
  parent text := public.report_module_parent(new.report_module);
begin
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

drop trigger if exists targets_validate_measure on public.targets;
create trigger targets_validate_measure
  before insert or update on public.targets
  for each row execute function public.target_validate_measure();

-- ── 4. Period boundaries, computed server-side ──────────────────────────────
-- In the ACCOUNT's zone, because a month boundary in UTC is the wrong day for
-- an Indian tenant and would put a 31st-of-the-month order in the next period.
create or replace function public.target_period_bounds(
  p_account_id uuid,
  p_period_type text,
  p_anchor date default null
)
returns table (period_start date, period_end date)
language plpgsql
stable
security invoker
as $$
declare
  anchor date := coalesce(
    p_anchor,
    -- account_timezone(), NOT a name invented here. Verified against
    -- 20261031120000_dashboard_aggregate_rpcs.sql. plpgsql does not resolve
    -- called function names until the line RUNS, so a wrong name here would
    -- have applied cleanly and only failed the first time an admin opened the
    -- form without picking a date.
    (now() at time zone public.account_timezone(p_account_id))::date
  );
begin
  if p_period_type = 'month' then
    period_start := date_trunc('month', anchor)::date;
    period_end   := (date_trunc('month', anchor) + interval '1 month - 1 day')::date;
  elsif p_period_type = 'quarter' then
    period_start := date_trunc('quarter', anchor)::date;
    period_end   := (date_trunc('quarter', anchor) + interval '3 months - 1 day')::date;
  elsif p_period_type = 'year' then
    period_start := date_trunc('year', anchor)::date;
    period_end   := (date_trunc('year', anchor) + interval '1 year - 1 day')::date;
  else
    raise exception 'Unknown period type %', p_period_type using errcode = '22023';
  end if;
  return next;
end;
$$;

-- ── 5. RLS ──────────────────────────────────────────────────────────────────
alter table public.targets enable row level security;
alter table public.target_achievements enable row level security;

-- An employee may always read their OWN targets: the mobile home card is the
-- feature, so it can never depend on a right an admin might not grant.
drop policy if exists targets_select on public.targets;
create policy targets_select on public.targets
  for select to authenticated
  using (
    public.is_account_member(account_id)
    and (
      public.has_permission((select auth.uid()), account_id, 'view_targets')
      or public.has_permission((select auth.uid()), account_id, 'manage_targets')
      or employee_id in (
        select p.id from public.profiles p where p.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists targets_insert on public.targets;
create policy targets_insert on public.targets
  for insert to authenticated
  with check (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_targets')
  );

drop policy if exists targets_update on public.targets;
create policy targets_update on public.targets
  for update to authenticated
  using (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_targets')
  );

drop policy if exists targets_delete on public.targets;
create policy targets_delete on public.targets
  for delete to authenticated
  using (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_targets')
  );

-- Achievement mirrors its parent target's visibility exactly, so a rep who can
-- see a target can see its progress and never anybody else's.
drop policy if exists target_achievements_select on public.target_achievements;
create policy target_achievements_select on public.target_achievements
  for select to authenticated
  using (
    public.is_account_member(account_id)
    and exists (select 1 from public.targets t where t.id = target_id)
  );

drop policy if exists target_achievements_write on public.target_achievements;
create policy target_achievements_write on public.target_achievements
  for all to authenticated
  using (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_targets')
  )
  with check (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_targets')
  );

-- ── ROLLBACK ────────────────────────────────────────────────────────────────
-- Prefer switching module_settings.target off: it hides the feature everywhere
-- and keeps every target anybody already set.
--
--   drop trigger if exists targets_validate_measure on public.targets;
--   drop function if exists public.target_validate_measure();
--   drop function if exists public.target_period_bounds(uuid, text, date);
--   drop function if exists public.report_module_parent(text);
--   drop table if exists public.target_achievements;
--   drop table if exists public.targets;
--
-- Dropping targets destroys every target and every frozen achievement with it.
-- Those are typed by hand and are not recoverable from any other table.
