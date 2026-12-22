import { describe, expect, it } from "vitest";
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { gateForPath } from "./surface-gates";

/**
 * Every report page must be REFUSED by the route table on a plan that should
 * not have it.
 *
 * Why this file exists: on 2026-12-22 the Target Report shipped with
 * `requiredModule: 'target'` in its config and a sidebar entry gated
 * `configModule: "target"`. Both look like protection. Neither is:
 * `requiredModule` is @deprecated and read by NOTHING, and the sidebar only
 * decides whether a LINK is drawn — it does not refuse the URL. The page was
 * therefore openable by typing its address on any plan.
 *
 * That is the same class of mistake, inverted, as the Targets SETTINGS screen
 * found the same day: there, a screen that existed was linked from nowhere;
 * here, a screen linked from nowhere-but-the-menu was gated nowhere.
 *
 * The lesson from WORKING-AGREEMENT.md §7 is that a declared gate needs a test
 * proving it REFUSES something, not a test proving the field is set. So this
 * walks the real report folder and asserts each one resolves to a real gate.
 */

const REPORTS_DIR = join(process.cwd(), "src", "app", "(dashboard)", "reports");

/** Folders under /reports that hold an actual page. */
function reportRoutes(): string[] {
  return readdirSync(REPORTS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .filter((e) => existsSync(join(REPORTS_DIR, e.name, "page.tsx")))
    .map((e) => e.name);
}

/**
 * Reports that were already ungated before this test was written. They are
 * recorded, not fixed: they are somebody else's call, and silently fixing a
 * plan gate changes who can see what. The point of the list is that it can
 * only ever shrink — a NEW report cannot join it.
 */
const KNOWN_UNGATED = new Set<string>(["tasks"]);

describe("every report route is plan-gated", () => {
  it("finds the report pages at all", () => {
    // If this ever reads zero, every assertion below passes vacuously.
    expect(reportRoutes().length).toBeGreaterThan(10);
  });

  it.each(reportRoutes())("/reports/%s resolves to a gate", (name) => {
    const gate = gateForPath(`/reports/${name}`);

    if (KNOWN_UNGATED.has(name)) {
      expect(gate, `/reports/${name} is now gated — remove it from KNOWN_UNGATED`).toBeUndefined();
      return;
    }

    expect(
      gate,
      `/reports/${name} has no entry in ROUTE_GATES, so typing the URL opens it on every plan. ` +
        `Add { prefix: "/reports/${name}", line: ... } to src/lib/plans/surface-gates.ts.`,
    ).toBeDefined();
  });

  it("gates the Target Report to SFA and the Targets module", () => {
    // Targets are sold with SFA and are OFF until an account switches them on,
    // so the report needs both halves — the line and the module toggle.
    expect(gateForPath("/reports/targets")).toEqual(
      expect.objectContaining({ line: "sfa", configModule: "target" }),
    );
  });
});
