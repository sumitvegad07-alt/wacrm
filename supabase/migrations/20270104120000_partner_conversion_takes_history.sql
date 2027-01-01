-- ============================================================
-- Converting a lead also takes its calls and recordings, and leads
-- converted earlier are brought up to the same rule. Safe to run twice.
--
-- 1. Second FK between two tables? No key is added.
-- 2. Touched column in a .select()? No column changes.
-- 3. New trigger on a written table? Yes: partner_leads, only when it is
--    converted. supabase/tests/98_partner_conversion_history.sql
-- 4. Can an existing row fail a new rule? There is no new rule.
-- 5. A tenant who has not configured this? Only partner_* tables are touched.
--
-- 20261125120000 left old converted leads alone on purpose. The founder asked
-- for them to go on 2027-01-01.
-- ============================================================
begin;

-- Definer: a call may be written only by the person whose phone it came off,
-- who is often not the person converting.
create or replace function public.partner_lead_calls_follow_conversion()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update partner_calls
     set lead_id = null, customer_id = new.converted_customer_id
   where lead_id = new.id;
  return null;
end;
$$;
revoke all on function public.partner_lead_calls_follow_conversion() from public, anon, authenticated;

drop trigger if exists partner_lead_calls_follow_conversion on public.partner_leads;
create trigger partner_lead_calls_follow_conversion
  after update of converted_customer_id on public.partner_leads
  for each row
  when (old.converted_customer_id is null and new.converted_customer_id is not null)
  execute function public.partner_lead_calls_follow_conversion();

-- ── leads converted before this ──────────────────────────────
-- The customer exists, but the lead was never marked.
update public.partner_leads l
   set converted_customer_id = c.id,
       converted_at = coalesce(l.converted_at, c.created_at)
  from public.partner_customers c
 where c.source_lead_id = l.id
   and l.converted_customer_id is null;

update public.partner_leads
   set record_status = 'inactive'
 where converted_customer_id is not null
   and record_status = 'active';

update public.partner_calls k
   set lead_id = null, customer_id = l.converted_customer_id
  from public.partner_leads l
 where l.id = k.lead_id
   and l.converted_customer_id is not null;

update public.partner_tasks t
   set lead_id = null, customer_id = l.converted_customer_id
  from public.partner_leads l
 where l.id = t.lead_id
   and l.converted_customer_id is not null;

-- 'converted' is the lead's own closing line; the customer has its own.
insert into public.partner_module_activities
  (user_id, module_name, record_id, action, message, details, created_at)
select a.user_id, 'customer', l.converted_customer_id, a.action, a.message, a.details, a.created_at
  from public.partner_module_activities a
  join public.partner_leads l on l.id = a.record_id
 where a.module_name = 'lead'
   and a.action <> 'converted'
   and l.converted_customer_id is not null
   and not exists (
     select 1 from public.partner_module_activities b
      where b.module_name = 'customer'
        and b.record_id = l.converted_customer_id
        and b.action = a.action
        and b.created_at = a.created_at
        and b.message is not distinct from a.message);

commit;
