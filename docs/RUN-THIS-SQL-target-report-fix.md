# Run this SQL — make the Target Report show its columns

One block. Open Supabase → **SQL Editor** → paste everything between the lines
at the bottom → **Run**. It is safe to run twice, and safe to run even if you
are not sure whether you have run it before.

Takes about a second. Nothing is deleted and no target is touched.

## What is wrong right now

Open **Reports → Target Reports** and it says **"No records found"**, even when
Target Management on the next screen is showing targets for that very month.

I checked this against your live database, not just the code. There are two
targets in December; the report finds both and then throws away every column
it was asked for, so there is nothing left to put on screen.

## Why

When the Target Report was added, the database was told **which table** to read
(`targets`) but not **which set of columns belongs to that table**. Every other
report in OZZO is told both. With the second half missing, the report looks up
its Employee column, its Target column, its Achieved column — and finds none of
them, because it does not know where to look.

There is a second half to this that matters more, and it is the reason this is
worth running before you sell the feature:

**The filters were being ignored too.** They are found the same way the columns
are. I tested it on your live database: asking for 1–31 December returned 2
targets, and asking for January **2020** also returned the same 2 targets.

So the blank screen was the lucky half. The moment the columns started working,
the report would have shown **every target the account has ever set**, under
whatever period you had picked — and it would have looked completely normal. A
report that shows nothing gets reported to me. A report that quietly shows the
wrong year gets believed.

## After you run it

**Reports → Target Reports** behaves like every other OZZO report: Employee,
Role, Target, Period and Measured columns, Target / Achieved / Achievement %
figures, the period and employee filters, Manage Columns, charts, saved views,
printing and export.

A reminder of the rule it follows: **"Not measured" is not zero.** If the report
cannot work out somebody's achievement, it says so rather than printing a `0`,
because a `0` reads as "sold nothing" — which is a very different thing to say
by mistake.

## A note on speed

The Target Report works out each person's achievement by quietly running the
real Sales or Visit report behind the scenes — that is why a target can never
disagree with the report it is measured against. It does that twice per row, so
a report covering twenty or thirty people takes a few seconds longer than an
ordinary one. That is expected, not a fault.

---

```sql
do $do$
declare
  v_def  text;
  v_have text := E'  ELSIF p_module = ''target'' THEN\n    v_base_table := ''targets'';';
  v_want text := E'  ELSIF p_module = ''target'' THEN\n    v_base_table := ''targets'';\n    v_registry_modules := ARRAY[''target''];';
  v_anchor text := E'  ELSE\n    RAISE EXCEPTION ''Unsupported module: %'', p_module;\n  END IF;';
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'execute_report'
   order by p.pronargs desc
   limit 1;

  if v_def is null then
    raise exception 'execute_report not found';
  end if;

  if position('v_registry_modules := ARRAY[''target'']' in v_def) > 0 then
    raise notice 'Already done — nothing to change.';
    return;
  end if;

  if position(v_have in v_def) > 0 then
    execute replace(v_def, v_have, v_want);
    raise notice 'Fixed: the Target Report can now find its columns.';
    return;
  end if;

  if position('p_module = ''target''' in v_def) > 0 then
    raise exception
      'execute_report mentions the target module but not in the shape this can repair; tell Claude before going further';
  end if;

  if position(v_anchor in v_def) = 0 then
    raise exception 'execute_report has changed shape; refusing to patch blindly';
  end if;

  execute replace(
    v_def,
    v_anchor,
    E'  -- Target vs Achievement. Base table is `targets`; the achieved figure\n'
    || E'  -- comes from target_achieved(), which re-enters this same function with\n'
    || E'  -- the target''s own module and measure, so there is one definition of the\n'
    || E'  -- number.\n'
    || v_want || E'\n' || v_anchor
  );
  raise notice 'Fixed: the target module was added in full.';
end
$do$;

do $do$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'execute_report'
   order by p.pronargs desc
   limit 1;

  if position('v_registry_modules := ARRAY[''target'']' in v_def) = 0 then
    raise exception 'It did not take effect. Tell Claude — do not re-run.';
  end if;

  if position('p_module = ''task''' in v_def) = 0
     or position('p_module = ''dsr''' in v_def) = 0 then
    raise exception 'Another report was lost. Tell Claude immediately.';
  end if;

  raise notice 'Checked: Target, Task and DSR reports are all still in place.';
end
$do$;
```
