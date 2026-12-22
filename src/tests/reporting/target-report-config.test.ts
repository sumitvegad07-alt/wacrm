/**
 * The Target Report config and its migration must agree.
 *
 * Every key the config names has to exist in the registry, or the engine
 * raises "Invalid dimension" / "Invalid measure" and the whole report dies.
 * There is no type system across that boundary — the config is TypeScript and
 * the registry is SQL — so this reads the migration and checks them against
 * each other.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { targetReportConfig } from "@/lib/reports/targetReportConfig";

const sql = readFileSync(
  join(process.cwd(), "supabase/migrations/20261222120000_target_report_module.sql"),
  "utf8",
);

/** Keys the migration registers for the `target` module. */
function registered(table: string): Set<string> {
  const start = sql.indexOf(`insert into public.report_registry_${table}`);
  if (start < 0) return new Set();
  const end = sql.indexOf(";", start);
  const block = sql.slice(start, end);
  const out = new Set<string>();
  for (const m of block.matchAll(/\('target',\s*'([a-z_]+)'/g)) out.add(m[1]);
  return out;
}

describe("target report config matches the registry migration", () => {
  const dims = registered("dimensions");
  const measures = registered("measures");
  const filters = registered("filters");

  it("parsed the migration at all", () => {
    // If the parser drifts, every assertion below passes while checking
    // nothing — the failure mode that hid seven dead scenarios in December.
    expect(dims.size).toBeGreaterThan(0);
    expect(measures.size).toBeGreaterThan(0);
    expect(filters.size).toBeGreaterThan(0);
  });

  it("registers every dimension the config offers", () => {
    for (const d of targetReportConfig.dimensions) {
      expect(dims.has(d.key), `dimension ${d.key} is not registered`).toBe(true);
    }
  });

  it("registers every measure the config offers", () => {
    for (const m of targetReportConfig.measures) {
      expect(measures.has(m.key), `measure ${m.key} is not registered`).toBe(true);
    }
  });

  it("registers every filter the config offers", () => {
    for (const f of targetReportConfig.filters) {
      expect(filters.has(f.key), `filter ${f.key} is not registered`).toBe(true);
    }
  });

  it("only names registered measures in its tabs and KPIs", () => {
    const known = new Set(targetReportConfig.measures.map((m) => m.key));
    for (const k of targetReportConfig.kpis) {
      expect(known.has(k), `KPI ${k} is not a measure of this report`).toBe(true);
    }
    for (const tab of targetReportConfig.tabConfigs ?? []) {
      for (const m of [...tab.defaultMeasures, ...(tab.hiddenMeasures ?? [])]) {
        // hiddenMeasures carries dimension keys on some reports by convention,
        // so only assert the ones that look like measures of this module.
        if (known.has(m)) continue;
        expect(
          targetReportConfig.dimensions.some((d) => d.key === m),
          `tab ${tab.key} names ${m}, which is neither a measure nor a dimension`,
        ).toBe(true);
      }
      expect(
        targetReportConfig.dimensions.some((d) => d.key === tab.dimension),
        `tab ${tab.key} groups by ${tab.dimension}, which is not a dimension`,
      ).toBe(true);
    }
  });

  it("charts achievement, not raw target values", () => {
    // A pie of target values just shows who was given the biggest number.
    expect(targetReportConfig.defaultChartMeasure).toBe("achievement_pct");
  });

  it("keeps the percent measure non-additive", () => {
    // 62% + 140% is not 202%. `percent` gets this automatically; this test
    // fails if the type is ever changed to number.
    const pct = targetReportConfig.measures.find((m) => m.key === "achievement_pct");
    expect(pct?.type).toBe("percent");
  });

  it("never reimplements achievement in SQL", () => {
    // The whole point: achieved_value calls target_achieved(), which re-enters
    // execute_report. A hand-written SUM over orders here would be a second
    // definition of a sale, and the two would drift.
    expect(sql).toContain("public.target_achieved(base.id)");
    expect(sql).toContain("public.execute_report(");
  });

  it("never lets an unmeasurable target read as a real number", () => {
    // target_achieved() returns NULL when the engine could not run the
    // target's own report. SUM() IGNORES NULL, so a bare SUM would drop that
    // target and print a total that looks like a genuine, merely-low figure.
    // Every measure that touches target_achieved must therefore propagate the
    // NULL so the cell reads empty instead of lying.
    //
    // This is the SQL twin of the bug this feature already shipped once: a
    // swallowed error rendered as 0% while the rep had booked 31,100.
    const measureRows = sql
      .split("\n")
      .filter((l) => l.includes("public.target_achieved(base.id)"));

    expect(measureRows.length).toBeGreaterThan(0);

    for (const row of measureRows) {
      expect(
        row.includes("bool_or(public.target_achieved(base.id) IS NULL)"),
        `measure SQL sums achievement without a NULL guard:\n${row.trim()}`,
      ).toBe(true);
    }
  });

  it("patches the engine instead of re-creating it", () => {
    // Re-creating execute_report from a repo file silently deletes task, dsr,
    // product_summary and order_outstanding.
    expect(sql).toContain("pg_get_functiondef");
    expect(sql).toContain("refusing to patch blindly");
    expect(sql).not.toMatch(/create\s+or\s+replace\s+function\s+public\.execute_report/i);
  });
});
