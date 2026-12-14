-- ============================================================
-- The DSR's "Distance (km)" was 0 for everybody, under every period.
--
-- WHAT WENT WRONG
-- The column summed ODOMETER readings
-- (tracking_sessions.odometer_out_reading - odometer_in_reading) and counted
-- only sessions where BOTH photos were captured. That was a deliberate choice
-- in 20260818180000_dsr_report_module.sql — it is the figure travel allowance
-- is paid on — with a note that "on prod today that is 6 of 31 sessions, so
-- this column under-reports". In practice reps do not capture both readings, so
-- it does not under-report: it reads 0. Meanwhile Tracking Health shows real
-- kilometres for the same reps on the same days, because it derives them from
-- the GPS trace. Two numbers, one label, and the one on the daily report is the
-- zero. Reported 2026-12-14; it cost the demo film its "how many kilometres"
-- line.
--
-- WHAT THIS DOES
-- 1. "Distance (km)" becomes the TRAVELLED distance from the GPS trace — the
--    same number, from the same algorithm, as Tracking Health and the Live Feed
--    "travelled" figure. One kilometre figure across the product.
-- 2. The odometer figure keeps its own column, "Odometer (km)", said plainly.
--    Nothing is lost; it is available from Manage Column, and an account that
--    pays allowance on odometer readings reports on exactly what it did before.
-- 3. compute_daily_distance() is brought back into line with
--    src/lib/location/distance.ts, which it is REQUIRED to match and had
--    silently drifted from (see below). This is what makes (1) agree with
--    Tracking Health rather than just being a second, different number.
--
-- THE DRIFT. distance.ts says at the top: "It must stay behaviourally identical
-- to the Postgres function compute_daily_distance ... If you change a threshold
-- here, change it there too." The TypeScript was then tightened twice and the
-- SQL was not:
--   * accuracy bar       SQL 100 m   TS 50 m   (MAX_ACCURACY_M)
--   * stationary gate    SQL none    TS skips a step shorter than
--                                    max(15 m, either fix's accuracy) — the
--                                    single biggest source of fabricated
--                                    kilometres, a parked phone's drift
--   * rejected step      SQL advanced the baseline anyway, so a dropped
--                        segment's distance came back on the next one
-- The parity test (distance.test.ts) kept passing because its fixture uses
-- 10/20/500/null metre accuracies and ~55 km steps, which no gate touches. SQL
-- now mirrors the TypeScript line for line, INCLUDING that a non-positive time
-- delta is counted rather than dropped (the TS comment claims otherwise; the TS
-- code is what Tracking Health shows, so the code is canonical).
--
-- ── The five questions (WORKING-AGREEMENT.md §2) ─────────────────────────────
-- 1. A second FK between these tables?  No table is altered at all.
-- 2. Does a touched column appear in a .select() string?  No column changes.
--    `report_registry_measures` rows change; the engine reads them by
--    module_name + key, and `distance_km` keeps its key, so the saved views and
--    shared URLs that name it keep working.
-- 3. A new trigger/policy/constraint on a written table?  None. One function
--    body is replaced under its EXISTING signature (uuid, date), so there is no
--    second overload — the PGRST203 trap in
--    [[report-engine-is-patched-in-place]] applies to adding a PARAMETER, which
--    this does not do. execute_report itself is NOT touched: measures are rows,
--    not code, so nothing is spliced and no module can be lost.
-- 4. Can an existing row fail the new rule?  There is no new rule.
-- 5. What happens to a tenant who has not configured this?  An account with no
--    GPS pings reads 0 km, exactly as before — and an account that was paying
--    allowance off the odometer reads the same figure under "Odometer (km)".
-- ============================================================

-- ── 1. compute_daily_distance, matching src/lib/location/distance.ts ──────────
-- Same signature, so this REPLACES the function rather than overloading it.
-- Nothing in either app calls it today (the web and mobile screens each compute
-- distance in TypeScript); the DSR measure below is its first caller, which is
-- why bringing it into line comes first.
create or replace function public.compute_daily_distance(
  p_user_id uuid,
  p_date date default current_date
) returns double precision
language plpgsql stable security definer
set search_path = public
as $function$
declare
  -- MAX_ACCURACY_M / MIN_MOVE_M / MAX_PLAUSIBLE_SPEED_MPS in distance.ts.
  c_max_accuracy_m constant double precision := 50;
  c_min_move_m     constant double precision := 15;
  c_max_speed_mps  constant double precision := 55;

  total_km  double precision := 0;
  seg_km    double precision;
  seg_m     double precision;
  dt        double precision;
  -- The previous ACCEPTED point, which is not always the previous row: a
  -- rejected step must not move the baseline, or a stationary phone drifting
  -- 10 m at a time would have every one of those steps counted as travel.
  prev_lat  double precision;
  prev_lng  double precision;
  prev_acc  double precision;
  prev_time timestamptz;
  rec       record;
begin
  for rec in
    select lat, lng, accuracy_m::double precision as accuracy_m, recorded_at
      from location_pings
     where user_id = p_user_id
       and recorded_at::date = p_date
       and lat is not null
       and lng is not null
       -- A NULL or worse-than-50 m reading is too unreliable to trust.
       and accuracy_m is not null
       and accuracy_m <= c_max_accuracy_m
     order by recorded_at asc
  loop
    if prev_time is null then
      prev_lat := rec.lat; prev_lng := rec.lng;
      prev_acc := rec.accuracy_m; prev_time := rec.recorded_at;
      continue;
    end if;

    -- Haversine, km.
    seg_km := 6371 * 2 * asin(sqrt(
      power(sin(radians(rec.lat - prev_lat) / 2), 2) +
      cos(radians(prev_lat)) * cos(radians(rec.lat)) *
      power(sin(radians(rec.lng - prev_lng) / 2), 2)
    ));
    seg_m := seg_km * 1000.0;

    -- Stationary gate: indistinguishable from standing still, given what the
    -- two fixes claim about themselves. Baseline deliberately NOT advanced.
    if seg_m < greatest(c_min_move_m, coalesce(prev_acc, 0), coalesce(rec.accuracy_m, 0)) then
      continue;
    end if;

    -- Impossible-speed gate: a GPS glitch, not a journey. Baseline NOT advanced.
    dt := extract(epoch from (rec.recorded_at - prev_time));
    if dt > 0 and seg_m / dt > c_max_speed_mps then
      continue;
    end if;

    total_km := total_km + seg_km;
    prev_lat := rec.lat; prev_lng := rec.lng;
    prev_acc := rec.accuracy_m; prev_time := rec.recorded_at;
  end loop;

  return round(total_km::numeric, 2)::double precision;
end;
$function$;

alter function public.compute_daily_distance(uuid, date) owner to postgres;
grant execute on function public.compute_daily_distance(uuid, date) to authenticated, service_role;

comment on function public.compute_daily_distance(uuid, date) is
  'Trustworthy travelled distance (km) for one user on one day, from location_pings. MUST stay behaviourally identical to src/lib/location/distance.ts computeFilteredDistanceKm — 50 m accuracy bar, 15 m stationary gate, 55 m/s speed gate, and a rejected step does not move the baseline. Re-run the parity fixtures in distance.test.ts after any change to either side.';

-- ── 2. The DSR measures ──────────────────────────────────────────────────────
-- Rows, not code. `distance_km` keeps its key so every saved view and shared
-- URL that selected it keeps selecting it; only what it MEANS changes, and it
-- changes from "always zero" to "the kilometres Tracking Health already shows".
--
-- The days come from the pings themselves rather than from generate_series over
-- the filter range: with no date_range the range COALESCEs to -infinity..
-- infinity, and a generated series over that does not finish. Taking the
-- distinct ping days is bounded by the data, uses
-- location_pings_user_recorded_idx, and visits only days the rep actually
-- recorded.
INSERT INTO report_registry_measures (module_name, key, label, sql_select, type, required_joins) VALUES
('dsr', 'distance_km', 'Distance (km)',
 'ROUND(SUM((SELECT COALESCE(SUM(public.compute_daily_distance(base.user_id, d.day)), 0) FROM (SELECT DISTINCT p.recorded_at::date AS day FROM location_pings p WHERE p.account_id = base.account_id AND p.user_id = base.user_id AND p.recorded_at::date >= COALESCE(($2::jsonb->''date_range''->>''start_date'')::date, ''-infinity''::date) AND p.recorded_at::date <= COALESCE(($2::jsonb->''date_range''->>''end_date'')::date, ''infinity''::date)) d))::numeric, 2)', 'number', '[]'),
-- The allowance figure, said plainly. Counts only sessions where BOTH odometer
-- photos were captured, which is why it is usually far lower than the GPS
-- distance beside it — that is the point of showing them separately.
('dsr', 'odometer_km', 'Odometer (km)',
 'SUM((SELECT COALESCE(SUM(GREATEST(ts.odometer_out_reading - ts.odometer_in_reading, 0)), 0) FROM tracking_sessions ts WHERE ts.account_id = base.account_id AND ts.user_id = base.user_id AND ts.odometer_in_reading IS NOT NULL AND ts.odometer_out_reading IS NOT NULL AND ts.started_at::date >= COALESCE(($2::jsonb->''date_range''->>''start_date'')::date, ''-infinity''::date) AND ts.started_at::date <= COALESCE(($2::jsonb->''date_range''->>''end_date'')::date, ''infinity''::date)))', 'number', '[]')
ON CONFLICT (module_name, key) DO UPDATE
  SET label = EXCLUDED.label, sql_select = EXCLUDED.sql_select,
      type = EXCLUDED.type, required_joins = EXCLUDED.required_joins;
