-- =====================================================================
-- Partner portal: quotations, GST numbers, and the proposal -> payment ->
-- invoice links.
--
-- Spec: docs/superpowers/specs/2027-01-01-partner-quotation-gst-design.md
--
-- The five questions (docs/engineering/WORKING-AGREEMENT.md section 3)
--
-- 1. Second foreign key between two tables?
--    No. platform_quotations -> platform_proposals / partner_leads /
--    partner_customers, partner_gst_numbers -> partner_leads /
--    partner_customers, platform_payments -> platform_proposals and
--    platform_invoices -> platform_proposals are each the first between
--    their pair. Employee ids (verified_by, gst_not_registered_by) are bare
--    uuids on purpose, so no new path from leads to employees exists.
--
-- 2. Does a column touched here appear in a .select() string?
--    partner_customers.gstin does. It keeps its name and meaning; it is now
--    written by a trigger as the company's MAIN number.
--
-- 3. New trigger on a table that already has writes?
--    Yes: partner_customers (insert), platform_invoices (status),
--    platform_payments (insert). Scenarios: tests/98_partner_quotation_gst.sql
--
-- 4. Can an existing row fail a new rule?
--    No. Customers' existing GST numbers are COPIED where they are well
--    formed and not repeated; any other is left exactly where it is.
--    The invoice index only covers rows with a proposal_id, and none has one.
--
-- 5. A tenant who has not configured this?
--    Nothing. Only partner_* and OZZO's own platform_* tables are touched.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Quotations
--
-- Their own table and not a flag on platform_proposals: the forecast, the
-- monthly counter and the CRM's older copy read every proposal row, and one
-- missed filter would count a quotation as business.
-- RLS on, no policies: reached only by the service role behind a right.
-- ---------------------------------------------------------------------

create table if not exists public.platform_quotations (
  id                  uuid primary key default gen_random_uuid(),
  ref                 text not null,
  plan                text not null default 'SFA',
  client_name         text not null default '',
  quotation_date      date not null default current_date,
  gst_enabled         boolean not null default false,
  users_total         integer not null default 0,
  grand_total         numeric(12,2) not null default 0,
  data                jsonb not null default '{}'::jsonb,
  account_id          uuid references public.accounts(id) on delete set null,
  partner_lead_id     uuid references public.partner_leads(id) on delete set null,
  partner_customer_id uuid references public.partner_customers(id) on delete set null,
  -- The proposal it became, once somebody pressed Make proposal.
  proposal_id         uuid references public.platform_proposals(id) on delete set null,
  created_by          uuid references auth.users(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint platform_quotations_one_owner
    check (num_nonnulls(partner_lead_id, partner_customer_id) <= 1)
);

comment on table public.platform_quotations is
  'OZZO price quotations. Not proposals: never counted in the forecast and never carrying bank details.';

create unique index if not exists uq_platform_quotations_ref
  on public.platform_quotations (ref);
create index if not exists platform_quotations_date_idx
  on public.platform_quotations (quotation_date desc);
create index if not exists platform_quotations_lead_idx
  on public.platform_quotations (partner_lead_id) where partner_lead_id is not null;
create index if not exists platform_quotations_customer_idx
  on public.platform_quotations (partner_customer_id) where partner_customer_id is not null;

alter table public.platform_quotations enable row level security;
revoke all on public.platform_quotations from anon, authenticated;
grant all on public.platform_quotations to service_role;

drop trigger if exists platform_quotations_touch_updated_at on public.platform_quotations;
create trigger platform_quotations_touch_updated_at
  before update on public.platform_quotations
  for each row execute function public.touch_platform_proposals_updated_at();

-- Each role that may do a thing to proposals may do the same to quotations.
-- {"all": true} and verb wildcards already cover the built-in role.
update public.partner_roles r
   set permissions = r.permissions || g.extra
  from (
    select pr.id, jsonb_object_agg(v.verb || '_quotations', true) as extra
      from public.partner_roles pr
      cross join (values ('view'), ('create'), ('edit'), ('delete')) as v(verb)
     where not pr.is_system
       and ((pr.permissions ->> (v.verb || '_proposals')) = 'true'
            -- Adding one opens its form, so whoever may add must be able to fill it in.
            or (v.verb = 'edit' and (pr.permissions ->> 'create_proposals') = 'true'))
       and not (pr.permissions ? (v.verb || '_quotations'))
     group by pr.id
  ) g
 where r.id = g.id;

-- ---------------------------------------------------------------------
-- 2. GST numbers: many for one company
-- ---------------------------------------------------------------------

create table if not exists public.partner_gst_numbers (
  id                  uuid primary key default gen_random_uuid(),
  partner_lead_id     uuid references public.partner_leads(id) on delete cascade,
  partner_customer_id uuid references public.partner_customers(id) on delete cascade,
  gstin               text not null,
  legal_name          text not null default '',
  address             text not null default '',
  pincode             text not null default '',
  state_code          text not null default '',
  is_primary          boolean not null default false,
  verified_at         timestamptz,
  verified_by         uuid,  -- partner_employees.id, deliberately no FK
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint partner_gst_numbers_one_owner
    check (num_nonnulls(partner_lead_id, partner_customer_id) = 1),
  constraint partner_gst_numbers_shape
    check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$')
);

create unique index if not exists uq_partner_gst_numbers_gstin
  on public.partner_gst_numbers (gstin);
create index if not exists ix_partner_gst_numbers_lead
  on public.partner_gst_numbers (partner_lead_id) where partner_lead_id is not null;
create index if not exists ix_partner_gst_numbers_customer
  on public.partner_gst_numbers (partner_customer_id) where partner_customer_id is not null;
create unique index if not exists uq_partner_gst_numbers_main_lead
  on public.partner_gst_numbers (partner_lead_id)
  where is_primary and partner_lead_id is not null;
create unique index if not exists uq_partner_gst_numbers_main_customer
  on public.partner_gst_numbers (partner_customer_id)
  where is_primary and partner_customer_id is not null;

alter table public.partner_gst_numbers enable row level security;
revoke all on public.partner_gst_numbers from anon, authenticated;
grant select on public.partner_gst_numbers to authenticated;
grant all on public.partner_gst_numbers to service_role;

-- "Can you see the company?" is asked of the company's own table, whose
-- policies apply inside this subquery. There is no second copy of the rule.
drop policy if exists partner_gst_numbers_select on public.partner_gst_numbers;
create policy partner_gst_numbers_select on public.partner_gst_numbers
  for select to authenticated
  using (
    exists (select 1 from public.partner_leads l where l.id = partner_lead_id)
    or exists (select 1 from public.partner_customers c where c.id = partner_customer_id)
  );

alter table public.partner_leads
  add column if not exists gst_not_registered    boolean not null default false,
  add column if not exists gst_not_registered_at timestamptz,
  add column if not exists gst_not_registered_by uuid;
alter table public.partner_customers
  add column if not exists gst_not_registered    boolean not null default false,
  add column if not exists gst_not_registered_at timestamptz,
  add column if not exists gst_not_registered_by uuid;

create or replace function public.partner_gst_numbers_before()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  new.gstin := upper(btrim(new.gstin));
  new.state_code := left(new.gstin, 2);
  new.updated_at := now();

  if tg_op = 'UPDATE' then
    -- What was verified was the OLD number.
    if new.gstin is distinct from old.gstin then
      new.verified_at := null;
      new.verified_by := null;
    end if;
    return new;
  end if;

  -- The first number a company gets is its main one.
  if not exists (
    select 1 from partner_gst_numbers g
     where g.is_primary
       and (g.partner_lead_id = new.partner_lead_id
            or g.partner_customer_id = new.partner_customer_id)
  ) then
    new.is_primary := true;
  end if;
  return new;
end;
$$;

drop trigger if exists partner_gst_numbers_before on public.partner_gst_numbers;
create trigger partner_gst_numbers_before
  before insert or update on public.partner_gst_numbers
  for each row execute function public.partner_gst_numbers_before();

-- partner_customers.gstin always says the main number, so the customer list,
-- its filter and its export keep working unchanged.
create or replace function public.partner_gst_numbers_after()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_customer uuid;
begin
  if tg_op = 'DELETE' then
    if old.is_primary then
      update partner_gst_numbers set is_primary = true
       where id = (
         select g.id from partner_gst_numbers g
          where (old.partner_lead_id is not null and g.partner_lead_id = old.partner_lead_id)
             or (old.partner_customer_id is not null and g.partner_customer_id = old.partner_customer_id)
          order by (g.verified_at is null), g.created_at, g.id
          limit 1
       );
    end if;
    v_customer := old.partner_customer_id;
  else
    v_customer := new.partner_customer_id;
    -- Holding a GST number and being "not registered" cannot both be true.
    if tg_op = 'INSERT' then
      update partner_leads
         set gst_not_registered = false, gst_not_registered_at = null, gst_not_registered_by = null
       where id = new.partner_lead_id and gst_not_registered;
      update partner_customers
         set gst_not_registered = false, gst_not_registered_at = null, gst_not_registered_by = null
       where id = new.partner_customer_id and gst_not_registered;
    end if;
  end if;

  if v_customer is not null then
    update partner_customers c
       set gstin = m.gstin
      from (select (select g.gstin from partner_gst_numbers g
                     where g.partner_customer_id = v_customer and g.is_primary) as gstin) m
     where c.id = v_customer
       and c.gstin is distinct from m.gstin;
  end if;
  return null;
end;
$$;

drop trigger if exists partner_gst_numbers_after on public.partner_gst_numbers;
create trigger partner_gst_numbers_after
  after insert or update or delete on public.partner_gst_numbers
  for each row execute function public.partner_gst_numbers_after();

-- Existing numbers, as NOT verified. Repeats and malformed ones stay where
-- they are on the customer and are not copied.
insert into public.partner_gst_numbers (partner_customer_id, gstin)
select distinct on (upper(btrim(c.gstin))) c.id, upper(btrim(c.gstin))
  from public.partner_customers c
 where upper(btrim(coalesce(c.gstin, ''))) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'
   and not exists (select 1 from public.partner_gst_numbers g where g.partner_customer_id = c.id)
 order by upper(btrim(c.gstin)), c.created_at, c.id
on conflict (gstin) do nothing;

-- A customer ADDED with a GST number gets it in the list too.
create or replace function public.partner_customers_gstin_to_list()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_gstin text := upper(btrim(coalesce(new.gstin, '')));
begin
  if v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$' then
    return null;
  end if;
  if exists (select 1 from partner_gst_numbers g where g.gstin = v_gstin) then
    raise exception 'GST number % is already saved on another company.', v_gstin
      using errcode = '23505';
  end if;
  insert into partner_gst_numbers (partner_customer_id, gstin) values (new.id, v_gstin);
  return null;
end;
$$;

drop trigger if exists partner_customers_gstin_to_list on public.partner_customers;
create trigger partner_customers_gstin_to_list
  after insert on public.partner_customers
  for each row when (new.gstin is not null and new.gstin <> '')
  execute function public.partner_customers_gstin_to_list();

-- Two steps, because the "one main number" index is checked row by row.
create or replace function public.partner_gst_set_main(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  g partner_gst_numbers%rowtype;
begin
  select * into g from partner_gst_numbers where id = p_id;
  if not found then
    raise exception 'That GST number does not exist.' using errcode = 'P0002';
  end if;
  update partner_gst_numbers set is_primary = false
   where is_primary and id <> p_id
     and ((g.partner_lead_id is not null and partner_lead_id = g.partner_lead_id)
       or (g.partner_customer_id is not null and partner_customer_id = g.partner_customer_id));
  update partner_gst_numbers set is_primary = true where id = p_id;
end;
$$;
revoke all on function public.partner_gst_set_main(uuid) from public, anon, authenticated;
grant execute on function public.partner_gst_set_main(uuid) to service_role;

-- A converted lead takes its GST numbers with it. (Its quotations stay linked
-- to the lead, as its proposals do; the customer page reads both.) A trigger on
-- the lead rather than a rewrite of partner_finish_conversion, so that
-- function keeps its one definition. Same transaction, same effect.
create or replace function public.partner_lead_gst_follows_conversion()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update partner_gst_numbers
     set partner_lead_id = null, partner_customer_id = new.converted_customer_id
   where partner_lead_id = new.id;
  if new.gst_not_registered then
    update partner_customers
       set gst_not_registered = true,
           gst_not_registered_at = new.gst_not_registered_at,
           gst_not_registered_by = new.gst_not_registered_by
     where id = new.converted_customer_id;
  end if;
  return null;
end;
$$;

drop trigger if exists partner_lead_gst_follows_conversion on public.partner_leads;
create trigger partner_lead_gst_follows_conversion
  after update of converted_customer_id on public.partner_leads
  for each row
  when (old.converted_customer_id is null and new.converted_customer_id is not null)
  execute function public.partner_lead_gst_follows_conversion();

-- ---------------------------------------------------------------------
-- 3. Proposal -> payment -> invoice
--
-- bill_to_gstin says WHICH part of a split proposal a receipt or an invoice
-- is for. '' is the whole proposal when it has no GST number.
-- ---------------------------------------------------------------------

alter table public.platform_payments
  add column if not exists proposal_id uuid references public.platform_proposals(id) on delete restrict,
  add column if not exists bill_to_gstin text not null default '';
alter table public.platform_invoices
  add column if not exists proposal_id uuid references public.platform_proposals(id) on delete restrict,
  add column if not exists bill_to_gstin text not null default '';

create index if not exists platform_payments_proposal_idx
  on public.platform_payments (proposal_id) where proposal_id is not null;
create unique index if not exists uq_platform_invoices_proposal_part
  on public.platform_invoices (proposal_id, bill_to_gstin)
  where proposal_id is not null and status <> 'cancelled';

-- Issuing takes the receipts; cancelling hands them back to the proposal, so
-- the replacement invoice can take them.
create or replace function public.platform_invoice_takes_proposal_receipts()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.status = 'cancelled' then
    update platform_payments set invoice_id = null
     where invoice_id = new.id and proposal_id = new.proposal_id;
  else
    -- The party comes from the INVOICE, as for any receipt: both must sit on
    -- one statement, whatever the company was called when it paid.
    update platform_payments
       set invoice_id = new.id, account_id = new.account_id, party_name = new.client_name
     where proposal_id = new.proposal_id
       and bill_to_gstin = new.bill_to_gstin
       and invoice_id is null;
  end if;
  return null;
end;
$$;

drop trigger if exists platform_invoices_take_receipts on public.platform_invoices;
create trigger platform_invoices_take_receipts
  after update of status on public.platform_invoices
  for each row
  when (new.proposal_id is not null
        and ((old.status = 'draft' and new.status = 'issued')
          or (old.status <> 'cancelled' and new.status = 'cancelled')))
  execute function public.platform_invoice_takes_proposal_receipts();

-- Money that arrives AFTER the invoice was issued goes straight onto it.
create or replace function public.platform_payment_finds_invoice()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid; v_account uuid; v_name text;
begin
  select i.id, i.account_id, i.client_name
    into v_id, v_account, v_name
    from platform_invoices i
   where i.proposal_id = new.proposal_id
     and i.bill_to_gstin = new.bill_to_gstin
     and i.status not in ('draft', 'cancelled');
  if found then
    new.invoice_id := v_id;
    new.account_id := v_account;
    new.party_name := v_name;
  end if;
  return new;
end;
$$;

drop trigger if exists platform_payments_find_invoice on public.platform_payments;
create trigger platform_payments_find_invoice
  before insert on public.platform_payments
  for each row
  when (new.proposal_id is not null and new.invoice_id is null)
  execute function public.platform_payment_finds_invoice();

notify pgrst, 'reload schema';

commit;
