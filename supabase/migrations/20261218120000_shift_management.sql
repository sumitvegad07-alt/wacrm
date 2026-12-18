-- ============================================================================
-- Multiple Shifts — 2026-12-18
--
-- Until now every employee in an account was judged against ONE company-wide
-- shift held in accounts.settings.tracking_settings. A distributor running a
-- night dispatch team alongside a day sales team had to pick one set of
-- timings, so one of the two teams read as Late Start and Short Present every
-- single day. Nothing anywhere recorded somebody coming in EARLY or staying
-- LATE, either: the attendance engine measured the two bad directions and
-- neither of the good ones.
--
-- Spec:  docs/engineering/specifications/shift-management-v1.md
-- Plan:  docs/superpowers/plans/2026-12-18-shift-management.md
-- Tests: supabase/tests/98_shift_management.sql
-- Rollback: docs/engineering/specifications/ROLLBACK-shift-management.md
--
-- ── The five questions (WORKING-AGREEMENT.md) ───────────────────────────────
--
-- 1. SECOND FK BETWEEN THESE TABLES?
--    No. employee_shift_assignments has one FK to profiles and a composite one
--    to shifts; shifts has one to accounts and one to holiday_lists. No table
--    gains a SECOND foreign key to a table it already references, so no
--    PostgREST embed anywhere becomes ambiguous. This is checked explicitly
--    because adding orders.parent_contact_id — a second FK from orders to
--    contacts — broke every order screen for three days.
--
-- 2. DOES A TOUCHED COLUMN APPEAR IN A .select() STRING?
--    No existing column is altered or dropped. accounts.settings is JSONB and
--    is already selected wholesale, so adding keys inside it changes no select
--    string. Both repos were grepped for `tracking_settings` before this
--    shipped.
--
-- 3. NEW TRIGGER / POLICY / CONSTRAINT ON A WRITTEN TABLE?
--    Constraints and policies are on the two NEW tables only. No trigger is
--    added to any existing table. The exclusion constraint is the one piece
--    with real behaviour, and 98_shift_management.sql covers it directly
--    (S13-S16).
--
-- 4. CAN AN EXISTING ROW FAIL THE NEW RULE?
--    No. Both tables are created empty and nothing back-fills them.
--
-- 5. WHAT HAPPENS TO A TENANT WHO HAS NOT CONFIGURED THE FEATURE?
--    NOTHING. module_settings.multi_shift is absent for every existing
--    account, which reads false, and resolve_shift_for then returns that
--    account's existing tracking_settings for everybody — byte for byte what
--    the attendance pages computed before this migration. An account that
--    switches the module on but assigns nobody also changes nothing. Proved by
--    S1, S2 and S5.
-- ============================================================================

-- Needed for the exclusion constraint below: GiST has no uuid operator class
-- without it, and the constraint compares a uuid for equality alongside a
-- daterange for overlap.
create extension if not exists btree_gist;

-- ── 1. A shift: one complete, named work pattern ────────────────────────────
-- The founder's design, and a better one than per-field settings: an admin
-- reaches Shift Management once and decides hours, break, grace, weekly off and
-- holiday list together, then assigns the whole thing by name.
create table if not exists public.shifts (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references public.accounts(id) on delete cascade,
  name          text not null,
  -- 24h "HH:MM", the same string format the web form and the mobile app
  -- already share so the two can never disagree about AM/PM.
  --
  -- end_time EARLIER than start_time is VALID and means the shift crosses
  -- midnight: the founder's own example is 00:00-06:00. Nothing may treat that
  -- as a validation failure (S21).
  start_time    text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time      text not null check (end_time   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Unpaid break inside a CONTINUOUS shift. 10:00-19:00 with 60 here is an
  -- 8-hour working day.
  --
  -- This is what stands in for split shifts, on the 2026-12-18 research:
  -- greytHR caps a split shift at two sessions with a mandatory two-hour gap
  -- between them, so a one-hour lunch is a break in every comparable product,
  -- not a second shift. Genuine split duty (10-1 then 4-8) is Phase 2.
  break_minutes integer not null default 0 check (break_minutes between 0 and 480),
  -- Leeway before a punch-in counts as Late Start. Deliberately NOT applied to
  -- early punch-in: see attendance-status.ts, where crediting a 2-minute early
  -- arrival inside a 15-minute grace is the whole point of the feature.
  grace_minutes integer not null default 15 check (grace_minutes between 0 and 240),
  -- Weekly offs for THIS shift as JS day numbers (0 = Sunday), because a night
  -- team routinely works a different week from the office.
  --
  -- NULL means "inherit the account's working_days", NOT "no working days". An
  -- empty array is refused (S19) rather than stored: a zero-day week would make
  -- every calendar day a weekly off and silently wipe out every Absent and
  -- every leave day in the account.
  -- cardinality(), NOT array_length(). array_length('{}', 1) returns NULL, not
  -- 0, and a CHECK constraint rejects only FALSE -- never NULL -- so the
  -- array_length spelling let the empty array straight through the guard
  -- written to stop it. Caught by S19 on 2026-12-18, but only once a quoting
  -- bug in the test file was fixed; before that S19 passed for the wrong
  -- reason. cardinality('{}') is 0, which fails the range honestly.
  working_days  smallint[] null check (
    working_days is null or (
      cardinality(working_days) between 1 and 7
      and working_days <@ array[0,1,2,3,4,5,6]::smallint[]
    )
  ),
  -- NULL inherits profiles.holiday_list_id, which is how every existing
  -- employee is already configured — so turning this feature on never orphans
  -- a holiday list somebody already assigned.
  holiday_list_id uuid null references public.holiday_lists(id) on delete set null,
  -- Most extra minutes creditable in one day. NULL inherits the account
  -- default. Guards the monthly figure against a forgotten punch-out, which
  -- would otherwise add fifteen hours to somebody's overtime.
  max_extra_minutes_per_day integer null check (max_extra_minutes_per_day between 0 and 1440),
  is_active     boolean not null default true,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (account_id, name)
);

-- Lets employee_shift_assignments carry a COMPOSITE foreign key, which is what
-- makes assigning another tenant's shift impossible rather than merely
-- unlikely (S23). A plain FK on shift_id alone would happily accept it.
create unique index if not exists shifts_account_id_id_key
  on public.shifts (account_id, id);

create index if not exists shifts_account_active_idx
  on public.shifts (account_id) where is_active;

-- ── 2. Who is on which shift, from when ─────────────────────────────────────
-- Date-effective on purpose, and this is the single most important decision in
-- the feature.
--
-- Stamping the shift onto a punch record would be simpler but is WRONG: an
-- ABSENT day has no punch to stamp, and an absent day still has to know
-- whether the employee was expected at all. Only a date-effective assignment
-- can answer "which shift was this person on on 12 November?" for every date,
-- punch or no punch.
--
-- That is also what freezes history. Moving somebody to a night shift in
-- December must not re-judge the November their manager already reviewed and
-- paid against (S6, S7).
create table if not exists public.employee_shift_assignments (
  id             uuid primary key default gen_random_uuid(),
  account_id     uuid not null references public.accounts(id) on delete cascade,
  -- profiles.id, NOT the auth user id. Keyed the same way as every other
  -- assignment in this schema (attendance_location_users, task_assignees,
  -- route_plan_assignments) because those two id spaces have caused real bugs
  -- here before.
  profile_id     uuid not null references public.profiles(id) on delete cascade,
  shift_id       uuid not null,
  effective_from date not null,
  -- Closed when a later assignment supersedes it. NULL = current.
  effective_to   date null,
  created_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  check (effective_to is null or effective_to >= effective_from),
  -- The composite FK: a shift from another tenant cannot be assigned (S23).
  constraint employee_shift_assignments_shift_fk
    foreign key (account_id, shift_id)
    references public.shifts (account_id, id) on delete cascade
);

-- Exactly one OPEN assignment per person, so "current shift" is unambiguous
-- without ordering by anything (S14).
create unique index if not exists employee_shift_current_idx
  on public.employee_shift_assignments (profile_id)
  where effective_to is null;

-- No two assignments may cover the same day for the same person (S13).
--
-- Two shifts covering one day has NO correct answer, so the database refuses it
-- rather than letting resolve_shift_for pick arbitrarily by row order — which
-- would make the same day read differently on two screens.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'employee_shift_no_overlap'
  ) then
    alter table public.employee_shift_assignments
      add constraint employee_shift_no_overlap
      exclude using gist (
        profile_id with =,
        daterange(effective_from, coalesce(effective_to, 'infinity'::date), '[]') with &&
      );
  end if;
end $$;

create index if not exists employee_shift_lookup_idx
  on public.employee_shift_assignments (account_id, profile_id, effective_from desc);

-- ── 3. RLS ──────────────────────────────────────────────────────────────────
-- Mirrors attendance_locations (migration 20260927180000), which is the
-- closest existing analogue: an account-scoped settings table plus a
-- per-employee assignment table.
alter table public.shifts                     enable row level security;
alter table public.employee_shift_assignments enable row level security;

-- SELECT on shifts is flat across the tenant, deliberately, and for the same
-- reason attendance_locations is: a rep's own app needs to read the shift it
-- was assigned, and a policy that reached into employee_shift_assignments here
-- would nest one RLS check inside another. Shift timings are not sensitive —
-- WHO is on which shift is gated separately below.
drop policy if exists shifts_select on public.shifts;
create policy shifts_select on public.shifts
  for select to authenticated
  using (public.is_account_member(account_id));

drop policy if exists shifts_insert on public.shifts;
create policy shifts_insert on public.shifts
  for insert to authenticated
  with check (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_shifts')
  );

drop policy if exists shifts_update on public.shifts;
create policy shifts_update on public.shifts
  for update to authenticated
  using (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_shifts')
  );

-- Archive (is_active = false), do not delete, while a shift is assigned: an
-- archived shift must keep judging the past days it already judged. DELETE is
-- still permitted for a shift nobody was ever assigned, and the composite FK's
-- ON DELETE CASCADE is deliberately never relied on in the UI.
drop policy if exists shifts_delete on public.shifts;
create policy shifts_delete on public.shifts
  for delete to authenticated
  using (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_shifts')
  );

-- A rep may read their OWN assignment (their app needs it to show their
-- timings); seeing the whole roster needs the management right. The profiles
-- sub-select resolves the caller's own row, which their own profiles policy
-- already allows.
drop policy if exists employee_shift_assignments_select on public.employee_shift_assignments;
create policy employee_shift_assignments_select on public.employee_shift_assignments
  for select to authenticated
  using (
    public.is_account_member(account_id)
    and (
      public.has_permission((select auth.uid()), account_id, 'manage_shifts')
      or public.has_permission((select auth.uid()), account_id, 'view_team_shifts')
      or profile_id in (
        select p.id from public.profiles p where p.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists employee_shift_assignments_insert on public.employee_shift_assignments;
create policy employee_shift_assignments_insert on public.employee_shift_assignments
  for insert to authenticated
  with check (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_shifts')
  );

drop policy if exists employee_shift_assignments_update on public.employee_shift_assignments;
create policy employee_shift_assignments_update on public.employee_shift_assignments
  for update to authenticated
  using (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_shifts')
  );

drop policy if exists employee_shift_assignments_delete on public.employee_shift_assignments;
create policy employee_shift_assignments_delete on public.employee_shift_assignments
  for delete to authenticated
  using (
    public.is_account_member(account_id, 'agent'::account_role_enum)
    and public.has_permission((select auth.uid()), account_id, 'manage_shifts')
  );

-- ── 4. The single resolution point ──────────────────────────────────────────
-- Which rules applied to one employee on one date.
--
-- A field-for-field mirror of resolveShiftFor() in
-- src/lib/location/shift-rules.ts. The two are tested against the same cases
-- on purpose (98_shift_management.sql vs shift-rules.test.ts) so they cannot
-- drift: a second derivation of "which shift" is how the day view and the
-- monthly view end up disagreeing about the same day.
--
-- SECURITY INVOKER, so it reads only what the caller may read.
create or replace function public.resolve_shift_for(
  p_account_id uuid,
  p_profile_id uuid,
  p_date       date
)
returns table (
  shift_id        uuid,
  shift_name      text,
  start_time      text,
  end_time        text,
  break_minutes   integer,
  grace_minutes   integer,
  working_days    smallint[],
  holiday_list_id uuid,
  max_extra_minutes_per_day integer
)
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_tracking    jsonb;
  v_multi       boolean;
  v_acct_days   smallint[];
  v_acct_cap    integer;
  v_profile_hl  uuid;
  v_shift       public.shifts%rowtype;
begin
  select coalesce(a.settings -> 'tracking_settings', '{}'::jsonb),
         coalesce((a.module_settings ->> 'multi_shift')::boolean, false)
    into v_tracking, v_multi
    from public.accounts a
   where a.id = p_account_id;

  -- A caller asking about an account they cannot see gets nothing rather than
  -- an error: one unreadable row must not break a whole attendance page.
  if not found then
    return;
  end if;

  select p.holiday_list_id into v_profile_hl
    from public.profiles p
   where p.id = p_profile_id and p.account_id = p_account_id;

  -- Working days fall back in THREE steps, not two, because weekly offs were
  -- already per-employee before shifts existed:
  --
  --   1. the shift's own working_days, when it sets them (new)
  --   2. the employee's holiday list weekly_offs, inverted (existing — see
  --      resolveEmployeeCalendars() and the comment in attendance-rollup.ts:
  --      "weekly offs are per employee, not per company")
  --   3. the account's working_days (existing)
  --
  -- Step 2 matters: skipping it would quietly move a night-shift employee back
  -- onto the company week the day an admin left the shift's days blank, undoing
  -- a per-person weekly off somebody had already configured.
  --
  -- weekly_offs lists the days that are OFF, so it is inverted here.
  -- Defaults mirror DEFAULT_TRACKING in tracking-window.ts. Change one and you
  -- must change the other.
  select coalesce(
           (select array_agg(d::smallint order by d::smallint)
              from jsonb_array_elements_text(v_tracking -> 'working_days') AS t(d)),
           array[1,2,3,4,5,6]::smallint[])
    into v_acct_days;

  if v_profile_hl is not null then
    select coalesce(
             (select array_agg(d order by d)
                from unnest(array[0,1,2,3,4,5,6]::smallint[]) AS u(d)
               where not (d = any(coalesce(hl.weekly_offs, array[]::int[])))),
             v_acct_days)
      into v_acct_days
      from public.holiday_lists hl
     where hl.id = v_profile_hl;
  end if;

  v_acct_cap := coalesce((v_tracking ->> 'max_extra_minutes_per_day')::integer, 240);

  if v_multi then
    -- Both bounds inclusive, matching the TypeScript resolver.
    select s.* into v_shift
      from public.employee_shift_assignments esa
      join public.shifts s on s.id = esa.shift_id
     where esa.profile_id = p_profile_id
       and esa.account_id = p_account_id
       and esa.effective_from <= p_date
       and (esa.effective_to is null or p_date <= esa.effective_to)
     limit 1;

    if found then
      return query select
        v_shift.id,
        v_shift.name,
        v_shift.start_time,
        v_shift.end_time,
        v_shift.break_minutes,
        v_shift.grace_minutes,
        -- NULL inherits; a stored array is sorted so the two resolvers agree.
        coalesce(
          (select array_agg(d order by d) from unnest(v_shift.working_days) AS u(d)),
          v_acct_days),
        coalesce(v_shift.holiday_list_id, v_profile_hl),
        coalesce(v_shift.max_extra_minutes_per_day, v_acct_cap);
      return;
    end if;
  end if;

  -- The fallback, which is every tenant until they opt in, and every
  -- unassigned employee after that. Neither is an error.
  return query select
    null::uuid,
    'Company Shift'::text,
    coalesce(v_tracking ->> 'start_time', '10:00'),
    coalesce(v_tracking ->> 'end_time',   '19:00'),
    0,
    coalesce((v_tracking ->> 'grace_minutes')::integer, 15),
    v_acct_days,
    v_profile_hl,
    v_acct_cap;
end $$;

comment on function public.resolve_shift_for(uuid, uuid, date) is
  'Which shift rules applied to one employee on one date. Mirrors resolveShiftFor() in src/lib/location/shift-rules.ts field for field; both are tested against the same cases so they cannot drift.';

grant execute on function public.resolve_shift_for(uuid, uuid, date) to authenticated;
