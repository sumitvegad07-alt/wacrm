import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { targetReportConfig } from "./targetReportConfig";

/**
 * A flag that nothing reads is worse than no flag.
 *
 * `ReportMeasure.requiredModule` was declared on 2026-08-12, looked exactly
 * like a gate, and was read by nothing for months — so nobody re-checked
 * protection that appeared to exist. `nullMeansUnmeasured` is the same shape
 * of thing, so these tests hold BOTH ends: the config that sets it, and the
 * component that must honour it.
 *
 * What it is for: the Target report's achievement SQL propagates NULL on
 * purpose, because target_achieved() returns NULL when the nested report could
 * not run — "could not be measured", which is not zero. The KPI card did
 * `Number(data[key] || 0)` and so printed a bold ₹0 at the top of the page for
 * precisely the failure the SQL was written to expose. An admin reads 0 as
 * "they sold nothing" and never investigates.
 */

const kpiCardSource = () =>
  readFileSync(
    new URL("../../components/reports/report-kpi-cards.tsx", import.meta.url).pathname.replace(
      /^\/([A-Za-z]:)/,
      "$1",
    ),
    "utf8",
  );

describe("the Target report declares which measures may be unmeasurable", () => {
  it("flags the target and both achievement measures, and nothing else", () => {
    const flagged = targetReportConfig.measures
      .filter((m) => m.nullMeansUnmeasured)
      .map((m) => m.key)
      .sort();

    expect(flagged).toEqual(["achieved_value", "achievement_pct", "target_value"]);
  });

  it("does not flag the measures that are counted straight off the targets", () => {
    // target_count and achieved_count come from the targets table itself.
    // target_value left this list when rupees and visits stopped being added
    // together: null there means "mixed units, no single total". A null here WOULD be an empty sum, and 0 is the honest
    // answer -- flagging them would turn an empty month into an alarm.
    for (const key of ["target_count"]) {
      const m = targetReportConfig.measures.find((x) => x.key === key);
      expect(m, `${key} is missing from the config`).toBeDefined();
      expect(m!.nullMeansUnmeasured ?? false).toBe(false);
    }
  });
});

describe("the KPI cards honour the flag", () => {
  it("reads nullMeansUnmeasured at all", () => {
    expect(kpiCardSource()).toContain("nullMeansUnmeasured");
  });

  it("decides from the raw cell, not from a number already coerced to 0", () => {
    const src = kpiCardSource();
    // `Number(x || 0)` collapses null and 0 into the same value, so the test
    // has to prove the component looked at the cell BEFORE that happened.
    expect(src).toMatch(/cell === null \|\| cell === undefined/);
    expect(src).toContain("Not measured");
  });

  it("still prints a plain figure for every measure that does not ask", () => {
    const src = kpiCardSource();
    // The flag must gate the branch. Without `!!measureDef.nullMeansUnmeasured`
    // in the condition, every report's empty sum would read "Not measured"
    // instead of 0 -- and "no orders this month" really is zero.
    expect(src).toMatch(/!!measureDef\.nullMeansUnmeasured &&/);
  });
});
