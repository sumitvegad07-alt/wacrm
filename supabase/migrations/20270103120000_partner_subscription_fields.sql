-- ============================================================
-- Plan, number of users, subscription start and end on partner leads and
-- customers. A conversion carries them; a sign-up fills them.
--
-- 1. Second FK between two tables? No. partner_leads -> accounts is the first.
-- 2. Touched column in a .select()? No column changes; the portal reads "*".
-- 3. New trigger on a written table? Yes: accounts (insert) and
--    partner_customers (insert). supabase/tests/98_partner_subscription_fields.sql
-- 4. Can an existing row fail a new rule? No. Every new column starts empty.
-- 5. A tenant who has not configured this? A sign-up that matches no lead or
--    customer does nothing, and a failure here never stops a sign-up.
-- ============================================================
begin;

alter table public.partner_leads
  add column if not exists plan               text,
  add column if not exists users_count        integer,
  add column if not exists subscription_start date,
  add column if not exists subscription_end   date,
  add column if not exists signup_account_id  uuid references public.accounts(id) on delete set null;
alter table public.partner_customers
  add column if not exists users_count        integer,
  add column if not exists subscription_start date,
  add column if not exists subscription_end   date;

alter table public.partner_leads
  drop constraint if exists partner_leads_users_count_check,
  drop constraint if exists partner_leads_subscription_dates_check,
  add constraint partner_leads_users_count_check check (users_count > 0),
  add constraint partner_leads_subscription_dates_check check (subscription_end >= subscription_start);
alter table public.partner_customers
  drop constraint if exists partner_customers_users_count_check,
  drop constraint if exists partner_customers_subscription_dates_check,
  add constraint partner_customers_users_count_check check (users_count > 0),
  add constraint partner_customers_subscription_dates_check check (subscription_end >= subscription_start);

create index if not exists ix_partner_leads_signup_account
  on public.partner_leads (signup_account_id) where signup_account_id is not null;

comment on column public.partner_leads.signup_account_id is
  'The OZZO account this lead signed up with. Written only by partner_fill_from_signup.';

-- ── conversion ───────────────────────────────────────────────
-- A trigger, so partner_convert_lead_to_customer is not restated.

-- Definer: the caller may not be able to see the customer who holds it.
create or replace function public.partner_account_is_free(p_account_id uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select not exists (select 1 from partner_customers where account_id = p_account_id);
$$;
revoke all on function public.partner_account_is_free(uuid) from public, anon;
grant execute on function public.partner_account_is_free(uuid) to authenticated, service_role;

-- Invoker on purpose: it copies only from a lead the caller can see.
create or replace function public.partner_customer_takes_lead_subscription()
returns trigger
language plpgsql security invoker set search_path = public, pg_temp
as $$
declare
  v_lead partner_leads%rowtype;
begin
  select * into v_lead from partner_leads where id = new.source_lead_id;
  if not found then
    return new;
  end if;
  new.plan        := coalesce(nullif(btrim(new.plan), ''), v_lead.plan);
  new.users_count := coalesce(new.users_count, v_lead.users_count);
  if new.subscription_start is null and new.subscription_end is null then
    new.subscription_start := v_lead.subscription_start;
    new.subscription_end   := v_lead.subscription_end;
  end if;
  if new.account_id is null and v_lead.signup_account_id is not null
     and partner_account_is_free(v_lead.signup_account_id) then
    new.account_id := v_lead.signup_account_id;
  end if;
  return new;
end;
$$;

drop trigger if exists partner_customer_takes_lead_subscription on public.partner_customers;
create trigger partner_customer_takes_lead_subscription
  before insert on public.partner_customers
  for each row when (new.source_lead_id is not null)
  execute function public.partner_customer_takes_lead_subscription();

-- ── sign-up ──────────────────────────────────────────────────
-- Matches on the last ten digits of the phone, or the email. Blank fields are
-- filled; a typed one is kept and the timeline says what the sign-up had.
create or replace function public.partner_fill_from_signup()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_email   text;
  v_key     text;
  v_start   date := (new.created_at at time zone 'Asia/Kolkata')::date;
  v_end     date := (new.subscription_expires_at at time zone 'Asia/Kolkata')::date;
  v_users   integer := case when new.sales_users > 0 then new.sales_users end;
  v_plan    text := nullif(btrim(coalesce(new.subscription_plan, '')), '');
  v_module  text := 'lead';
  v_id      uuid;
begin
  select lower(nullif(btrim(u.email), '')), partner_phone_key(u.raw_user_meta_data ->> 'phone')
    into v_email, v_key
    from auth.users u where u.id = new.owner_user_id;
  if length(coalesce(v_key, '')) < 10 then
    v_key := null;
  end if;
  if v_email is null and v_key is null then
    return null;
  end if;
  if v_end < v_start then
    v_end := null;
  end if;

  select l.id into v_id
    from partner_leads l
   where l.record_status = 'active'
     and l.converted_customer_id is null
     and l.signup_account_id is null
     and (v_key in (partner_phone_key(l.phone), partner_phone_key(l.whatsapp))
          or lower(btrim(l.email)) = v_email)
   order by (v_key in (partner_phone_key(l.phone), partner_phone_key(l.whatsapp))) desc nulls last,
            l.created_at desc
   limit 1;

  if v_id is not null then
    update partner_leads l
       set plan               = coalesce(nullif(btrim(l.plan), ''), v_plan),
           users_count        = coalesce(l.users_count, v_users),
           subscription_start = case when l.subscription_start is null and l.subscription_end is null
                                     then v_start else l.subscription_start end,
           subscription_end   = case when l.subscription_start is null and l.subscription_end is null
                                     then v_end else l.subscription_end end,
           signup_account_id  = new.id,
           updated_at         = now()
     where l.id = v_id;
  else
    v_module := 'customer';
    select c.id into v_id
      from partner_customers c
     where c.record_status = 'active'
       and c.account_id is null
       and (v_key in (partner_phone_key(c.phone), partner_phone_key(c.whatsapp))
            or lower(btrim(c.email)) = v_email)
     order by (v_key in (partner_phone_key(c.phone), partner_phone_key(c.whatsapp))) desc nulls last,
              c.created_at desc
     limit 1;
    if v_id is null then
      return null;
    end if;
    update partner_customers c
       set plan               = coalesce(nullif(btrim(c.plan), ''), v_plan),
           users_count        = coalesce(c.users_count, v_users),
           subscription_start = case when c.subscription_start is null and c.subscription_end is null
                                     then v_start else c.subscription_start end,
           subscription_end   = case when c.subscription_start is null and c.subscription_end is null
                                     then v_end else c.subscription_end end,
           account_id         = new.id,
           updated_at         = now()
     where c.id = v_id;
  end if;

  -- user_id null: nobody in the office did this.
  insert into partner_module_activities (user_id, module_name, record_id, action, message)
  values (null, v_module, v_id, 'note',
          concat('Signed up for OZZO: ',
                 concat_ws(', ', concat('Customer ID ', new.customer_id), replace(v_plan, '_', ' + '),
                           v_users || ' users',
                           to_char(v_start, 'DD/MM/YYYY') || coalesce(' to ' || to_char(v_end, 'DD/MM/YYYY'), ''))));
  return null;
exception when others then
  -- A customer signing up must never see an error from the sales portal.
  raise warning 'partner_fill_from_signup: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.partner_fill_from_signup() from public, anon, authenticated;

drop trigger if exists partner_fill_from_signup on public.accounts;
create trigger partner_fill_from_signup
  after insert on public.accounts
  for each row execute function public.partner_fill_from_signup();

notify pgrst, 'reload schema';
commit;
