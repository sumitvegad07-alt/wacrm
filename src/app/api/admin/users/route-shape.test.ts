import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * This route runs with the service-role key and reaches across EVERY tenant.
 * Two faults it must never have, neither visible in review:
 *
 *  1. Building the service client before checking the caller is the founder.
 *  2. Letting the founder switch their own access off. Both the superadmin
 *     flag and the status can do it, and nothing in the panel could undo it.
 */
const src = readFileSync(
  join(process.cwd(), "src", "app", "api", "admin", "users", "route.ts"),
  "utf8",
);

function handlerBody(name: string): string {
  const start = src.indexOf(`export async function ${name}`);
  if (start === -1) return "";
  const rest = src.slice(start);
  const end = rest.indexOf("\n}\n");
  return end === -1 ? rest : rest.slice(0, end);
}

describe("the admin users route", () => {
  it("checks the caller before it ever builds a service client", () => {
    for (const name of ["GET", "PATCH"]) {
      const fn = handlerBody(name);
      if (fn === "") continue;
      const guard = fn.search(/require(Founder|Superadmin)\(/);
      const service = fn.indexOf("serviceClient(");
      expect(guard, `${name} has no caller check`).toBeGreaterThan(-1);
      if (service > -1) {
        expect(guard, `${name} builds the service client first`).toBeLessThan(service);
      }
    }
  });

  it("refuses a status the database would refuse anyway", () => {
    // profiles_status_check (20260823120000) allows exactly these four.
    // Listed in the route so a wrong value comes back as a sentence rather
    // than a Postgres constraint error.
    for (const s of ["active", "inactive", "suspended", "terminated"]) {
      expect(src).toContain(`"${s}"`);
    }
    expect(handlerBody("PATCH")).toContain("Unknown status");
  });

  it("will not let the founder switch their own access off", () => {
    const fn = handlerBody("PATCH");
    // Both doors: the superadmin flag and the status.
    expect(fn).toContain("You cannot remove your own superadmin access");
    expect(fn).toContain("You cannot switch your own account off");
  });

  it("writes only the field that was sent", () => {
    // A status change must not rewrite is_superadmin to `undefined`, which
    // would quietly strip the flag from whoever was being edited.
    const fn = handlerBody("PATCH");
    expect(fn).toMatch(/if \(changingFlag\) patch\.is_superadmin/);
    expect(fn).toMatch(/if \(changingStatus\) patch\.status/);
    expect(fn).not.toMatch(/\.update\(\{\s*is_superadmin,\s*status\s*\}\)/);
  });
});
