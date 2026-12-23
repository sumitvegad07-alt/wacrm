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

  -- BOTH lines, always. v_base_table alone makes the engine read the right
  -- table and then find no columns for it: every dimension, measure, filter
  -- and join is looked up with `module_name = ANY(v_registry_modules)`, so an
  -- unset v_registry_modules matches nothing, the select list comes back
  -- empty, and the engine falls back to COUNT(*) AS record_count. The report
  -- then shows "No records found" while the filters are silently ignored —
  -- which is what shipped on 22 December 2026 and is fixed by
  -- 20261223120000_target_report_registry_modules.sql.
  v_new := $repl$  -- Target vs Achievement. Base table is `targets`; the achieved figure
  -- comes from target_achieved(), which re-enters this same function with the
  -- target's own module and measure, so there is one definition of the number.
  ELSIF p_module = 'target' THEN
    v_base_table := 'targets';
    v_registry_modules := ARRAY['target'];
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
