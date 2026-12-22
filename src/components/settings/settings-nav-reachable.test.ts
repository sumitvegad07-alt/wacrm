/**
 * Every gated settings screen must be REACHABLE.
 *
 * Target Management shipped complete, deployed, with its module toggle live --
 * and was invisible, because the only way to open it was to already know the
 * ?tab=targets URL. Shift Management had a sidebar entry; Targets did not, and
 * nothing anywhere failed. The founder enabled the module on 2026-12-22, found
 * no screen, and reported it.
 *
 * Reading the sources as text is deliberate. The sidebar builds its entries
 * inside a component, behind auth and module state, so there is no exported
 * list to assert against -- and a test that needed one would not have existed
 * in time to catch this.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const sidebar = readFileSync(join(root, "src/components/layout/sidebar.tsx"), "utf8");
const sections = readFileSync(
  join(root, "src/components/settings/settings-sections.ts"),
  "utf8",
);

/** Sections gated by a module switch: invisible by default, so easiest to lose. */
function gatedSections(): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  for (const line of sections.split("\n")) {
    const id = /^\s{2}([a-z_]+):\s*\{\s*id:\s*'([a-z_]+)'/.exec(line);
    if (!id) continue;
    if (!/configModule:/.test(line)) continue;
    const label = /label:\s*'([^']+)'/.exec(line);
    out.push({ id: id[2], label: label ? label[1] : id[2] });
  }
  return out;
}

/**
 * Known-unreachable, recorded rather than hidden.
 *
 * `route` (Route Settings) is linked from NOWHERE -- not the sidebar, not the
 * overview tiles, not any other screen. Verified on 2026-12-22 by grepping all
 * of src/. Route MANAGEMENT deliberately has no sidebar entry (commit 9e9e213
 * moved it into the employee panel), but that decision was about route
 * creation, not about this settings panel, so an admin currently cannot reach
 * these settings at all except by typing the URL.
 *
 * It is listed here, not fixed, because it is pre-existing and outside the
 * Target Management work that added this test. The founder decides whether it
 * gets a sidebar entry or is retired. Removing a line from this list is how
 * that gets closed; adding one needs the same kind of note.
 */
const KNOWN_UNREACHABLE = new Set(["route"]);

describe("every module-gated settings screen is reachable from the sidebar", () => {
  const gated = gatedSections();

  it("finds the module-gated sections to check", () => {
    // If this ever reads zero the parser has drifted and the real assertion
    // below would pass vacuously -- the exact failure that hid seven dead
    // database scenarios last week.
    expect(gated.length).toBeGreaterThan(0);
    expect(gated.map((g) => g.id)).toContain("targets");
    expect(gated.map((g) => g.id)).toContain("shifts");
  });

  it("has no stale entries in the known-unreachable list", () => {
    // A screen that got a sidebar entry must be taken OFF the list, or the
    // list quietly stops meaning anything.
    for (const id of KNOWN_UNREACHABLE) {
      expect(
        sidebar.includes(`/settings?tab=${id}`),
        `?tab=${id} is listed as unreachable but now HAS a sidebar entry. Remove it from KNOWN_UNREACHABLE.`,
      ).toBe(false);
    }
  });

  for (const { id, label } of gated.filter((g) => !KNOWN_UNREACHABLE.has(g.id))) {
    it(`${label} (?tab=${id}) has a sidebar entry`, () => {
      expect(
        sidebar.includes(`/settings?tab=${id}`),
        `No sidebar entry links to ?tab=${id}. The ${label} screen would ship invisible: ` +
          `reachable only by typing the URL.`,
      ).toBe(true);
    });
  }
});
