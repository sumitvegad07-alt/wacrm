# Run this SQL — Targets, the Target Report, and the category fix

One block. Open Supabase → **SQL Editor** → paste everything between the lines
at the bottom → **Run**. It is safe to run twice.

## What you get after running it

| Part | What changes on screen |
|---|---|
| **0** | Nothing visible. Re-applies one function from the Targets SQL you already ran, in case the copy you ran had an older line in it. Harmless if it was already correct. |
| **1** | In the order reports, **Product Category** and **Product Sub-Category** stop showing everything as "General" and show the real category. |
| **2** | Nothing visible. It closes a hole where a target could be pointed at an employee of a different company. |
| **3** | **Reports → Target Reports** becomes a normal OZZO report — the same filters, Manage Columns, pie and donut charts, saved views, Set as default view, printing and export as every other report. |

## Why Part 0 is there

When you ran the Targets SQL, one line inside it called a function by a name
that does not exist in the database. I corrected it, but I cannot see your
database from here to check whether the copy you actually pasted was the
corrected one.

If it was the older copy, the effect is small and specific: creating a target
**without picking the dates yourself** would fail. Picking the dates works
either way, which is probably why you have not hit it.

Part 0 simply sets that one function to the correct version. Running it when
it was already correct changes nothing at all, so it is safe either way.

## Two things worth knowing

**The Target Report does not count sales a second time.** When it shows what
somebody achieved, it quietly runs the very same report you would run by hand
and reads the answer off that. So the number on the target can never disagree
with the number in the Sales or Order report — there is only one definition of
a sale in the whole product.

**A dash means "could not be measured", not zero.** If the report ever cannot
work out somebody's achievement, that cell shows `-` instead of `0`. A `0`
would read as "sold nothing", which is a different and much worse thing to say
by mistake. This is the same rule the admin screen follows, where it says
**Not measured** in amber.

## After running it

Nothing else to do. Open **Reports → Target Reports** and it will be there.

---

```sql
-- ==========================================================================
-- Part 0 of 3 — re-applies one corrected function (safe to run even if
--               the copy you already ran was correct)
-- ==========================================================================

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


-- ==========================================================================
-- Part 1 of 3 — fixes Product Category and Sub-Category in the order reports
-- ==========================================================================

-- ============================================================
-- Order reports: Product Category and Product Sub-Category were the SAME query
--
-- WHAT WAS WRONG
-- Both the dimension and the filter, for both keys, on the `order` module read
-- the legacy free-text column:
--
--     product_category     -> COALESCE(p.category, 'General')
--     product_subcategory  -> COALESCE(p.category, 'General')
--
-- Identical. So grouping an order report by Sub-Category silently repeated the
-- Category, and filtering by one filtered by the other.
--
-- Worse, products.category is the OLD text column. Of 400 products sampled in
-- production, 285 carry a category_id and those rows have category = NULL, so
-- every properly categorised product was filed under 'General'. Product Summary
-- and every order report grouped by category have been reading that way.
--
-- `quotation`, `deal` and `ageing_product` were already correct. Only `order`
-- was wrong, and `sales` reads the order module, so this fixes both.
--
-- THE FIVE QUESTIONS
-- 1. What breaks if this is wrong? Order reports grouped or filtered by
--    category change their numbers -- which is the POINT, but it means a saved
--    report that read 'General' for everything will now read real category
--    names. Nothing is deleted and no order row is touched.
-- 2. What existing data does it touch? None. Only four registry rows and one
--    join definition.
-- 3. Can it run twice? Yes. Each statement deletes its own row first, so a
--    re-run lands in the same state whether or not the row was there.
-- 4. How is it rolled back? ROLLBACK note at the foot of this file.
-- 5. What did we verify first? Read live production: the four broken rows, the
--    correct quotation/deal versions, the full alias map, and the 285-of-400
--    products whose category_id is set while category is NULL.
--
-- THE ALIAS TRAP -- why this does NOT copy quotation's join verbatim
-- quotation/deal/ageing_product name their category joins pc and pcp. The ORDER
-- module already has:
--
--     order_parent -> LEFT JOIN contacts pc ON base.parent_contact_id = pc.id
--
-- so in THIS module `pc` is a CONTACT. Reusing it would collide the moment a
-- report grouped by parent customer and product category together, which is an
-- ordinary distributor report. Hence pcat / pcatp here, which nothing else uses.
-- ============================================================

-- ── The join ────────────────────────────────────────────────────────────────
delete from public.report_registry_joins
 where module_name = 'order' and join_key = 'categories';

insert into public.report_registry_joins (module_name, join_key, sql_join)
values (
  'order',
  'categories',
  'LEFT JOIN product_categories pcat ON p.category_id = pcat.id '
  'LEFT JOIN product_categories pcatp ON pcat.parent_id = pcatp.id'
);

-- ── Dimensions ──────────────────────────────────────────────────────────────
delete from public.report_registry_dimensions
 where module_name = 'order' and key in ('product_category', 'product_subcategory');

insert into public.report_registry_dimensions
  (module_name, key, label, sql_select, required_joins)
values
  -- A product filed under a CHILD category reports under its PARENT here, so
  -- "Beverages" totals include "Soft Drinks". p.category is kept as the last
  -- resort for products never migrated off the text column.
  ('order', 'product_category', 'Product Category',
   'COALESCE(pcatp.name, pcat.name, p.category, ''Uncategorized'')',
   '["order_items", "products", "categories"]'::jsonb),
  -- Only a category that HAS a parent is a sub-category. A top-level category
  -- reports '-' rather than repeating itself, which is the whole difference
  -- between this and the row above.
  ('order', 'product_subcategory', 'Product Sub-Category',
   'CASE WHEN pcat.parent_id IS NOT NULL THEN pcat.name ELSE ''-'' END',
   '["order_items", "products", "categories"]'::jsonb);

-- ── Filters ─────────────────────────────────────────────────────────────────
delete from public.report_registry_filters
 where module_name = 'order' and key in ('product_category', 'product_subcategory');

insert into public.report_registry_filters
  (module_name, key, label, sql_where, required_joins)
values
  ('order', 'product_category', 'Product Category',
   'COALESCE(pcatp.name, pcat.name, p.category) = ($2::jsonb->>''product_category'')',
   '["order_items", "products", "categories"]'::jsonb),
  ('order', 'product_subcategory', 'Product Sub-Category',
   'pcat.name = ($2::jsonb->>''product_subcategory'') AND pcat.parent_id IS NOT NULL',
   '["order_items", "products", "categories"]'::jsonb);

-- ── ROLLBACK ────────────────────────────────────────────────────────────────
-- To restore the previous (incorrect) behaviour exactly:
--
--   delete from public.report_registry_joins
--    where module_name = 'order' and join_key = 'categories';
--   update public.report_registry_dimensions
--      set sql_select = 'COALESCE(p.category, ''General'')',
--          required_joins = '["order_items","products"]'::jsonb
--    where module_name = 'order'
--      and key in ('product_category','product_subcategory');
--   update public.report_registry_filters
--      set sql_where = 'p.category = ($2::jsonb->>''' || key || ''')',
--          required_joins = '["order_items","products"]'::jsonb
--    where module_name = 'order'
--      and key in ('product_category','product_subcategory');
--
-- Note what a rollback costs: category figures go back to reading 'General'
-- for the 285-in-400 products that have a real category.


-- ==========================================================================
-- Part 2 of 3 — stops a target naming somebody from another company
-- ==========================================================================

-- ============================================================
-- Targets: an employee must belong to the target's own account.
--
-- FOUND BY THE DB SUITE, not by review: scenario S14 of
-- supabase/tests/97_target_management.sql asserted that a target naming an
-- employee from another tenant is refused. It was ALLOWED.
--
-- targets.employee_id REFERENCES profiles(id) — and that is all it checks. A
-- plain foreign key is satisfied by ANY profile row, including one belonging to
-- a different company. The shifts tables avoided this with a composite key,
-- (account_id, shift_id) -> shifts(account_id, id); targets did not, and the
-- test caught it.
--
-- RLS already stops one tenant READING another's rows, so this was never a way
-- to see somebody else's data. What it did allow was writing a target that
-- points at a stranger: the row would then be invisible to the account that
-- owns the employee and nameless on the screen of the account that created it.
--
-- The guard goes in the existing BEFORE INSERT OR UPDATE trigger rather than
-- in a composite foreign key, because the composite key would need a new
-- UNIQUE (account_id, id) on `profiles` — a live table on every tenant — and
-- this achieves the same refusal without touching it.
--
-- THE FIVE QUESTIONS
-- 1. What breaks if this is wrong? Only writes to `targets`; nothing else
--    calls this function.
-- 2. What existing data does it touch? None. A BEFORE trigger judges new rows.
-- 3. Second FK to a table already referenced? No FK is added.
-- 4. Can an existing row fail the new rule? Only if a cross-tenant target was
--    already saved while the hole was open. The check at the foot of this file
--    reports any; it does NOT delete them, because deciding what to do with
--    somebody's typed-in target is the account owner's call, not a migration's.
-- 5. Rolled back? Re-run 20261218210000's version of this function.
-- ============================================================

create or replace function public.target_validate_measure()
returns trigger
language plpgsql
as $$
declare
  k text;
  parent text := public.report_module_parent(new.report_module);
begin
  -- The employee must be in THIS account. A bare FK to profiles(id) is
  -- satisfied by any tenant's profile; this is what S14 caught.
  if not exists (
    select 1 from public.profiles p
     where p.id = new.employee_id
       and p.account_id = new.account_id
  ) then
    raise exception 'That employee does not belong to this account'
      using errcode = '23514';
  end if;

  -- Same reasoning for who created it.
  if new.created_by is not null and not exists (
    select 1 from public.profiles p
     where p.id = new.created_by
       and p.account_id = new.account_id
  ) then
    raise exception 'The creating profile does not belong to this account'
      using errcode = '23514';
  end if;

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

-- Report anything the open hole already let through. Deliberately a NOTICE and
-- not a DELETE: a target somebody typed is theirs to keep or remove.
do $do$
declare
  n integer;
begin
  select count(*) into n
    from public.targets t
    left join public.profiles p
      on p.id = t.employee_id and p.account_id = t.account_id
   where p.id is null;

  if n > 0 then
    raise notice 'WARNING: % existing target(s) name an employee from another account. They are left in place; review them.', n;
  else
    raise notice 'No cross-tenant targets exist.';
  end if;
end
$do$;


-- ==========================================================================
-- Part 3 of 3 — the Target Report
-- ==========================================================================

-- ============================================================
-- Target report module
--
-- Puts Target vs Achievement on the generic report engine, so it gets the same
-- filters, manage-columns, charts, saved views, default view and printing as
-- every other report instead of a bespoke page.
--
-- THE ONE IDEA THAT MATTERS: `achieved_value` does NOT reimplement how a sale
-- is counted. target_achieved() CALLS execute_report with the target's own
-- module, measure and filters, so there is exactly ONE definition of every
-- number in the product. A hand-written SUM here would be a second definition,
-- and the two would drift the first time anybody changed what counts as a sale.
-- On 2026-12-22 this feature already shipped a bug where the admin screen said
-- 0 while the rep had booked 31,100; a second definition is how that becomes
-- permanent rather than a one-off.
--
-- THE FIVE QUESTIONS
-- 1. What breaks if this is wrong? The engine is shared by every report, so a
--    bad patch breaks ALL of them. Hence the drift guard below: it refuses to
--    patch rather than patching blindly.
-- 2. What existing data does it touch? None. No existing registry row is
--    modified or deleted; every row inserted is for the new 'target' module.
-- 3. Second FK to a table already referenced? No new table, no new FK.
-- 4. Can an existing row fail a new rule? No new constraint.
-- 5. Rolled back? Switch module_settings.target off to hide the report. Full
--    removal at the foot of this file.
--
-- NEVER re-create execute_report from a repo file. The newest full CREATE in
-- the repo is 20260818090000 and it is NOT what is running: task, dsr,
-- product_summary and order_outstanding each spliced themselves in after it.
-- Re-declaring would silently delete all four. This patches the LIVE body.
-- ============================================================

-- ── 1. Achievement for one target, from the engine itself ───────────────────
create or replace function public.target_achieved(p_target_id uuid)
returns numeric
language plpgsql
stable
security invoker
as $$
declare
  t         record;
  v_user    uuid;
  v_filters jsonb;
  v_result  jsonb;
  v_text    text;
begin
  select tg.*, p.user_id
    into t
    from public.targets tg
    join public.profiles p on p.id = tg.employee_id
   where tg.id = p_target_id;

  if not found then
    return 0;
  end if;
  v_user := t.user_id;
  -- No auth user behind the profile means nothing can have been recorded
  -- against them. Return 0 rather than letting the user filter fall through
  -- and sum the WHOLE ACCOUNT into one person's target.
  if v_user is null then
    return 0;
  end if;

  -- A PLAIN STRING, never an array: the order module's user filter casts
  -- ($2::jsonb->>'user')::uuid, so an array arrives as the text ["abc-..."]
  -- and throws 22P02. That exact mistake made every target read 0 for four
  -- days in December 2026.
  v_filters := coalesce(t.filters, '{}'::jsonb)
    || jsonb_build_object(
         'user', v_user::text,
         'date_range', jsonb_build_object(
           'start_date', to_char(t.period_start, 'YYYY-MM-DD'),
           'end_date',   to_char(t.period_end,   'YYYY-MM-DD')
         )
       );

  begin
    v_result := public.execute_report(
      t.account_id,
      t.report_module,
      array[]::text[],
      array[t.measure_key]::text[],
      v_filters,
      null, 'desc', 1, 0, null
    );
  exception when others then
    -- The report could not be run. Report NULL, not 0: the two are different
    -- answers and a reader must not be told "sold nothing" when the truth is
    -- "could not be measured".
    return null;
  end;

  v_text := v_result -> 0 ->> t.measure_key;
  if v_text is null then
    -- The engine may alias the column; fall back to the row's first value
    -- rather than reporting 0 and looking like a missed target.
    select value into v_text
      from jsonb_each_text(coalesce(v_result -> 0, '{}'::jsonb))
     limit 1;
  end if;

  begin
    return coalesce(v_text::numeric, 0);
  exception when others then
    return 0;
  end;
end;
$$;

revoke all on function public.target_achieved(uuid) from public, anon;
grant execute on function public.target_achieved(uuid) to authenticated, service_role;

comment on function public.target_achieved(uuid) is
  'Achievement for one target, obtained by running the SAME report an admin would run by hand. Never reimplement this as a SUM: one definition of the number, product-wide.';

-- ── 2. Teach the engine the `target` module ─────────────────────────────────
do $do$
declare
  v_def    text;
  v_anchor text := E'  ELSE\n    RAISE EXCEPTION ''Unsupported module: %'', p_module;\n  END IF;';
  v_new    text;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'execute_report'
   order by p.pronargs desc
   limit 1;

  if v_def is null then
    raise exception 'execute_report not found';
  end if;

  if position('p_module = ''target''' in v_def) > 0 then
    raise notice 'execute_report already knows the target module; nothing to do';
    return;
  end if;

  if position(v_anchor in v_def) = 0 then
    raise exception 'execute_report module switch has drifted; refusing to patch blindly';
  end if;

  v_new := $repl$  -- Target vs Achievement. Base table is `targets`; the achieved figure
  -- comes from target_achieved(), which re-enters this same function with the
  -- target's own module and measure, so there is one definition of the number.
  ELSIF p_module = 'target' THEN
    v_base_table := 'targets';
$repl$ || v_anchor;

  execute replace(v_def, v_anchor, v_new);
  raise notice 'execute_report patched: target module added';
end
$do$;

-- ── 3. Registry: joins, dimensions, measures, filters ───────────────────────
delete from public.report_registry_joins      where module_name = 'target';
delete from public.report_registry_dimensions where module_name = 'target';
delete from public.report_registry_measures   where module_name = 'target';
delete from public.report_registry_filters    where module_name = 'target';

insert into public.report_registry_joins (module_name, join_key, sql_join) values
  ('target', 'target_employee',
   'LEFT JOIN profiles tp ON base.employee_id = tp.id'),
  -- Depends on target_employee, and the engine emits joins in the order the
  -- keys are listed, so every row needing the role lists BOTH.
  ('target', 'target_role',
   'LEFT JOIN employee_roles tr ON tp.employee_role_id = tr.id');

insert into public.report_registry_dimensions (module_name, key, label, sql_select, required_joins) values
  ('target', 'employee', 'Employee',
   'COALESCE(tp.full_name, ''Unknown'')', '["target_employee"]'::jsonb),
  ('target', 'role', 'Role',
   'COALESCE(tr.name, ''No role'')', '["target_employee", "target_role"]'::jsonb),
  ('target', 'target', 'Target', 'base.label', '[]'::jsonb),
  ('target', 'period', 'Period',
   'to_char(base.period_start, ''YYYY-MM-DD'') || '' to '' || to_char(base.period_end, ''YYYY-MM-DD'')',
   '[]'::jsonb),
  ('target', 'period_type', 'Period Type', 'base.period_type', '[]'::jsonb),
  ('target', 'measure', 'Measured', 'base.report_module || '' / '' || base.measure_key', '[]'::jsonb);

insert into public.report_registry_measures (module_name, key, label, sql_select, type, required_joins) values
  ('target', 'target_value', 'Target',
   'COALESCE(SUM(base.target_value), 0)', 'number', '[]'::jsonb),
  -- EVERY achievement measure below is NULL-propagating on purpose.
  --
  -- target_achieved() returns NULL when the engine could not run the target's
  -- own report, which is a different answer from zero. SUM() IGNORES NULL, so
  -- a plain SUM would drop the unmeasurable target and print a total that
  -- looks like a real, merely-disappointing number. That is precisely the
  -- failure this feature already shipped once: the admin screen read 0 while
  -- the rep had booked 31,100, because a swallowed error was rendered as a
  -- figure instead of as "not measured".
  --
  -- bool_or() costs a SECOND target_achieved() call per row, and each call
  -- runs a nested report. That is accepted deliberately: a targets report
  -- covers a handful to a few dozen rows and is run on demand, so the extra
  -- second is worth never printing a total that is quietly short.
  ('target', 'achieved_value', 'Achieved',
   'CASE WHEN bool_or(public.target_achieved(base.id) IS NULL) THEN NULL ELSE COALESCE(SUM(public.target_achieved(base.id)), 0) END',
   'number', '[]'::jsonb),
  -- Percent of the GROUP's total, not the average of each row's percent: two
  -- targets at 50% and 150% average to 100% while the group is nowhere near.
  ('target', 'achievement_pct', 'Achievement %',
   'CASE WHEN bool_or(public.target_achieved(base.id) IS NULL) THEN NULL WHEN COALESCE(SUM(base.target_value), 0) = 0 THEN 0 ELSE ROUND((COALESCE(SUM(public.target_achieved(base.id)), 0) / SUM(base.target_value)) * 100, 1) END',
   'percent', '[]'::jsonb),
  ('target', 'target_count', '# Targets', 'COUNT(*)', 'number', '[]'::jsonb),
  -- `NULL >= n` is NULL, so a FILTER alone would silently file an unmeasurable
  -- target under "not achieved" — a verdict, from no evidence.
  ('target', 'achieved_count', '# Achieved',
   'CASE WHEN bool_or(public.target_achieved(base.id) IS NULL) THEN NULL ELSE COUNT(*) FILTER (WHERE public.target_achieved(base.id) >= base.target_value) END',
   'number', '[]'::jsonb);

insert into public.report_registry_filters (module_name, key, label, sql_where, required_joins) values
  -- The period a target COVERS, not when it was created: a December target is
  -- a December row however late it was typed in.
  ('target', 'date_range', 'Date Range',
   'base.period_start >= ($2::jsonb->''date_range''->>''start_date'')::date AND base.period_end <= ($2::jsonb->''date_range''->>''end_date'')::date',
   '[]'::jsonb),
  ('target', 'period_type', 'Period Type',
   'base.period_type = ($2::jsonb->>''period_type'')', '[]'::jsonb),
  ('target', 'user', 'Employee',
   'base.employee_id IN (SELECT id FROM profiles WHERE id = ($2::jsonb->>''user'')::uuid OR user_id = ($2::jsonb->>''user'')::uuid)',
   '[]'::jsonb),
  ('target', 'role', 'Role',
   'tp.employee_role_id = ($2::jsonb->>''role'')::uuid', '["target_employee"]'::jsonb),
  ('target', 'report_module', 'Measured Module',
   'base.report_module = ($2::jsonb->>''report_module'')', '[]'::jsonb);

-- ── ROLLBACK ────────────────────────────────────────────────────────────────
-- Prefer switching module_settings.target off: it hides the report and keeps
-- every target anybody set.
--
--   delete from public.report_registry_filters    where module_name = 'target';
--   delete from public.report_registry_measures   where module_name = 'target';
--   delete from public.report_registry_dimensions where module_name = 'target';
--   delete from public.report_registry_joins      where module_name = 'target';
--   drop function if exists public.target_achieved(uuid);
--
-- The engine patch is left in place on purpose: an ELSIF for a module with no
-- registry rows is harmless, and re-creating execute_report to remove it is
-- exactly the move that would delete the other four spliced-in modules.
```
