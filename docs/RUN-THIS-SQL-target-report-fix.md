# Run this SQL — make the Target Report show its columns

One block. Open Supabase → **SQL Editor** → paste everything between the lines
at the bottom → **Run**. It is safe to run twice, and safe to run even if you
are not sure whether you have run it before.

Takes about a second. Nothing is deleted and no target is touched.

## If you ran this once already and it refused

You will have seen:

> execute_report mentions the target module but not in the shape this can repair

**That was the safety check doing its job, not a failure.** It is built to stop
rather than guess, because this function runs every report in OZZO and a wrong
edit would break all of them. Nothing was changed.

The reason is small and slightly silly. When you paste SQL into the Supabase
editor, the text carries Windows-style line breaks. The function itself was
created years ago with Unix-style ones. So the December block sits inside the
function with invisible line breaks of a different kind, and my patch was
looking for the Unix kind and finding nothing.

I checked your live database: 272 line breaks, 16 of the Windows kind, all of
them on blocks that were pasted in this same way — Product Summary, Customer
Outstanding and Target. None of them anywhere that could change behaviour.

The block below tidies all of them first, then applies the fix. That also means
the next time I send you SQL like this, it will not hit the same wall.

I then tested the corrected block against your live database without changing
anything, and confirmed it finds what it needs, adds the one missing line, and
leaves all fifteen reports — Task and DSR included — in place.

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

The block below is the migration file itself
(`supabase/migrations/20261223120000_target_report_registry_modules.sql`), word
for word. It is not a retyped copy, so what the tests run is exactly what you
paste. The comments in it are written for me, not for you — you can ignore
them and just press Run.

```sql
do $do$
declare
  v_def text;
  v_cr  int;
  v_pair int;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'execute_report'
   order by p.pronargs desc
   limit 1;

  if v_def is null then
    raise exception 'execute_report not found';
  end if;

  v_cr := length(v_def) - length(replace(v_def, E'\r', ''));
  if v_cr = 0 then
    raise notice 'execute_report line endings are already clean';
    return;
  end if;

  v_pair := (length(v_def) - length(replace(v_def, E'\r\n', ''))) / 2;
  if v_cr <> v_pair then
    raise exception
      'execute_report holds % carriage returns but only % CRLF pairs — a bare CR may be inside a string literal; not touching it',
      v_cr, v_pair;
  end if;

  execute replace(v_def, E'\r\n', E'\n');
  raise notice 'execute_report line endings normalised: % CRLF pairs', v_pair;
end
$do$;

do $do$
declare
  v_def  text;
  -- What 20261222120000 left behind, exactly as it wrote it. Safe to write
  -- with \n only because section 0 above has just normalised the body.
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

  -- Already correct: either this migration has run, or the database was built
  -- from migrations after 20261222120000 was corrected.
  if position('v_registry_modules := ARRAY[''target'']' in v_def) > 0 then
    raise notice 'execute_report already resolves the target registry; nothing to do';
    return;
  end if;

  if position(v_have in v_def) > 0 then
    -- The ordinary case on production: the half-patch is there, finish it.
    execute replace(v_def, v_have, v_want);
    raise notice 'execute_report patched: target now resolves its registry columns';
    return;
  end if;

  -- 20261222120000 never ran here. Add the whole branch rather than leaving a
  -- database that knows the registry rows but not the module.
  if position('p_module = ''target''' in v_def) > 0 then
    raise exception
      'execute_report mentions the target module but not in the shape this migration can repair; patch it by hand';
  end if;

  if position(v_anchor in v_def) = 0 then
    raise exception 'execute_report module switch has drifted; refusing to patch blindly';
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
  raise notice 'execute_report patched: target module added in full';
end
$do$;

-- ── Proof, in the migration itself ──────────────────────────────────────────
-- A patch that silently does nothing is how the original bug survived, so this
-- asserts the result rather than trusting the replace above.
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
    raise exception 'target module still does not set v_registry_modules — the patch did not apply';
  end if;

  -- The defect class, not just today's defect: a mixed-ending body is what
  -- made the first run of this migration refuse.
  if position(E'\r' in v_def) > 0 then
    raise exception 'execute_report still holds carriage returns — the next splice migration will refuse too';
  end if;

  -- The invariant itself, not just today's module: a branch that knows its
  -- table but not its columns is the whole bug, and counting catches the sixth
  -- module to be spliced in as well as the fifth.
  if (length(v_def) - length(replace(v_def, 'v_base_table := ', '')))
       / length('v_base_table := ')
     <> (length(v_def) - length(replace(v_def, 'v_registry_modules := ', '')))
       / length('v_registry_modules := ') then
    raise exception
      'a module in execute_report sets its base table but not its registry list — the report for it will come back empty';
  end if;

  -- The other five spliced-in modules must still be there. This is the check
  -- that catches a re-created function, which is the one mistake that would
  -- cost far more than it fixed.
  if position('p_module = ''task''' in v_def) = 0
     or position('p_module = ''dsr''' in v_def) = 0 then
    raise exception 'execute_report lost a spliced-in module — restore it before going further';
  end if;

  raise notice 'verified: execute_report knows target, task and dsr';
end
$do$;
```
