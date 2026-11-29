-- ════════════════════════════════════════════════════════════════════════════
-- A customer's name is the BUSINESS, not the person who answers the phone.
--
-- The founder, 2026-11-29:
--
--   "migration pharm is customer and kantilal mahiwal is the contact person,
--    then all the reports must show migration pharm, not kantilal mahiwal."
--
-- `contacts.company` is the business and `contacts.name` is the person there;
-- `leads.company`/`leads.name` is the business and `leads.contact_person` is
-- the person. Every denormalised label column in this schema was supposed to
-- store `coalesce(nullif(company,''), name)` — orders, payments and
-- site_visits all do (20261012100000, 20261012110000). TWO did not:
--
--   * `quotations.customer_name`   — stored `c.name` / `l.name`
--   * `deals.contact_name`         — stored `c.name`
--
-- Both are written by a BEFORE trigger and both are read straight onto the
-- screen and into reports and exports, so every quotation in the account has
-- been showing the contact person where it says Customer. 665 rows here.
--
-- Five questions, per docs/engineering/WORKING-AGREEMENT.md:
--
--  1. Second FK between these tables? No. No FK is added or dropped; this
--     replaces two trigger FUNCTIONS and rewrites the values in three
--     existing text columns.
--  2. Does a touched column appear in a `.select()` string? Yes —
--     `customer_name` on quotations (list, export, column filter) and
--     `contact_name` on deals. Nothing about their TYPE or presence changes,
--     only what the text says, which is the point. Grepped both repos.
--  3. New trigger / policy / constraint on a written table? No new ones. The
--     two existing triggers keep their names, their timing and their column
--     lists; only the expression inside changes.
--  4. Can an existing row fail the new rule? No. `coalesce` cannot fail, and
--     a customer with no company still resolves to the person exactly as
--     before.
--  5. A tenant who has not configured this feature? Nothing to configure. An
--     account whose customers carry no `company` sees no change at all,
--     because the fallback is the value that is there today.
--
-- Consequence worth stating: a SAVED column filter or saved view holding a
-- contact person's name against the Quotation list stops matching after the
-- backfill, because that value is no longer in the column. That is the fix
-- working, not a regression.
-- ════════════════════════════════════════════════════════════════════════════

-- ── Quotations ──────────────────────────────────────────────────────────────
create or replace function public.quotations_fill_search_columns()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_customer text;
  v_creator text;
begin
  -- The business, falling back to the person only when there is no business
  -- on the record. `nullif(company,'')` because the form writes '' and not
  -- NULL for an empty box, and coalesce would happily keep the empty string.
  select coalesce(nullif(c.company, ''), c.name) into v_customer
    from public.contacts c where c.id = new.contact_id;
  if v_customer is null then
    select coalesce(nullif(l.company, ''), l.name) into v_customer
      from public.leads l where l.id = new.lead_id;
  end if;
  select p.full_name into v_creator from public.profiles p where p.user_id = new.user_id limit 1;

  new.customer_name := v_customer;
  new.creator_name := v_creator;
  new.search_text := trim(regexp_replace(
    lower(coalesce(new.quotation_number, '') || ' ' || coalesce(v_customer, '') || ' ' ||
          public.quotations_custom_search_text(new.id)), '\s+', ' ', 'g'));
  return new;
end;
$$;

-- Backfill EVERY quotation, not only the ones with a null search_text: the
-- rows that need this are precisely the ones that were already filled in, with
-- the wrong name. `updated_at` is left alone — this corrects a derived label,
-- it is not somebody editing the quotation.
alter table public.quotations disable trigger set_updated_at;

update public.quotations q
   set customer_name = d.customer_name,
       search_text = trim(regexp_replace(
         lower(coalesce(q.quotation_number, '') || ' ' || coalesce(d.customer_name, '') || ' ' ||
               public.quotations_custom_search_text(q.id)), '\s+', ' ', 'g'))
  from (
    select q2.id,
           coalesce(
             (select coalesce(nullif(c.company, ''), c.name) from public.contacts c where c.id = q2.contact_id),
             (select coalesce(nullif(l.company, ''), l.name) from public.leads l where l.id = q2.lead_id)
           ) as customer_name
      from public.quotations q2
  ) d
 where d.id = q.id
   and q.customer_name is distinct from d.customer_name;

alter table public.quotations enable trigger set_updated_at;

-- ── Deals ───────────────────────────────────────────────────────────────────
-- `contact_name` keeps its name (it is the column the Customer filter reads),
-- but it now holds what the Customer column SHOWS. A filter that matches on a
-- value the screen never displays is a dead control, which is the same bug in
-- a different costume.
create or replace function public.deals_fill_search_columns()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text;
  v_phone text;
  v_assignee text;
begin
  select coalesce(nullif(c.company, ''), c.name), c.phone into v_name, v_phone
    from public.contacts c where c.id = new.contact_id;
  select p.full_name into v_assignee
    from public.profiles p where p.user_id = new.user_id limit 1;

  new.contact_name := v_name;
  new.contact_phone := v_phone;
  new.assignee_name := v_assignee;
  return new;
end;
$$;

alter table public.deals disable trigger set_updated_at;

update public.deals dl
   set contact_name = d.contact_name
  from (
    select d2.id,
           (select coalesce(nullif(c.company, ''), c.name)
              from public.contacts c where c.id = d2.contact_id) as contact_name
      from public.deals d2
  ) d
 where d.id = dl.id
   and dl.contact_name is distinct from d.contact_name;

alter table public.deals enable trigger set_updated_at;

comment on function public.quotations_fill_search_columns() is
  'Fills quotations.customer_name / creator_name / search_text. customer_name is the '
  'BUSINESS — coalesce(nullif(company,''''), name) on the contact, then the lead — never '
  'the contact person. See migration 20261129120000.';

comment on function public.deals_fill_search_columns() is
  'Fills deals.contact_name / contact_phone / assignee_name. contact_name is the BUSINESS '
  '— coalesce(nullif(company,''''), name) — because it is what the Customer column shows '
  'and what its filter matches. See migration 20261129120000.';
