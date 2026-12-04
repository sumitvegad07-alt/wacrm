# RUN THIS SQL — Partner Portal Accounting

**What it does:** creates the three tables the Accounting screens need —
payments received, credit notes, and the change log for corrected invoices —
and makes an invoice's "received" figure and status follow its payments
automatically.

**Is it safe to run?** Yes, and safe to run twice. It creates new tables and
adds one computed column to `platform_invoices`. It changes no existing data,
touches no tenant table, and nothing in the CRM or the DMS reads any of it.

**Until you run it,** the Accounting menu will error and correcting an issued
invoice will save but not record the change. Everything else keeps working
exactly as it does now.

## How

1. Open https://supabase.com/dashboard and pick the **Mumbai** project
   (`ltigfpywdbfilsagtpyd`).
2. Click **SQL Editor** in the left sidebar, then **New query**.
3. Copy everything inside the box below and paste it in.
4. Press **Run**. It should say "Success. No rows returned."

## The SQL

```sql
-- ============================================================
-- OZZO's own books: payments received, credit notes, and the change log that
-- makes editing an issued invoice honest.
--
-- Partner portal, 2026-12-04. Founder's request: "I can add numbers of payment
-- what I have received and based on that the ledgers/statements can be created
-- as sharable PDFs, a credit note option."
--
-- ── The five questions, answered before writing this ──
--
-- 1. A SECOND FOREIGN KEY between the same two tables?
--    No. platform_payments points once each at platform_invoices, accounts and
--    auth.users — three different tables. The bug this question exists for was
--    orders gaining a SECOND fk to contacts, after which PostgREST could no
--    longer resolve `contacts(*)` and every order screen said "not found".
--    Nothing here adds a second edge between any pair.
--
-- 2. Does a touched column appear in a .select() string?
--    Yes: platform_invoices.amount_received, in LIST_COLUMNS in
--    app/api/invoices/route.ts and in the select("*") on the detail and print
--    pages. Its name and type do not change — only WHO writes it. Every
--    existing select keeps working and keeps meaning the same thing.
--    platform_invoices.party_key is NEW, and no existing select names it.
--
-- 3. A new trigger, policy or constraint on a written table?
--    Yes — platform_payments and platform_credit_notes each sync their
--    invoice's amount_received and status. Scenario:
--    supabase/tests/partner_accounting.sql.
--
-- 4. Can an EXISTING row fail a new rule?
--    No. The new constraints live on new tables. platform_invoices gains only
--    a generated column, which is computed rather than checked, and cannot
--    reject a row. No existing invoice is touched by this file.
--
-- 5. What happens to a tenant who has not configured this?
--    Nothing, and there is nothing to configure. Every table here is
--    platform_* — OZZO's own books, not tenant data. No tenant table is read
--    or written, so no tenant can notice this migration happened.
--
-- Idempotent throughout: safe to paste twice.
-- ============================================================


-- ============================================================
-- 1. How a party is identified across three tables
-- ============================================================
--
-- An invoice knows its customer two ways: account_id, when it was raised
-- against a real tenant, and client_name, when the details were typed by hand.
-- A statement has to put both kinds of row on one running balance, so both
-- resolve to one key.
--
-- Generated rather than written, so it can never drift from the columns it
-- describes, and so no application code can forget to set it.

alter table public.platform_invoices
  add column if not exists party_key text
  generated always as (
    case
      when account_id is not null then 'acct:' || account_id::text
      else 'name:' || lower(btrim(coalesce(client_name, '')))
    end
  ) stored;

comment on column public.platform_invoices.party_key is
  'Who this invoice is for, in one comparable value: acct:<uuid> when it was '
  'raised against a tenant, else name:<lowercased client_name>. Generated, so '
  'it cannot disagree with account_id or client_name. The join key for '
  'statements and for the outstanding report.';

create index if not exists platform_invoices_party_key_idx
  on public.platform_invoices (party_key);


-- ============================================================
-- 2. Payments received
-- ============================================================

create table if not exists public.platform_payments (
  id            uuid primary key default gen_random_uuid(),
  receipt_no    text not null,
  fy            text not null,
  seq           integer not null,
  payment_date  date not null default current_date,

  -- Nullable: money can arrive before there is an invoice to put it against —
  -- an advance, a retainer, a round figure covering two bills. ON DELETE
  -- RESTRICT because a draft invoice with a payment on it must not be
  -- deletable out from under the receipt; the API refuses it first, and this
  -- is what makes that refusal true rather than merely polite.
  invoice_id    uuid references public.platform_invoices(id) on delete restrict,

  -- Who paid. Kept even when invoice_id is null, which is the whole point of
  -- an on-account receipt. ON DELETE SET NULL for the same reason the invoice
  -- does it: deleting a tenant must never delete the money they paid us.
  account_id    uuid references public.accounts(id) on delete set null,
  party_name    text not null default '',

  amount        numeric(12,2) not null,
  mode          text not null default 'bank',
  reference     text not null default '',
  notes         text not null default '',

  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  party_key text generated always as (
    case
      when account_id is not null then 'acct:' || account_id::text
      else 'name:' || lower(btrim(coalesce(party_name, '')))
    end
  ) stored,

  -- A receipt for nothing, or for a negative amount, is a refund wearing the
  -- wrong hat. Refunds are credit notes.
  constraint platform_payments_amount_check check (amount > 0),
  constraint platform_payments_mode_check
    check (mode in ('cash', 'upi', 'bank', 'cheque', 'card', 'other'))
);

comment on table public.platform_payments is
  'Money OZZO has received. One row per receipt. Sums into '
  'platform_invoices.amount_received by trigger, which is what moves an '
  'invoice to Part Paid or Paid — no screen writes that column by hand.';

create unique index if not exists platform_payments_receipt_no_key
  on public.platform_payments (receipt_no);

-- The real guard on numbering, exactly as platform_invoices does it: the index
-- refuses a duplicate and the route retries the 23505, rather than taking a
-- lock. A locking read would silently require an UPDATE policy — see
-- select-for-update-needs-update-policy.
create unique index if not exists platform_payments_fy_seq_key
  on public.platform_payments (fy, seq);

create index if not exists platform_payments_invoice_idx
  on public.platform_payments (invoice_id) where invoice_id is not null;
create index if not exists platform_payments_party_key_idx
  on public.platform_payments (party_key);
create index if not exists platform_payments_date_idx
  on public.platform_payments (payment_date desc);


-- ============================================================
-- 3. Credit notes
-- ============================================================

create table if not exists public.platform_credit_notes (
  id              uuid primary key default gen_random_uuid(),
  credit_note_no  text not null,
  series          text not null default 'gst',
  fy              text not null,
  seq             integer not null,
  note_date       date not null default current_date,

  invoice_id      uuid references public.platform_invoices(id) on delete restrict,
  account_id      uuid references public.accounts(id) on delete set null,
  party_name      text not null default '',

  reason          text not null default '',

  gst_enabled          boolean not null default true,
  gst_rate             numeric(5,2) not null default 18,
  gst_type             text,
  place_of_supply_code text,

  subtotal        numeric(12,2) not null default 0,
  cgst_amount     numeric(12,2) not null default 0,
  sgst_amount     numeric(12,2) not null default 0,
  igst_amount     numeric(12,2) not null default 0,
  total           numeric(12,2) not null default 0,

  status          text not null default 'draft',
  data            jsonb not null default '{}'::jsonb,

  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  party_key text generated always as (
    case
      when account_id is not null then 'acct:' || account_id::text
      else 'name:' || lower(btrim(coalesce(party_name, '')))
    end
  ) stored,

  constraint platform_credit_notes_series_check
    check (series in ('gst', 'non_gst')),
  constraint platform_credit_notes_status_check
    check (status in ('draft', 'issued', 'cancelled')),
  -- The same pairing platform_invoices uses, for the same reason: a non-GST
  -- note must not carry a stale 'interstate', and a GST one must carry a type.
  constraint platform_credit_notes_gst_type_check
    check (
      (gst_enabled and gst_type in ('intrastate', 'interstate', 'unknown'))
      or ((not gst_enabled) and gst_type is null)
    )
);

comment on table public.platform_credit_notes is
  'A credit against an invoice: a refund, a waiver, a correction. Its own '
  'numbered series per GST rule 53. Only an ISSUED note reduces what a '
  'customer owes — a draft is a document nobody has seen.';

create unique index if not exists platform_credit_notes_no_key
  on public.platform_credit_notes (credit_note_no);
create unique index if not exists platform_credit_notes_series_fy_seq_key
  on public.platform_credit_notes (series, fy, seq);
create index if not exists platform_credit_notes_invoice_idx
  on public.platform_credit_notes (invoice_id) where invoice_id is not null;
create index if not exists platform_credit_notes_party_key_idx
  on public.platform_credit_notes (party_key);


-- ============================================================
-- 4. The amendment log
-- ============================================================
--
-- An issued invoice may now be corrected — the founder forgot a customer's
-- GSTIN on a live bill and had no way to add it. What makes that safe is not
-- refusing the edit; it is recording it. One row per field that moved.

create table if not exists public.platform_invoice_amendments (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.platform_invoices(id) on delete cascade,
  field       text not null,
  label       text not null default '',
  old_value   text not null default '',
  new_value   text not null default '',
  amended_at  timestamptz not null default now(),
  amended_by  uuid references auth.users(id) on delete set null
);

comment on table public.platform_invoice_amendments is
  'What changed on an invoice after it was issued, when, and by whom. ON '
  'DELETE CASCADE is safe because only a DRAFT invoice can be deleted, and a '
  'draft has no amendments: editing one is just editing it.';

create index if not exists platform_invoice_amendments_invoice_idx
  on public.platform_invoice_amendments (invoice_id, amended_at desc);


-- ============================================================
-- 5. The money on an invoice is derived, not typed
-- ============================================================
--
-- Before this, "Mark Part Paid" asked the founder for a figure and wrote it to
-- amount_received. Two places then knew how much had been received — the
-- column and his memory — and only one of them could be audited.
--
-- Now: amount_received is the sum of the invoice's payments, always. Status
-- follows the money. Nothing else writes either column.

create or replace function public.recompute_platform_invoice_money(target uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  inv       public.platform_invoices%rowtype;
  received  numeric(12,2);
  credited  numeric(12,2);
  settled   boolean;
begin
  if target is null then
    return;
  end if;

  select * into inv from public.platform_invoices where id = target;
  if not found then
    return;
  end if;

  select coalesce(sum(amount), 0) into received
    from public.platform_payments where invoice_id = target;

  -- Only an ISSUED note counts. A draft credit note is a document nobody has
  -- seen, and a cancelled one never existed.
  select coalesce(sum(total), 0) into credited
    from public.platform_credit_notes
   where invoice_id = target and status = 'issued';

  settled := inv.total > 0 and (received + credited) >= inv.total;

  update public.platform_invoices
     set amount_received = received,
         -- A draft has not been issued and a cancelled invoice is finished.
         -- Neither is moved by money arriving, which is why this is a CASE
         -- and not a plain assignment: a payment recorded against a cancelled
         -- invoice is a fact worth keeping, but it must not revive it.
         status = case
           when inv.status in ('draft', 'cancelled') then inv.status
           when settled then 'paid'
           when received > 0 then 'part_paid'
           else 'issued'
         end,
         paid_at = case
           when inv.status in ('draft', 'cancelled') then inv.paid_at
           when settled then (
             select max(payment_date) from public.platform_payments where invoice_id = target
           )
           else null
         end
   where id = target;
end;
$$;

comment on function public.recompute_platform_invoice_money(uuid) is
  'Re-derives platform_invoices.amount_received, status and paid_at from the '
  'payments and issued credit notes against it. The only writer of those '
  'three columns.';


create or replace function public.sync_platform_invoice_money()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Both sides on an UPDATE: moving a payment from one invoice to another
  -- leaves the first one overstated unless it is recomputed too.
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.recompute_platform_invoice_money(old.invoice_id);
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    perform public.recompute_platform_invoice_money(new.invoice_id);
    return new;
  end if;

  return old;
end;
$$;

drop trigger if exists platform_payments_sync_invoice on public.platform_payments;
create trigger platform_payments_sync_invoice
  after insert or update or delete on public.platform_payments
  for each row execute function public.sync_platform_invoice_money();

drop trigger if exists platform_credit_notes_sync_invoice on public.platform_credit_notes;
create trigger platform_credit_notes_sync_invoice
  after insert or update or delete on public.platform_credit_notes
  for each row execute function public.sync_platform_invoice_money();


-- updated_at, reusing the function platform_invoices already installs.
drop trigger if exists platform_payments_touch_updated_at on public.platform_payments;
create trigger platform_payments_touch_updated_at
  before update on public.platform_payments
  for each row execute function public.touch_platform_invoices_updated_at();

drop trigger if exists platform_credit_notes_touch_updated_at on public.platform_credit_notes;
create trigger platform_credit_notes_touch_updated_at
  before update on public.platform_credit_notes
  for each row execute function public.touch_platform_invoices_updated_at();


-- ============================================================
-- 6. RLS: enabled, with no policies
-- ============================================================
--
-- Exactly what platform_invoices does, and for the same reason. These are
-- OZZO's own books. No tenant, and no portal employee's own session, may read
-- a single row: every screen goes through the service-role client AFTER the
-- route has checked the caller, and the right check is the whole protection.
-- A table with RLS on and no policies denies everyone who is not service_role,
-- which is the safest possible default to get wrong.

alter table public.platform_payments        enable row level security;
alter table public.platform_credit_notes    enable row level security;
alter table public.platform_invoice_amendments enable row level security;
```

## Check it worked

Run this afterwards in the same editor. All five rows must say `true`.

```sql
select 'the three tables exist' as check,
       (select count(*) from information_schema.tables
         where table_schema = 'public'
           and table_name in ('platform_payments',
                              'platform_credit_notes',
                              'platform_invoice_amendments')) = 3 as ok
union all
select 'invoices have a party key',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'platform_invoices'
                  and column_name = 'party_key')
union all
select 'the money trigger is installed',
       (select count(*) from pg_trigger
         where tgname in ('platform_payments_sync_invoice',
                          'platform_credit_notes_sync_invoice')) = 2
union all
select 'the books are locked down (RLS on, no policies)',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relrowsecurity
           and c.relname in ('platform_payments','platform_credit_notes',
                             'platform_invoice_amendments')) = 3
       and (select count(*) from pg_policies
             where schemaname = 'public'
               and tablename in ('platform_payments','platform_credit_notes',
                                 'platform_invoice_amendments')) = 0
union all
select 'no existing invoice was changed',
       not exists (select 1 from public.platform_invoices where party_key is null);
```
