import { describe, it, expect } from "vitest";
import {
  achievementPct,
  firstNumeric,
  fetchAchievements,
  targetFilterPayload,
  type TargetRow,
} from "./achievement";

const target = (over: Partial<TargetRow> = {}): TargetRow => ({
  id: "t1",
  report_module: "order",
  measure_key: "order_count",
  filters: {},
  label: "Orders",
  employee_id: "p1",
  period_type: "month",
  period_start: "2026-12-01",
  period_end: "2026-12-31",
  target_value: 50,
  ...over,
});

describe("targetFilterPayload", () => {
  // The rule the database also enforces: the period on the row is the ONLY
  // source of the date window, so a target can never contradict itself.
  it("injects the target's own period as the date range", () => {
    const p = targetFilterPayload(target(), "u1");
    expect(p.date_range).toEqual({ start_date: "2026-12-01", end_date: "2026-12-31" });
  });

  it("scopes to the assigned employee", () => {
    expect(targetFilterPayload(target(), "u1").user).toEqual("u1");
  });

  it("keeps the target's own narrowing", () => {
    const p = targetFilterPayload(target({ filters: { product_category: "Beverages" } }), "u1");
    expect(p.product_category).toBe("Beverages");
  });

  // A stored date_range is refused by the database, but if one ever arrived
  // from a hand-edited row the injected period must still win -- otherwise the
  // figure beside "December" would be some other month's.
  it("overrides a stored date_range rather than being overridden by it", () => {
    const p = targetFilterPayload(
      target({ filters: { date_range: { start_date: "2020-01-01", end_date: "2020-01-31" } } }),
      "u1",
    );
    expect(p.date_range).toEqual({ start_date: "2026-12-01", end_date: "2026-12-31" });
  });
});

describe("achievementPct", () => {
  it("reports the obvious cases", () => {
    expect(achievementPct(25, 50).pct).toBe(50);
    expect(achievementPct(0, 50).pct).toBe(0);
    expect(achievementPct(50, 50).pct).toBe(100);
  });

  // The bar is clipped so it cannot overflow; the LABEL must still tell the
  // truth. Hiding over-achievement would be the worse of the two bugs.
  it("clips the bar at 100 but keeps the honest figure", () => {
    const r = achievementPct(170, 50);
    expect(r.pct).toBe(100);
    expect(r.rawPct).toBe(340);
  });

  it("never divides by zero, however the row got there", () => {
    expect(achievementPct(10, 0)).toEqual({ pct: 0, rawPct: 0 });
    expect(achievementPct(10, Number.NaN)).toEqual({ pct: 0, rawPct: 0 });
  });

  it("rounds to one decimal rather than printing 33.33333333%", () => {
    expect(achievementPct(1, 3).rawPct).toBe(33.3);
  });
});

describe("firstNumeric", () => {
  it("reads the measure the target named", () => {
    expect(firstNumeric({ order_count: 12 }, "order_count")).toBe(12);
  });

  // Postgres returns numeric as a STRING over PostgREST, which is the single
  // most likely way this would silently report every target as 0.
  it("accepts a numeric returned as a string", () => {
    expect(firstNumeric({ order_count: "12.5" }, "order_count")).toBe(12.5);
  });

  it("falls back to the first numeric column when the measure is aliased", () => {
    expect(firstNumeric({ total: 7 }, "order_count")).toBe(7);
  });

  it("reports 0 for an empty result rather than NaN", () => {
    expect(firstNumeric(undefined, "order_count")).toBe(0);
    expect(firstNumeric({}, "order_count")).toBe(0);
  });

  it("is not fooled by a non-numeric string", () => {
    expect(firstNumeric({ order_count: "n/a" }, "order_count")).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// A failed read must NEVER be reported as zero.
//
// This is the rule the whole feature rests on, and the web had no test for it
// -- which is how it shipped once already: the user filter was sent as an
// array, every call failed with 22P02, and every screen printed a confident 0.
// An admin reads 0 as "they sold nothing" and never investigates.
// ---------------------------------------------------------------------------
describe("fetchAchievements reports failure as failure", () => {
  const rowsFor = (t: TargetRow) => [t];

  it("flags a report that throws, and does not pass the 0 off as a result", async () => {
    const supabase = {
      rpc: async () => {
        throw new Error("boom");
      },
    } as unknown as Parameters<typeof fetchAchievements>[0];

    const t = target({ id: "t-fail", target_value: 50000 });
    const out = await fetchAchievements(supabase, "acc", rowsFor(t), () => "auth-1");
    const a = out.get("t-fail")!;

    expect(a.failed).toBe(true);
    expect(a.achieved).toBe(0);
    // 0% alongside failed is fine -- the screens never draw the bar when
    // failed is set. What must not happen is failed coming back false.
    expect(a.pct).toBe(0);
  });

  it("flags a profile with no login rather than summing the whole account", async () => {
    const supabase = { rpc: async () => ({ data: [], error: null }) } as unknown as Parameters<
      typeof fetchAchievements
    >[0];

    const t = target({ id: "t-nouser" });
    const out = await fetchAchievements(supabase, "acc", rowsFor(t), () => null);

    expect(out.get("t-nouser")!.failed).toBe(true);
  });

  it("does not flag a genuine zero", async () => {
    const supabase = {
      rpc: async () => ({ data: [{ order_count: 0 }], error: null }),
    } as unknown as Parameters<typeof fetchAchievements>[0];

    const t = target({ id: "t-zero", measure_key: "order_count" });
    const out = await fetchAchievements(supabase, "acc", rowsFor(t), () => "auth-1");
    const a = out.get("t-zero")!;

    expect(a.failed).toBe(false);
    expect(a.achieved).toBe(0);
  });
});
