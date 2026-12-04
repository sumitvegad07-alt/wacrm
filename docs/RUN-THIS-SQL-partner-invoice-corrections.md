# RUN THIS SQL — Invoice corrections (second, smaller piece)

You already ran `RUN-THIS-SQL-partner-accounting.md`. This is a follow-up to
it. Run it once, the same way.

**What it does, in plain terms:**

1. **Gives your already-paid invoices their receipts.** Before the Accounting
   module existed, "Mark Paid" just wrote a number onto the invoice — there
   was no receipt behind it. This creates the receipt that was always
   implied, so the invoice and the payments agree. Your invoice stays Paid,
   for the same amount, on the same date. Nothing is lost.
2. **Keeps the status honest when you correct a total.** If you correct a
   paid invoice from ₹13,500 to ₹15,000, it goes back to Part Paid with
   ₹1,500 owed, instead of still claiming to be fully paid.

**Is it safe?** Yes, and safe to run twice — the second run creates nothing
further. It adds no columns and deletes nothing.

## How

1. Supabase dashboard -> the **Mumbai** project (`ltigfpywdbfilsagtpyd`).
2. **SQL Editor** -> **New query**.
3. Paste the box below and press **Run**.

## The SQL

```sql
-- ============================================================
-- Two faults left by 20261204120000_partner_accounting.sql, both found the
-- same day, both about the SAME assumption: that an invoice's amount_received
-- is always the sum of its payment rows.
--
--   FAULT 1 — invoices that were marked paid BEFORE receipts existed.
--
--     The old screen had a "Mark Paid" button that wrote amount_received
--     directly. Every invoice settled that way carries a figure with NO
--     payment row behind it. The moment anything recomputed one of those from
--     its payments it would find zero, and a paid invoice would silently go
--     back to Issued with nothing received — erasing the record that the
--     customer had paid.
--
--     This was one line away from shipping: a repair block in the first draft
--     of this file would have done exactly that, to every settled invoice in
--     the book, in the name of tidying up.
--
--     The fix is not to avoid recomputing. It is to make the assumption TRUE:
--     every such invoice gets the receipt that was always implied.
--
--   FAULT 2 — a correction that changes the total.
--
--     The money columns were derived only from writes to platform_payments
--     and platform_credit_notes, because those were the only things that used
--     to change the sum. Correcting an invoice changes the OTHER side of the
--     comparison and nothing was watching it:
--
--       13,500 invoice, paid in full          -> 'paid'
--       corrected to 15,000
--       received is still 13,500, now LESS than the total
--       ...and the status still said 'paid', hiding a 1,500 balance on the
--       one screen whose job is to say what is owed.
--
-- ── The five questions ──
--
-- 1. A SECOND FK between the same two tables? None added; no FK at all.
-- 2. Does a touched column appear in a .select() string? amount_received,
--    status and paid_at all do. None changes name or type.
-- 3. A new trigger on a written table? Yes, on platform_invoices itself —
--    which is why the WHEN clause below is load-bearing rather than an
--    optimisation. Scenario: the F block of 90_partner_accounting.sql.
-- 4. Can an EXISTING row fail a new rule? No. Nothing here is a constraint;
--    it can refuse nothing. The backfill INSERTs and does not update, so no
--    existing invoice row is rewritten except by the recompute it triggers,
--    which lands on the figure that row already held.
-- 5. A tenant who has not configured this? Every table is platform_* —
--    OZZO's own book. No tenant table is read or written.
--
-- Idempotent throughout: safe to run twice.
-- ============================================================


-- ============================================================
-- 1. The receipts that were always implied
-- ============================================================
--
-- One payment row per invoice that has money against it and no receipt. Dated
-- paid_at where there is one, else the invoice date, so it lands in the right
-- financial year and the statement reads in the right order.
--
-- Mode 'other' and a reference saying where it came from: inventing "UPI" for
-- money whose method nobody recorded would be a worse lie than admitting the
-- method is unknown.
--
-- Running this a second time finds the receipt it created and skips.

do $$
declare
  inv     record;
  v_date  date;
  v_start date;
  v_fy    text;
  v_seq   integer;
  made    integer := 0;
begin
  for inv in
    select i.id, i.invoice_no, i.amount_received, i.paid_at, i.invoice_date,
           i.account_id, i.client_name
      from public.platform_invoices i
     where i.amount_received > 0
       and not exists (
             select 1 from public.platform_payments p where p.invoice_id = i.id)
     order by coalesce(i.paid_at, i.invoice_date), i.invoice_no
  loop
    v_date := coalesce(inv.paid_at, inv.invoice_date);

    -- The Indian financial year, the same way lib/invoices/fy.ts computes it:
    -- it starts on 1 April, so anything in Jan-Mar belongs to the year before.
    v_start := case
                 when extract(month from v_date) >= 4 then v_date
                 else v_date - interval '1 year'
               end;
    v_fy := to_char(v_start, 'YY') || '-' || to_char(v_start + interval '1 year', 'YY');

    select coalesce(max(seq), 0) + 1 into v_seq
      from public.platform_payments where fy = v_fy;

    insert into public.platform_payments
      (receipt_no, fy, seq, payment_date, invoice_id, account_id, party_name,
       amount, mode, reference, notes)
    values
      ('RCP/' || v_fy || '/' || lpad(v_seq::text, 3, '0'), v_fy, v_seq, v_date,
       inv.id, inv.account_id, coalesce(inv.client_name, ''),
       inv.amount_received, 'other',
       'Recorded before receipts existed',
       'Created automatically when the Accounting module arrived, from the amount '
       || 'already marked as received on ' || inv.invoice_no || '. The payment method '
       || 'was not recorded at the time.');

    made := made + 1;
  end loop;

  raise notice 'Receipts created for invoices settled before receipts existed: %', made;
end
$$;


-- ============================================================
-- 2. A correction that moves the total re-derives the money
-- ============================================================

create or replace function public.sync_platform_invoice_on_total_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.recompute_platform_invoice_money(new.id);
  return null;  -- AFTER trigger; the return value is ignored.
end;
$$;

comment on function public.sync_platform_invoice_on_total_change() is
  'Re-derives an invoice''s money columns when a correction moves its total. '
  'See the WHEN clause on its trigger for why this cannot recurse.';

drop trigger if exists platform_invoices_resync_on_total on public.platform_invoices;

-- ── The WHEN clause is load-bearing, not an optimisation ──
--
-- recompute_platform_invoice_money() UPDATEs this very table, so with no
-- condition this trigger would fire itself forever and every correction would
-- end in "stack depth limit exceeded".
--
-- `total` is the one column the recompute does NOT write — it writes
-- amount_received, status and paid_at — so "the total actually moved" is both
-- the right question to ask and a guarantee the inner update cannot fire this
-- again. IS DISTINCT FROM rather than <>, so a null on either side compares
-- rather than swallowing the row.
create trigger platform_invoices_resync_on_total
  after update of total on public.platform_invoices
  for each row
  when (old.total is distinct from new.total)
  execute function public.sync_platform_invoice_on_total_change();


-- ============================================================
-- 3. Settle anything still disagreeing
-- ============================================================
--
-- Deliberately AFTER the backfill, and deliberately narrow: an invoice whose
-- stored figure disagrees with the receipts that now exist. Before the
-- backfill this condition matched every invoice ever marked paid by hand and
-- would have reset them all. It should now match nothing at all.

do $$
declare
  target uuid;
  fixed  integer := 0;
begin
  for target in
    select i.id
      from public.platform_invoices i
     where i.status not in ('draft', 'cancelled')
       and i.amount_received is distinct from
           (select coalesce(sum(p.amount), 0)
              from public.platform_payments p where p.invoice_id = i.id)
  loop
    perform public.recompute_platform_invoice_money(target);
    fixed := fixed + 1;
  end loop;

  raise notice 'Invoices whose stored figure disagreed with their receipts: %', fixed;
end
$$;
```

## Check it worked

```sql
select 'the resync trigger is installed' as check,
       exists (select 1 from pg_trigger
                where tgname = 'platform_invoices_resync_on_total') as ok
union all
select 'every settled invoice now has receipts behind it',
       not exists (
         select 1 from public.platform_invoices i
          where i.amount_received > 0
            and not exists (select 1 from public.platform_payments p
                             where p.invoice_id = i.id))
union all
select 'and no invoice lost the money it had',
       not exists (
         select 1 from public.platform_invoices i
          where i.status not in ('draft','cancelled')
            and i.amount_received is distinct from
                (select coalesce(sum(p.amount),0) from public.platform_payments p
                  where p.invoice_id = i.id));

-- Your invoice, before and after. It should still say paid / 13500.
select invoice_no, status, amount_received, total, paid_at
  from public.platform_invoices
 where invoice_no = 'OZZO/26-27/B001';
```
