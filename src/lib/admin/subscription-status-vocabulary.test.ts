import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_STATUS_LABEL,
  isStatus,
  locksTenantOut,
} from "./billing";

// ============================================================
// Does the app agree with the database about what an account's status may be?
//
// THE BUG THIS EXISTS FOR (founder, 2026-12-23). Three places each held their
// own idea of the vocabulary and two of them were wrong:
//
//   the DB CHECK      active, expired, deactivated, trialing   <- the authority
//   the Status picker active, trialing, expired, deactivated   <- agreed
//   SUBSCRIPTION_STATUSES  trialing, active, past_due, suspended, cancelled
//
// So saving an account as Expired or Deactivated — the only two statuses that
// DO anything, since they lock every user out — failed with "Unknown status",
// and the message then listed three statuses Postgres would itself have
// refused. The screen offering a choice the save path rejects is the shape of
// this bug, and nothing typed or linted could see it: a CHECK constraint lives
// in SQL and the picker's options were string literals in JSX.
//
// So all three are pinned to each other here. The MIGRATION is parsed rather
// than restated, because a copy of the constraint in a test is just a fourth
// place to disagree.
// ============================================================

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase", "migrations");

/**
 * The values in the newest CHECK constraint on `accounts.subscription_status`.
 *
 * Newest wins: a later migration may widen the vocabulary, and this must then
 * follow it rather than the original.
 */
function statusesAllowedByTheDatabase(): string[] | null {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();

  let latest: string[] | null = null;
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8");
    const check = /subscription_status\s+IN\s*\(([^)]*)\)/i.exec(sql);
    if (check) {
      latest = [...check[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    }
  }
  return latest;
}

describe("the subscription-status vocabulary", () => {
  const fromDb = statusesAllowedByTheDatabase();

  it("is actually declared in a migration, so this test cannot pass vacuously", () => {
    expect(fromDb).not.toBeNull();
    expect(fromDb!.length).toBeGreaterThan(0);
  });

  it("matches the database's CHECK constraint exactly, in the same order", () => {
    // Order too: the list drives the error message and any future dropdown,
    // and matching the constraint keeps one reading order in both places.
    expect([...SUBSCRIPTION_STATUSES]).toEqual(fromDb);
  });

  it("holds none of the Stripe words this product never used", () => {
    for (const absent of ["past_due", "suspended", "cancelled", "incomplete"]) {
      expect(SUBSCRIPTION_STATUSES as readonly string[]).not.toContain(absent);
      expect(isStatus(absent)).toBe(false);
    }
  });

  /**
   * The picker cannot offer a status the save path refuses, because it no
   * longer writes its own options — it maps over SUBSCRIPTION_STATUSES. This
   * asserts it STAYS that way. Hand-written `<SelectItem value="expired">`
   * literals are exactly what drifted from the validator and produced the
   * founder's error, so a new one here is the bug coming back.
   */
  it("builds the superadmin Status picker from this list, not from literals", () => {
    const page = readFileSync(
      join(ROOT, "src", "app", "(superadmin)", "admin", "companies", "[id]", "page.tsx"),
      "utf8",
    );

    const block = /<Label>Status<\/Label>([\s\S]*?)<\/Select>/.exec(page);
    expect(block, "the Status picker moved — repoint this test").not.toBeNull();

    const markup = block![1];
    expect(markup).toContain("SUBSCRIPTION_STATUSES.map");

    const hardcoded = [...markup.matchAll(/<SelectItem value="([^"]+)"/g)].map((m) => m[1]);
    expect(
      hardcoded,
      "render the options from SUBSCRIPTION_STATUSES instead of listing them here",
    ).toEqual([]);
  });

  it("names a status the picker can label, so no option renders blank", () => {
    for (const status of SUBSCRIPTION_STATUSES) {
      expect(SUBSCRIPTION_STATUS_LABEL[status]).toBeTruthy();
    }
  });
});

describe("locksTenantOut", () => {
  /**
   * Pinned against the rule the app actually locks on. That rule used to be
   * written out inside dashboard-shell.tsx, which is where this test used to
   * read it; on 2026-12-23 it moved to lib/billing/access.ts, as one function
   * both the shell and the header call. If this helper and that list drift,
   * the superadmin screen warns about the wrong thing — worse than not
   * warning at all.
   */
  it("names exactly the statuses lib/billing/access locks on", () => {
    const access = readFileSync(join(ROOT, "src", "lib", "billing", "access.ts"), "utf8");
    const line = /const BLOCKING_STATUSES: readonly string\[\] = \[([^\]]*)\]/.exec(access);
    expect(line, "the lockout list moved — repoint this test").not.toBeNull();

    for (const status of SUBSCRIPTION_STATUSES) {
      const accessLocks = line![1].includes(`"${status}"`);
      expect(locksTenantOut(status), `access.ts and locksTenantOut disagree on "${status}"`)
        .toBe(accessLocks);
    }
  });

  it("treats an unset status as not locked out", () => {
    expect(locksTenantOut(null)).toBe(false);
    expect(locksTenantOut(undefined)).toBe(false);
    expect(locksTenantOut("")).toBe(false);
  });
});
