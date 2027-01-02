-- ============================================================
-- 2027-01-01: own rights, own leave, and who supplies whom.
-- Found in the bug hunt of the same day (S1, S2, S3, S8, M1, M2, M4).
-- Tests: supabase/tests/99_rights_leave_supplier.sql
--
-- The five questions (docs/engineering/WORKING-AGREEMENT.md):
-- 1. Second foreign key between two tables? None is added.
-- 2. Touched column in a .select() string? No column is added or renamed.
-- 3. New trigger or policy on a written table? Yes: profiles, leaves,
--    leave_days, contacts, orders. Each has a scenario in the test file.
-- 4. Can an existing row fail? The profiles and orders rules look only at what
--    CHANGES; the leave policies only at new writes.
-- 5. A tenant without these features? Area mapping parts return at once unless
--    the account has chosen "By area".
--
-- Safe to run twice.
-- ============================================================

begin;

-- ── 1. Nobody hands themself rights (S1) ─────────────────────
-- profiles_update lets a person write their OWN row, and the lockdown of
-- 20260818200000 covers only is_superadmin, account_role and account_id. The
-- role, the status and the manager were still open, so a rep could point
-- employee_role_id at the Full Access role, and a removed employee could set
-- status back to active. An admin of the account may still change their own.
--
-- A separate trigger, so the live guard_profile_privileges is not replaced.
-- SECURITY INVOKER on purpose: see the note in 20260818200000.
create or replace function public.guard_profile_access_columns()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if (new.employee_role_id, new.status, new.web_access, new.mobile_access,
      new.manager_id, new.default_approver_id, new.holiday_list_id, new.designation)
     is not distinct from
     (old.employee_role_id, old.status, old.web_access, old.mobile_access,
      old.manager_id, old.default_approver_id, old.holiday_list_id, old.designation) then
    return new;
  end if;
  if not exists (
    select 1 from profiles me
     where me.user_id = auth.uid()
       and me.account_id = old.account_id
       and me.account_role in ('owner', 'admin')
       and coalesce(me.status, 'active') = 'active'
  ) then
    raise exception 'Only an admin can change role, status, access or manager.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_access_columns on public.profiles;
create trigger trg_guard_profile_access_columns
  before update on public.profiles
  for each row execute function public.guard_profile_access_columns();


-- ── 2. Leave (S2, S3) ────────────────────────────────────────
-- Who may change a leave in this state. The same rule as the leaves_update
-- policy of 20261224120000, so the functions and the table agree.
create or replace function public.leave_is_changeable(
  p_employee_id uuid, p_account_id uuid, p_status text
) returns boolean
language sql stable security definer set search_path = public
as $$
  select is_account_member(p_account_id)
     and (
       is_account_member(p_account_id, 'admin'::account_role_enum)
       or has_permission(auth.uid(), p_account_id, 'approve_leaves')
       or is_leave_approver_for(p_employee_id, p_account_id)
       or (p_status = 'Pending' and exists (
             select 1 from profiles me where me.id = p_employee_id and me.user_id = auth.uid()))
     );
$$;
revoke all on function public.leave_is_changeable(uuid, uuid, text) from public, anon;
grant execute on function public.leave_is_changeable(uuid, uuid, text) to authenticated, service_role;

-- The day rows decide attendance. They were writable for any own leave, in any
-- status, so an approved leave could grow without the leave itself changing.
-- A day row must now belong to a real leave of that person, carry its status,
-- and be written by somebody who may change that leave, or by the colleague who
-- is applying on their behalf.
create or replace function public.leave_day_is_writable(
  p_leave_id uuid, p_account_id uuid, p_employee_id uuid, p_status text
) returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from leaves l
     where l.id = p_leave_id
       and l.account_id = p_account_id
       and l.employee_id = p_employee_id
       and l.status = p_status
       and (
         leave_is_changeable(l.employee_id, l.account_id, l.status)
         or (l.status = 'Pending'
             and has_permission(auth.uid(), l.account_id, 'manage_leaves')
             and exists (select 1 from profiles me where me.id = l.applied_by and me.user_id = auth.uid()))
       )
  );
$$;
revoke all on function public.leave_day_is_writable(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.leave_day_is_writable(uuid, uuid, uuid, text) to authenticated, service_role;

alter policy leave_days_insert on public.leave_days
  with check (leave_day_is_writable(leave_id, account_id, employee_id, status));
alter policy leave_days_delete on public.leave_days
  using (leave_day_is_writable(leave_id, account_id, employee_id, status));

-- A new request starts as Pending. Without this a request could be inserted
-- already Approved.
alter policy leaves_insert on public.leaves
  with check (
    is_account_member(account_id)
    and (status = 'Pending' or is_account_member(account_id, 'admin'::account_role_enum))
    and (
      employee_id in (select profiles.id from profiles where profiles.user_id = (select auth.uid()))
      or is_account_member(account_id, 'admin'::account_role_enum)
      or has_permission((select auth.uid()), account_id, 'manage_leaves'::text)
    )
  );

-- The total follows the day rows. A colleague applying on somebody's behalf may
-- not update the leave afterwards, so the total stayed 0.
create or replace function public.leave_total_from_days()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update leaves l
     set total_days = t.total
    from (select d.leave_id, sum(d.day_value) as total
            from leave_days d
           where d.leave_id in (select distinct leave_id from new_days)
           group by d.leave_id) t
   where l.id = t.leave_id and l.total_days is distinct from t.total;
  return null;
end;
$$;
revoke all on function public.leave_total_from_days() from public, anon, authenticated;
drop trigger if exists trg_leave_total_from_days on public.leave_days;
create trigger trg_leave_total_from_days
  after insert on public.leave_days
  referencing new table as new_days
  for each statement execute function public.leave_total_from_days();

-- What the person who applied gets back, when the leave itself is not theirs to read.
create or replace function public.leave_receipt(p_leave_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select to_jsonb(l) from leaves l
    join profiles me on me.id = l.applied_by and me.user_id = auth.uid()
   where l.id = p_leave_id;
$$;
revoke all on function public.leave_receipt(uuid) from public, anon;
grant execute on function public.leave_receipt(uuid) to authenticated, service_role;

-- The three leave functions are changed IN PLACE. The live copy may hold a rule
-- that the migration files do not (who may approve their own leave), so it must
-- not be overwritten from here. If the expected line is missing, this stops and
-- nothing at all is changed.
do $patch$
declare
  c_msg constant text := 'This leave is already decided. Ask your manager or admin to change it.';
  v_old text;
  v_new text;
begin
  -- Cancel / approve / reject: no row changed means no success message.
  select pg_get_functiondef('public.update_leave_status(uuid,text,text)'::regprocedure) into v_old;
  if position(c_msg in v_old) = 0 then
    v_new := regexp_replace(v_old,
      '(WHERE\s+id\s*=\s*p_leave_id\s*;)(\s*INSERT\s+INTO\s+(public\.)?module_activities)',
      E'\\1\n  IF NOT FOUND THEN RAISE EXCEPTION ' || quote_literal(c_msg)
        || E' USING ERRCODE = ''insufficient_privilege''; END IF;\\2', 'i');
    if v_new = v_old then raise exception 'update_leave_status is not as expected. Nothing was changed.'; end if;
    execute v_new;
  end if;

  -- Edit: checked before the day rows are touched, and again after the leave.
  select pg_get_functiondef('public.update_leave_request(uuid,uuid,date,date,jsonb,text,text,text,text)'::regprocedure) into v_old;
  if position(c_msg in v_old) = 0 then
    v_new := regexp_replace(v_old,
      '(DELETE\s+FROM\s+(public\.)?leave_days\s+WHERE\s+leave_id\s*=\s*p_leave_id\s*;)',
      'IF NOT leave_is_changeable(v_leave.employee_id, v_leave.account_id, v_leave.status) THEN RAISE EXCEPTION '
        || quote_literal(c_msg) || E' USING ERRCODE = ''insufficient_privilege''; END IF;\n  \\1', 'i');
    if v_new = v_old then raise exception 'update_leave_request is not as expected (1). Nothing was changed.'; end if;
    v_old := v_new;
    v_new := regexp_replace(v_old,
      '(WHERE\s+id\s*=\s*p_leave_id\s*;)(\s*INSERT\s+INTO\s+(public\.)?module_activities)',
      E'\\1\n  IF NOT FOUND THEN RAISE EXCEPTION ' || quote_literal(c_msg)
        || E' USING ERRCODE = ''insufficient_privilege''; END IF;\\2', 'i');
    if v_new = v_old then raise exception 'update_leave_request is not as expected (2). Nothing was changed.'; end if;
    execute v_new;
  end if;

  -- Apply: the person who applied for a colleague gets the leave number back.
  select pg_get_functiondef('public.create_leave_request(uuid,uuid,date,date,jsonb,text,text,text,uuid)'::regprocedure) into v_old;
  if position('leave_receipt' in v_old) = 0 then
    v_new := regexp_replace(v_old, 'RETURN\s+v_result\s*;',
      'RETURN COALESCE(v_result, leave_receipt(v_leave_id));', 'gi');
    if v_new = v_old then raise exception 'create_leave_request is not as expected. Nothing was changed.'; end if;
    execute v_new;
  end if;
end;
$patch$;


-- ── 3. An inactive supplier supplies nobody (M4) ─────────────
-- Rebuilt from 20261105120000 with one change: only ACTIVE holders count.
-- The rows stay, so making the customer active again brings the areas back.
create or replace function public.resolve_channel_parent(
  p_account_id uuid, p_territory_id uuid, p_level int, p_child_id uuid
) returns uuid
language plpgsql stable security definer set search_path = public
as $$
declare
  v_cur   uuid := p_territory_id;
  v_depth int  := 0;
  v_count int;
  v_found uuid;
  v_up    uuid;
  v_updep int  := 0;
begin
  if p_account_id is null or p_level is null or p_level <= 1 or p_territory_id is null then
    return null;
  end if;

  -- Up the territory tree; the nearest area that holds the level wins.
  while v_cur is not null and v_depth < 8 loop
    select count(*), (array_agg(c.parent_contact_id))[1]
      into v_count, v_found
      from public.customer_channel_parents c
      join public.contacts h on h.id = c.parent_contact_id and coalesce(h.is_active, true)
     where c.territory_id = v_cur
       and c.hierarchy_level = p_level - 1;

    -- Several holders: no single right answer, so a person chooses. Never
    -- carried on up to the City (20261105120000).
    if v_count > 1 then
      return null;
    end if;

    if v_count = 1 then
      if v_found = p_child_id then
        return null;
      end if;
      -- No loops. Only existing rows are read, so this is safe before INSERT.
      v_up := v_found;
      while v_up is not null and v_updep < 10000 loop
        select parent_id into v_up from public.contacts where id = v_up;
        if v_up = p_child_id then
          return null;
        end if;
        v_updep := v_updep + 1;
      end loop;
      return v_found;
    end if;

    select parent_id into v_cur from public.territories where id = v_cur;
    v_depth := v_depth + 1;
  end loop;

  return null;
end;
$$;

create or replace function public.channel_parent_candidates(
  p_account_id uuid, p_territory_id uuid, p_level int
) returns table (contact_id uuid, holder_territory_id uuid)
language plpgsql stable security invoker set search_path = public
as $$
declare
  v_cur   uuid := p_territory_id;
  v_depth int  := 0;
begin
  if p_account_id is null or p_level is null or p_level <= 1 or p_territory_id is null then
    return;
  end if;
  while v_cur is not null and v_depth < 8 loop
    return query
      select c.parent_contact_id, c.territory_id
        from public.customer_channel_parents c
        join public.contacts h on h.id = c.parent_contact_id and coalesce(h.is_active, true)
       where c.territory_id = v_cur and c.hierarchy_level = p_level - 1;
    if found then
      return;
    end if;
    select t.parent_id into v_cur from public.territories t where t.id = v_cur;
    v_depth := v_depth + 1;
  end loop;
end;
$$;

-- The re-mapping under one area, taken out of channel_parents_fanout so the
-- trigger on customers below can use it too.
create or replace function public.channel_parents_refresh(
  p_account_id uuid, p_territory_id uuid, p_level int
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_marker text := coalesce(current_setting('ozzo.system_write', true), '');
begin
  if customer_mapping_mode(p_account_id) <> 'area' then
    return;
  end if;
  perform set_config('ozzo.system_write', 'on', true);
  with recursive sub as (
    select id from public.territories where id = p_territory_id
    union all
    select t.id from public.territories t join sub on t.parent_id = sub.id
  )
  update public.contacts c
     set parent_id = resolve_channel_parent(c.account_id, c.territory_id, c.hierarchy_level, c.id)
   where c.account_id = p_account_id
     and c.parent_locked = false
     and c.hierarchy_level = p_level + 1
     and c.territory_id in (select id from sub);
  perform set_config('ozzo.system_write', v_marker, true);
end;
$$;
revoke all on function public.channel_parents_refresh(uuid, uuid, int) from public, anon, authenticated;

create or replace function public.channel_parents_fanout()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform channel_parents_refresh(
    coalesce(new.account_id, old.account_id),
    coalesce(new.territory_id, old.territory_id),
    coalesce(new.hierarchy_level, old.hierarchy_level));
  return null;
end;
$$;

create or replace function public.channel_holder_changed()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  r record;
begin
  -- A new level: the old "holds level 2 here" is no longer true of them.
  delete from public.customer_channel_parents
   where parent_contact_id = new.id
     and hierarchy_level is distinct from new.hierarchy_level;
  if new.is_active is distinct from old.is_active then
    for r in select account_id, territory_id, hierarchy_level
               from public.customer_channel_parents where parent_contact_id = new.id
    loop
      perform channel_parents_refresh(r.account_id, r.territory_id, r.hierarchy_level);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function public.channel_holder_changed() from public, anon, authenticated;
drop trigger if exists trg_channel_holder_changed on public.contacts;
create trigger trg_channel_holder_changed
  after update on public.contacts
  for each row
  when (old.is_active is distinct from new.is_active
        or old.hierarchy_level is distinct from new.hierarchy_level)
  execute function public.channel_holder_changed();


-- ── 4. The credit rule is asked when it matters (S8) ─────────
-- It ran on every update of an order, so with "Block" a customer over the limit
-- could not even have an order cancelled, rejected or dispatched. And step 5
-- would be refused by it. Asked now when an order is placed, when its customer
-- or its amount changes, and when it is approved.
drop trigger if exists trg_enforce_order_credit_limit on public.orders;
create trigger trg_enforce_order_credit_limit
  before insert on public.orders
  for each row execute function public.enforce_order_credit_limit();
drop trigger if exists trg_enforce_order_credit_limit_update on public.orders;
create trigger trg_enforce_order_credit_limit_update
  before update on public.orders
  for each row
  when (new.contact_id is distinct from old.contact_id
        or new.total_amount is distinct from old.total_amount
        or (new.status = 'Approved' and old.status in ('Pending', 'Placed')))
  execute function public.enforce_order_credit_limit();


-- ── 5. Orders from before the mapping get their supplier (M2) ─
-- Only orders with NO supplier. An order that has one keeps it, also when the
-- customer moves to another supplier later: that part was deliberate.
create or replace function public.stamp_supplier_on_open_orders()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.orders
     set parent_contact_id = new.parent_id
   where contact_id = new.id and parent_contact_id is null;
  return null;
end;
$$;
revoke all on function public.stamp_supplier_on_open_orders() from public, anon, authenticated;
drop trigger if exists trg_stamp_supplier_on_open_orders on public.contacts;
create trigger trg_stamp_supplier_on_open_orders
  after update on public.contacts
  for each row
  when (old.parent_id is null and new.parent_id is not null)
  execute function public.stamp_supplier_on_open_orders();


-- ── 6. Put right what is already stored ──────────────────────
do $repair$
begin
  perform set_config('ozzo.system_write', 'on', true);

  -- M1: the customer form locked the supplier on every save. Where the locked
  -- supplier is the one the area gives anyway, the lock says nothing, so it
  -- goes. A customer added by a distributor in the portal stays locked on
  -- purpose (20261115100000).
  update public.contacts c
     set parent_locked = false
   where c.parent_locked
     and c.parent_id is not null
     and coalesce(c.created_via, '') not like '%portal%'
     and customer_mapping_mode(c.account_id) = 'area'
     and c.parent_id = resolve_channel_parent(c.account_id, c.territory_id, c.hierarchy_level, c.id);

  -- M4: areas that still name a supplier who is inactive.
  update public.contacts c
     set parent_id = resolve_channel_parent(c.account_id, c.territory_id, c.hierarchy_level, c.id)
    from public.contacts h
   where h.id = c.parent_id and h.is_active = false
     and not c.parent_locked
     and customer_mapping_mode(c.account_id) = 'area';

  -- M2: orders with no supplier whose customer has one today.
  update public.orders o
     set parent_contact_id = c.parent_id
    from public.contacts c
   where c.id = o.contact_id and o.parent_contact_id is null and c.parent_id is not null;

  perform set_config('ozzo.system_write', '', true);
end;
$repair$;

commit;
