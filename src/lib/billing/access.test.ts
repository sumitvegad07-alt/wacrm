import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DAY_MS,
  SELF_EXTEND_DAYS,
  SELF_EXTEND_LIMIT,
  extensionEndsAt,
  extensionState,
  hasLiveExtension,
  canOzzoExtend,
  canSelfExtend,
  isLockedOut,
  lockoutAt,
  type AccountAccessState,
} from "./access";

const NOW = new Date("2026-12-23T12:00:00Z");

function account(over: Partial<AccountAccessState> = {}): AccountAccessState {
  return {
    subscription_status: "active",
    subscription_expires_at: "2026-12-20T00:00:00Z",
    ...over,
  };
}

describe("the shape of the feature", () => {
  it("buys 7 days, once", () => {
    expect(SELF_EXTEND_DAYS).toBe(7);
    // One. Without this the button is not a grace period, it is a free
    // product: anybody could press it every seven days forever.
    expect(SELF_EXTEND_LIMIT).toBe(1);
  });
});

describe("isLockedOut — without any extension", () => {
  it("locks out once the date has passed", () => {
    expect(isLockedOut(account({ subscription_expires_at: "2026-12-20T00:00:00Z" }), NOW)).toBe(true);
  });

  it("lets a customer in before their date", () => {
    expect(isLockedOut(account({ subscription_expires_at: "2027-03-01T00:00:00Z" }), NOW)).toBe(false);
  });

  it("locks out on status whatever the dates say", () => {
    const future = "2027-06-01T00:00:00Z";
    expect(isLockedOut(account({ subscription_status: "expired", subscription_expires_at: future }), NOW)).toBe(true);
    expect(isLockedOut(account({ subscription_status: "deactivated", subscription_expires_at: future }), NOW)).toBe(true);
  });

  it("never locks out an account with no expiry date", () => {
    expect(isLockedOut(account({ subscription_expires_at: null }), NOW)).toBe(false);
  });

  it("is false for no account at all, so a still-loading shell does not flash a lockout", () => {
    expect(isLockedOut(null, NOW)).toBe(false);
    expect(isLockedOut(undefined, NOW)).toBe(false);
  });

  /**
   * The column arrives when the founder pastes the migration, which is after
   * the deploy. Until then the field is simply absent, and the app must behave
   * exactly as it did before the feature existed.
   */
  it("behaves as before on a database without the extension column", () => {
    const row = { subscription_status: "expired", subscription_expires_at: "2026-12-20T00:00:00Z" };
    expect(isLockedOut(row, NOW)).toBe(true);
  });
});

describe("isLockedOut — with an extension", () => {
  /** The whole point of the feature, in one test. */
  it("lets an EXPIRED account in while its extension is running", () => {
    const extended = account({
      subscription_status: "expired",
      subscription_expires_at: "2026-12-01T00:00:00Z",
      extended_until: "2026-12-30T00:00:00Z",
    });
    expect(isLockedOut(extended, NOW)).toBe(false);
  });

  it("locks the same account out again the moment the extension runs out", () => {
    const spent = account({
      subscription_status: "expired",
      subscription_expires_at: "2026-12-01T00:00:00Z",
      extended_until: "2026-12-22T00:00:00Z",
    });
    expect(isLockedOut(spent, NOW)).toBe(true);
  });

  /**
   * A DEACTIVATED account is not a lapse, it is something OZZO did. A
   * self-service button must not reverse it, and an old extension left on the
   * row must not either.
   */
  it("still locks out a DEACTIVATED account that holds a live extension", () => {
    const deactivated = account({
      subscription_status: "deactivated",
      extended_until: "2026-12-30T00:00:00Z",
    });
    expect(isLockedOut(deactivated, NOW)).toBe(true);
    expect(canSelfExtend(deactivated)).toBe(false);
    expect(canOzzoExtend(deactivated)).toBe(false);
  });

  it("ignores an extension that has already been spent", () => {
    const old = account({
      subscription_status: "expired",
      extended_until: "2026-01-01T00:00:00Z",
    });
    expect(hasLiveExtension(old, NOW)).toBe(false);
    expect(isLockedOut(old, NOW)).toBe(true);
  });

  it("ignores a date it cannot read rather than letting anybody in on it", () => {
    const junk = account({ subscription_status: "expired", extended_until: "next tuesday" });
    expect(hasLiveExtension(junk, NOW)).toBe(false);
    expect(isLockedOut(junk, NOW)).toBe(true);
  });

  it("is locked out at the exact instant the extension ends, and in one ms before", () => {
    const until = new Date(NOW.getTime() + 1).toISOString();
    const a = account({ subscription_status: "expired", extended_until: until });
    expect(isLockedOut(a, NOW)).toBe(false);
    expect(isLockedOut(a, new Date(NOW.getTime() + 2))).toBe(true);
  });
});

describe("lockoutAt", () => {
  it("is the end of the expiry day in India when there is no extension", () => {
    expect(lockoutAt(account())?.toISOString()).toBe("2026-12-20T18:29:59.000Z");
  });

  it("is the extension when that is later", () => {
    const a = account({ extended_until: "2026-12-30T00:00:00Z" });
    expect(lockoutAt(a)?.toISOString()).toBe("2026-12-30T00:00:00.000Z");
  });

  /**
   * An extension can only ever move the lockout LATER. Every expired account
   * keeps its old extension date forever, so a spent one must not be read as a
   * shortening of a subscription that has since been renewed.
   */
  it("is never SHORTENED by a spent extension", () => {
    const renewed = account({
      subscription_expires_at: "2027-06-01T00:00:00Z",
      extended_until: "2026-12-30T00:00:00Z",
    });
    expect(lockoutAt(renewed)?.toISOString()).toBe("2027-06-01T18:29:59.000Z");
  });

  it("is nothing at all when no expiry was ever set", () => {
    expect(lockoutAt(account({ subscription_expires_at: null }))).toBeNull();
  });
});

describe("extensionEndsAt", () => {
  /**
   * Counted from NOW, not from the expiry date. The customer pressing the
   * button is already locked out, possibly weeks after their date — "7 days
   * from your expiry" would hand them an extension that ran out before they
   * asked for it.
   */
  it("counts from now, not from the expiry date", () => {
    const old = account({ subscription_expires_at: "2026-10-01T00:00:00Z" });
    const until = extensionEndsAt(old, NOW);
    expect(until.getTime()).toBe(NOW.getTime() + 7 * DAY_MS);
  });

  it("never shortens an extension that is already running longer", () => {
    const longer = account({ extended_until: "2027-01-30T00:00:00Z" });
    expect(extensionEndsAt(longer, NOW).toISOString()).toBe("2027-01-30T00:00:00.000Z");
  });

  it("takes a different length when OZZO grants one", () => {
    expect(extensionEndsAt(account(), NOW, 30).getTime()).toBe(NOW.getTime() + 30 * DAY_MS);
  });
});

describe("extensionState", () => {
  it("counts the days left for a screen to show", () => {
    const s = extensionState(account({ extended_until: "2026-12-27T00:00:00Z" }), NOW);
    expect(s.active).toBe(true);
    expect(s.daysLeft).toBe(4);
  });

  it("is inactive with no extension at all", () => {
    const s = extensionState(account(), NOW);
    expect(s.active).toBe(false);
    expect(s.daysLeft).toBeNull();
    expect(s.endsAt).toBeNull();
  });
});

describe("canSelfExtend — the customer's own button", () => {
  // "Paid accounts only", founder, 2026-12-24. The trial length is the offer;
  // a button that adds a week to it would make every trial 17 days.
  it("a paid account may press it", () => {
    expect(canSelfExtend(account({ subscription_status: "active" }))).toBe(true);
  });

  it("A TRIAL MAY NOT. This is the founder's rule, not a detail", () => {
    expect(canSelfExtend(account({ subscription_status: "trialing" }))).toBe(false);
  });

  it("an `expired` account may not either — it is a lapsed TRIAL", () => {
    // Load-bearing, and the reason expiry.ts expires trials only. The nightly
    // job moves a lapsed trial to `expired` and leaves a lapsed PAID account
    // on `active`, so by the time a status is `expired` it was never paid.
    // Checked against live data 2026-12-24: `expired` already held a lapsed
    // trial (001318), and no paying customer.
    expect(canSelfExtend(account({ subscription_status: "expired" }))).toBe(false);
  });

  it("a deactivated or deleted account may not", () => {
    expect(canSelfExtend(account({ subscription_status: "deactivated" }))).toBe(false);
    expect(canSelfExtend(account({ deleted_at: "2026-01-01T00:00:00Z" }))).toBe(false);
  });
});

describe("canOzzoExtend — the founder's own grant", () => {
  // Deliberately WIDER. Him answering the phone to a trial who wants two more
  // days is a sales decision; a trial helping themselves is not.
  it("covers everything the customer's button covers", () => {
    for (const status of ["active", "expired", "trialing"]) {
      expect(canOzzoExtend(account({ subscription_status: status }))).toBe(true);
    }
  });

  it("is wider than the customer's own button, which is the point", () => {
    const trial = account({ subscription_status: "trialing" });
    expect(canSelfExtend(trial)).toBe(false);
    expect(canOzzoExtend(trial)).toBe(true);
  });

  it("still stops at a deactivated or deleted account", () => {
    expect(canOzzoExtend(account({ subscription_status: "deactivated" }))).toBe(false);
    expect(canOzzoExtend(account({ deleted_at: "2026-01-01T00:00:00Z" }))).toBe(false);
  });
});

/**
 * The rule exists once. These two screens must not grow their own copy back:
 * when they disagreed, a tenant could get a working header around a locked
 * screen.
 */
describe("the lockout rule is not copy-pasted back into the UI", () => {
  const files = [
    "src/app/(dashboard)/dashboard-shell.tsx",
    "src/components/layout/header.tsx",
  ];

  for (const file of files) {
    it(`${file} asks lib/billing/access for the decision`, () => {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src).toContain("isLockedOut");
      expect(src).toMatch(/from ["']@\/lib\/billing\/access["']/);
      expect(src).not.toMatch(/subscription_status\s*===\s*['"]expired['"]/);
      expect(src).not.toMatch(/subscription_status\s*===\s*['"]deactivated['"]/);
    });
  }
});

/**
 * The customer's button must not be able to write the column directly, and the
 * route that does write it must identify the caller before reaching for the
 * service key. Asserted against the source because the ORDER is the whole
 * protection and nothing else can check it.
 */
describe("the extend route earns the account id before it uses the service key", () => {
  const src = readFileSync(
    join(process.cwd(), "src", "app", "api", "account", "extend", "route.ts"),
    "utf8",
  ).replace(/\r\n/g, "\n");

  it("identifies the caller on their own session first", () => {
    expect(src.indexOf("requireRole(")).toBeGreaterThan(-1);
    expect(src.indexOf("requireRole(")).toBeLessThan(src.indexOf("serviceClient()"));
  });

  it("scopes every read and write to the account that session proved", () => {
    // Never an account id out of the request body.
    expect(src).not.toMatch(/body\.accountId/);
    expect(src).toContain("ctx.accountId");
  });

  it("requires an admin, not just any signed-in user", () => {
    expect(src).toContain('requireRole("admin")');
  });

  it("writes the extension record BEFORE granting the time", () => {
    // The record's unique index is what enforces once-per-period. Granting
    // first would hand out the time and then discover it was not allowed.
    const insert = src.indexOf('from("subscription_extensions")');
    const grant = src.indexOf('.update({ extended_until');
    expect(insert).toBeGreaterThan(-1);
    expect(grant).toBeGreaterThan(-1);
    expect(insert).toBeLessThan(grant);
  });

  it("answers a second press with the once-per-period message, not a crash", () => {
    expect(src).toContain('"23505"');
    expect(src).toContain("already used your temporary extension");
  });
});
