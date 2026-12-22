# Run this SQL — call logs and recordings

Open the Supabase SQL Editor for the Mumbai project and paste everything below the line.
It makes one new table, `partner_calls`, and one private storage bucket. It changes no
existing table, so nothing that works today can break.

After it runs, calls sent from the OZZO Partner app appear on the matching lead or
customer timeline.

---

```sql
-- Call logs and their recordings, collected from the founder's own phone and
-- shown on a lead's or customer's timeline in the partner portal.
--
-- THE FIVE QUESTIONS (docs/engineering/WORKING-AGREEMENT.md section 3)
--
-- 1. Is this the second FK between these two tables?
--    No. partner_calls is new and holds exactly ONE foreign key to each of
--    partner_employees, partner_leads and partner_customers, so every
--    PostgREST embed of the form partner_calls(...) resolves without being
--    named. This is the rule that orders broke on for three days; a SECOND
--    reference from this table to any of those three must be added as
--    child!<constraint>(...) everywhere and registered in AMBIGUOUS_EMBEDS.
--
-- 2. Does a column I am touching appear in a .select() string?
--    No existing one. Nothing selects this table yet; the timeline select is
--    added in the same change and is the only reader.
--
-- 3. Does this add or change a trigger, policy or constraint on a table that
--    already holds rows?
--    No. Every policy and constraint here is on the new table or on the new
--    storage bucket. No existing table is touched.
--
-- 4. Can an existing row fail the new rule?
--    There are no existing rows. The NOT NULLs apply only to what the phone
--    inserts from now on.
--
-- 5. What does this do to a tenant who has not configured the feature?
--    Nothing. The table stays empty, so the timeline simply has no call
--    entries to draw and every existing screen is byte-for-byte unchanged.
--    Only the founder's own phone writes here; no other app knows the table
--    exists.

create table if not exists public.partner_calls (
  id uuid primary key default gen_random_uuid(),

  -- Whose phone it came off. Not auth.uid(): every other partner table keys
  -- on partner_employees.id and partner_scope_ids() is expressed in those.
  employee_id uuid not null references public.partner_employees(id) on delete cascade,

  direction text not null check (direction in ('incoming','outgoing','missed','rejected','blocked')),

  -- As the handset recorded it, prefix and all. NOT normalised on the way in:
  -- the raw value is evidence, and the last-ten-digits rule that matches it to
  -- a recording lives in the app where it can be tested and corrected.
  number text not null,

  -- Whatever the phone's own address book called them, if anything.
  contact_name text,

  started_at timestamptz not null,
  duration_seconds integer not null default 0 check (duration_seconds >= 0),

  lead_id uuid references public.partner_leads(id) on delete set null,
  customer_id uuid references public.partner_customers(id) on delete set null,

  -- The object's path inside the private call-recordings bucket. Null until
  -- the audio has finished uploading, and null forever for a call that was
  -- never recorded -- a missed call, or one made before recording was on.
  recording_path text,
  recording_bytes bigint check (recording_bytes is null or recording_bytes > 0),

  created_at timestamptz not null default now()
);

-- One call, one row, however many times the phone re-sends it. The phone
-- re-reads its whole call log on every sync and has no memory the server can
-- trust, so the SERVER decides what is a duplicate. A number cannot be dialled
-- twice in the same millisecond from one handset.
create unique index if not exists partner_calls_once
  on public.partner_calls (employee_id, number, started_at);

-- The timeline reads by record, newest first; the sync reads by employee to
-- find out how far it got.
create index if not exists partner_calls_lead on public.partner_calls (lead_id, started_at desc)
  where lead_id is not null;
create index if not exists partner_calls_customer on public.partner_calls (customer_id, started_at desc)
  where customer_id is not null;
create index if not exists partner_calls_employee on public.partner_calls (employee_id, started_at desc);

alter table public.partner_calls enable row level security;

-- Reading follows the SAME rule as an activity: you need the right, and the
-- call must belong to someone inside your scope. A call is as revealing as a
-- note on the record, so it is not given a looser rule of its own.
drop policy if exists partner_calls_select on public.partner_calls;
create policy partner_calls_select on public.partner_calls
  for select to authenticated
  using (public.partner_has_right('view_activities')
         and employee_id in (select public.partner_scope_ids()));

-- Writing is only ever your OWN calls. There is no sense in which one person
-- logs another's phone, and allowing it would let any employee fabricate a
-- call history for somebody else.
drop policy if exists partner_calls_insert on public.partner_calls;
create policy partner_calls_insert on public.partner_calls
  for insert to authenticated
  with check (employee_id = public.partner_me());

drop policy if exists partner_calls_update on public.partner_calls;
create policy partner_calls_update on public.partner_calls
  for update to authenticated
  using (employee_id = public.partner_me())
  with check (employee_id = public.partner_me());

-- A private bucket. No policy grants anyone a direct read: the portal mints a
-- short-lived signed URL after it has checked the right, so a leaked object
-- path is worth nothing on its own. The phone uploads with a signed upload
-- URL for the same reason -- and because the longest recording on the
-- founder's handset is 29 MB, which no Vercel route could carry anyway.
-- Guarded: the local test harness is a plain PostgreSQL with no Supabase
-- storage schema, so an unguarded insert here errors on every run and buries
-- a real failure in noise. Same reason the alert-rules migration wraps its
-- cron calls.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public)
    values ('call-recordings', 'call-recordings', false)
    on conflict (id) do nothing;
  else
    raise notice 'storage schema absent -- bucket call-recordings not created here';
  end if;
end $$;

comment on table public.partner_calls is
  'Call log entries collected from a partner employee''s phone, with the path to the recording when the handset saved one. Written only by the OZZO Partner app.';
```
