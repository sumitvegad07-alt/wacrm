import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gatePasses } from "@/lib/plans/surface-gates";

/**
 * "Lead Visits" and "Unique Lead Visits" are visits (WFA) against leads (CRM) —
 * lib/plans/surface-gates.ts says so, the sidebar honours it, and the DSR report
 * gates the same two columns with `allLines: ['wfa','crm']`. The dashboard's CRM
 * Analytics section never called that gate, so a CRM-only tenant — the plan these
 * tiles are FOR — saw two tiles pinned at 0 that nothing it could buy would ever
 * move, right beside the numbers that do change.
 *
 * The gate itself already behaves; what follows pins that the dashboard asks it.
 */
const SRC = readFileSync(
  join(process.cwd(), "src/components/dashboard/sections/crm-analytics.tsx"),
  "utf8",
);

const ctx = (crm: boolean, wfa: boolean) => ({
  owns: { crm, wfa, sfa: false, fsm: false, dms: false },
  isModuleEnabled: () => true,
});

describe("Lead Visits need both lines", () => {
  it("a CRM-only plan cannot produce a lead visit", () => {
    expect(gatePasses({ allLines: ["wfa", "crm"] }, ctx(true, false))).toBe(false);
  });

  it("CRM plus WFA can", () => {
    expect(gatePasses({ allLines: ["wfa", "crm"] }, ctx(true, true))).toBe(true);
  });
});

describe("the CRM Analytics section", () => {
  it("gates both visit tiles instead of always rendering them", () => {
    const lines = SRC.split("\n");
    for (const title of ["Lead Visits", "Unique Lead Visits"]) {
      const at = lines.findIndex((l) => l.includes(`title="${title}"`));
      expect(at, `no tile titled ${title}`).toBeGreaterThan(-1);
      // The tile must sit inside a visits guard, the way `expenseOn` already guards its two.
      const guard = lines.slice(Math.max(0, at - 2), at).join(" ");
      expect(guard, `${title} is rendered unconditionally`).toMatch(/visitsOn\s*&&/);
    }
  });

  it("counts its skeletons with the same flag, so the grid does not jump", () => {
    const skeleton = SRC.split("\n").find((l) => l.includes("Array.from({ length:"));
    expect(skeleton).toMatch(/visitsOn/);
  });
});
