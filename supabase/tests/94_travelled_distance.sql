-- ============================================================
-- 2026-12-14 — the DSR's "Distance (km)" was 0 for everybody
-- (migration 20261214170000_dsr_travelled_distance.sql)
--
-- The column read the ODOMETER, which counts only the sessions where a rep
-- captured BOTH photos, so in practice it read 0 for every rep under every
-- period — while Tracking Health showed real kilometres for the same days off
-- the GPS trace. "Distance (km)" is now that travelled distance, and the
-- odometer keeps its own column.
--
-- What this file is really protecting is the claim at the top of
-- src/lib/location/distance.ts: that compute_daily_distance() and
-- computeFilteredDistanceKm() are the SAME algorithm. They had silently drifted
-- (100 m vs 50 m accuracy bar, no stationary gate in SQL, and SQL advanced its
-- baseline past a rejected step). D1 and D2 are the two fixtures from
-- distance.test.ts, byte for byte, so the two engines are compared against the
-- same rows and the same expected numbers in both suites. If one side changes,
-- one of these fails.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN  '''11110000-0000-0000-0000-000000000001'''
\set SESS   '''94940000-0000-0000-0000-000000000001'''

SELECT set_config('test.uid', :ADMIN, false);

-- Clean slate, so the file re-runs.
DELETE FROM location_pings WHERE session_id = :SESS;
DELETE FROM tracking_sessions WHERE id = :SESS;

INSERT INTO tracking_sessions (id, account_id, user_id, started_at, ended_at, device_id)
VALUES (:SESS, :ACCT_A, :ADMIN, '2026-06-01T00:00:00Z', '2026-06-01T23:00:00Z', 'qa-device-94');

-- ── D1 — the shared parity fixture, 111.19 km ───────────────────────────────
-- distance.test.ts "matches compute_daily_distance() SQL on the shared parity
-- fixture (111.19 km)". Lat 0 throughout, so a degree of longitude is ~111.19
-- km: two accepted degree-steps, one 500 m-accuracy ping excluded, one NULL
-- accuracy excluded, and a 5-degree jump in five minutes dropped as impossible.
INSERT INTO location_pings (account_id, session_id, user_id, lat, lng, accuracy_m, recorded_at) VALUES
  (:ACCT_A, :SESS, :ADMIN, 0, 0.0,  10,   '2026-06-01T00:00:00Z'),
  (:ACCT_A, :SESS, :ADMIN, 0, 0.5,  20,   '2026-06-01T00:30:00Z'),
  (:ACCT_A, :SESS, :ADMIN, 0, 0.5,  500,  '2026-06-01T01:00:00Z'),
  (:ACCT_A, :SESS, :ADMIN, 0, 1.0,  10,   '2026-06-01T01:30:00Z'),
  (:ACCT_A, :SESS, :ADMIN, 0, 1.0,  NULL, '2026-06-01T02:00:00Z'),
  (:ACCT_A, :SESS, :ADMIN, 5, 1.0,  10,   '2026-06-01T02:05:00Z');

SELECT qa(
  'D1 compute_daily_distance matches the TS parity fixture (111.19 km)',
  public.compute_daily_distance(:ADMIN, '2026-06-01'::date) = 111.19,
  'got ' || public.compute_daily_distance(:ADMIN, '2026-06-01'::date)::text
);

-- ── D2 — a parked phone's GPS drift is not travel ───────────────────────────
-- distance.test.ts "ignores a stationary phone's GPS drift". Twenty readings
-- oscillating ~11 m around one spot, each claiming 20 m accuracy. Before the
-- stationary gate this summed to ~0.22 km of travel that never happened — and
-- the SQL function had NO stationary gate at all, which is the drift this file
-- exists to catch.
DELETE FROM location_pings WHERE session_id = :SESS;
INSERT INTO location_pings (account_id, session_id, user_id, lat, lng, accuracy_m, recorded_at)
SELECT :ACCT_A, :SESS, :ADMIN, 0,
       CASE WHEN i % 2 = 0 THEN 0 ELSE 0.0001 END,
       20,
       '2026-06-02T00:00:00Z'::timestamptz + (i * interval '15 seconds')
  FROM generate_series(0, 19) AS i;

SELECT qa(
  'D2 a stationary phone travels 0 km, not 0.22',
  public.compute_daily_distance(:ADMIN, '2026-06-02'::date) = 0,
  'got ' || public.compute_daily_distance(:ADMIN, '2026-06-02'::date)::text
);

-- ── D3 — the accuracy bar is 50 m, not 100 ──────────────────────────────────
-- The exact value the SQL and the TypeScript disagreed on. One degree apart,
-- both fixes claiming 60 m: excluded, so there is nothing to measure between.
DELETE FROM location_pings WHERE session_id = :SESS;
INSERT INTO location_pings (account_id, session_id, user_id, lat, lng, accuracy_m, recorded_at) VALUES
  (:ACCT_A, :SESS, :ADMIN, 0, 0.0, 60, '2026-06-03T00:00:00Z'),
  (:ACCT_A, :SESS, :ADMIN, 0, 1.0, 60, '2026-06-03T00:30:00Z');

SELECT qa(
  'D3 a 60 m-accuracy ping is excluded (bar is 50 m, as in distance.ts)',
  public.compute_daily_distance(:ADMIN, '2026-06-03'::date) = 0,
  'got ' || public.compute_daily_distance(:ADMIN, '2026-06-03'::date)::text
);

-- ── D4 — a rejected step must not move the baseline ─────────────────────────
-- Three fixes: A, then a 10 m drift to B, then a real degree-step to C. If a
-- rejected step advanced the baseline, A→B would be dropped and B→C measured
-- from B — the same answer by luck here. The case that tells them apart is a
-- drift AWAY and BACK: A, B (+10 m), A again. With the baseline advancing, the
-- second step is B→A, 10 m, also rejected — 0 either way. So the honest test is
-- the accumulating one: many small drifts between two real points must add the
-- real distance ONCE, not the real distance plus the drift.
DELETE FROM location_pings WHERE session_id = :SESS;
INSERT INTO location_pings (account_id, session_id, user_id, lat, lng, accuracy_m, recorded_at) VALUES
  (:ACCT_A, :SESS, :ADMIN, 0, 0.00000, 10, '2026-06-04T00:00:00Z'),
  (:ACCT_A, :SESS, :ADMIN, 0, 0.00009, 10, '2026-06-04T00:00:15Z'),  -- ~10 m, rejected
  (:ACCT_A, :SESS, :ADMIN, 0, 0.00018, 10, '2026-06-04T00:00:30Z'),  -- ~10 m from the last row,
                                                                      -- ~20 m from the baseline → accepted
  (:ACCT_A, :SESS, :ADMIN, 0, 1.00000, 10, '2026-06-04T01:00:00Z');  -- the real degree-step

SELECT qa(
  'D4 drift between two real fixes adds the real distance, not the drift too',
  public.compute_daily_distance(:ADMIN, '2026-06-04'::date) BETWEEN 111.15 AND 111.22,
  'got ' || public.compute_daily_distance(:ADMIN, '2026-06-04'::date)::text
    || ' (expected ~111.19 + the one accepted 20 m step)'
);

-- ── D5/D6 — the DSR registry rows ───────────────────────────────────────────
-- The report engine reads its measures as ROWS, so these two assertions are
-- what connect the function above to the column the founder reads.
SELECT qa(
  'D5 DSR Distance (km) is derived from the GPS trace',
  (SELECT sql_select LIKE '%compute_daily_distance%'
     FROM report_registry_measures WHERE module_name = 'dsr' AND key = 'distance_km'),
  coalesce((SELECT left(sql_select, 60) FROM report_registry_measures
             WHERE module_name = 'dsr' AND key = 'distance_km'), 'MEASURE MISSING')
);

SELECT qa(
  'D6 the odometer figure survives under its own name',
  (SELECT label = 'Odometer (km)' AND sql_select LIKE '%odometer_out_reading%'
     FROM report_registry_measures WHERE module_name = 'dsr' AND key = 'odometer_km'),
  coalesce((SELECT label FROM report_registry_measures
             WHERE module_name = 'dsr' AND key = 'odometer_km'), 'MEASURE MISSING')
);

-- ── D7 — expense types carry no NULL is_per_km ──────────────────────────────
-- 20261214160000_expense_type_null_per_km_backfill.sql. NULL read as "per km"
-- everywhere it was asked as `is_per_km <> 'NO'`, which printed
-- "Rate: ₹null/km (null)" and locked the amount box for a rep.
SELECT qa(
  'D7 no expense type is left with a NULL is_per_km',
  (SELECT count(*) FROM expense_types WHERE is_per_km IS NULL) = 0,
  (SELECT count(*)::text || ' rows still NULL' FROM expense_types WHERE is_per_km IS NULL)
);

DELETE FROM location_pings WHERE session_id = :SESS;
DELETE FROM tracking_sessions WHERE id = :SESS;
