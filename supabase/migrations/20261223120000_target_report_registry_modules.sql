-- ============================================================
-- The Target report returned nothing, and ignored every filter.
--
-- FOUND BY RUNNING IT, not by review. The screen said "No records found" for
-- This Month while Target Management listed two targets covering exactly that
-- month.
--
-- 20261222120000 taught execute_report the `target` module by splicing in:
--
--     ELSIF p_module = 'target' THEN
--       v_base_table := 'targets';
--
-- Every other module in that switch sets TWO variables, and the second is the
-- one that was missed:
--
--     ELSIF p_module = 'visit' THEN
--       v_base_table      := 'site_visits';
--       v_registry_modules := ARRAY['visit'];
--
-- `v_registry_modules` is how the engine finds a module's columns. Dimensions,
-- measures, filters AND joins are each looked up with
-- `module_name = ANY(v_registry_modules)`. Left unset it is NULL, `= ANY(NULL)`
-- is never true, so every lookup returns nothing and every loop hits its
-- `CONTINUE`. The engine then reaches:
--
--     IF array_length(v_select_clause, 1) IS NULL THEN
--       v_select_clause := array_append(v_select_clause,
--         'COUNT(DISTINCT base.id) AS "record_count"');
--
-- and answers `[{"record_count": 2}]` — the right number of rows, under a
-- column name the report does not ask for and cannot render. Hence an empty
-- report, with no error anywhere.
--
-- The second half is worse than the empty screen and would have outlived it:
-- the FILTER loop is the same loop, so no filter was ever applied. Measured
-- against production before this migration:
--
--     date_range 2026-12-01..2026-12-31  -> record_count 2
--     date_range 2020-01-01..2020-01-31  -> record_count 2   (should be 0)
--     period_type 'year'                 -> record_count 2   (should be 0)
--
-- So the moment the columns resolved, the report would have printed EVERY
-- target the account has ever set under whatever period the user chose. A
-- report that shows nothing is noticed immediately; one that quietly shows the
-- wrong year's targets is believed.
--
-- THE FIVE QUESTIONS
-- 1. What breaks if this is wrong? execute_report is shared by every report in
--    the product, so a bad patch breaks all of them. This never re-creates the
--    function: it edits the live body and refuses to touch anything it does
--    not recognise, exactly as 20261222120000 does.
-- 2. What existing data does it touch? None. No table is read or written.
-- 3. Second FK to a table already referenced? No FK, no table.
-- 4. Can an existing row fail a new rule? No new constraint. Targets already
--    saved are unaffected; only how they are REPORTED changes.
-- 5. Rolled back? Re-run 20261222120000's own patch, or drop the one added
--    line. Nothing else in the body is touched.
--
-- NEVER re-create execute_report from a repo file. The newest full CREATE in
-- the repo is 20260818090000 and it is NOT what is running: task, dsr,
-- product_summary, order_outstanding and target each spliced themselves in
-- after it. Re-declaring would silently delete all five.
-- ============================================================

-- ── 0. Line endings ─────────────────────────────────────────────────────────
-- This migration was REFUSED by its own guard the first time it was run on
-- production, and the reason is worth keeping.
--
-- Every splice migration matches an exact anchor in the live function body.
-- The founder runs them by pasting into the Supabase SQL editor, from files in
-- a Windows checkout — so the spliced-in text arrives with CRLF while the
-- function around it, created long ago, has LF. Measured on production: 272
-- line feeds, 16 carriage returns. All 16 sat on the three blocks pasted in
-- that way (product_summary, order_outstanding, target), none inside a string
-- literal. An anchor written with \n therefore matched nothing, the guard
-- correctly refused rather than patching blindly, and the Target report stayed
-- broken.
--
-- WHY THIS WAS THE FIRST ONE TO TRIP, and what it means for the sixth.
-- Four migrations before this one splice themselves into execute_report
-- (20260818160000 task, 20260818180000 dsr, 20261019120000 summary,
-- 20261222120000 target) and all four applied cleanly. Each of them anchors on
-- text from the ORIGINAL function, which is LF throughout. This is the first
-- to anchor on text that an EARLIER PASTE inserted — and that text is the
-- CRLF. So the rule for the next one: anchoring on the original body is safe,
-- anchoring on anything a previous migration added is not, unless the body has
-- been normalised first.
--
-- Matching both shapes would fix today and leave the trap for the next splice.
-- So the body is normalised to LF first, once, which also repairs the two
-- modules already carrying it. The assertion below is what makes that safe: it
-- refuses unless every carriage return is part of a CRLF pair, so a lone \r
-- inside a string literal — the only way this could change behaviour — stops
-- the migration instead of being silently eaten.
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
