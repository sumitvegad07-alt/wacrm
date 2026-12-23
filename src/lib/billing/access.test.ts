import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_PAID_GRACE_DAYS,
  MAX_GRACE_DAYS,
  graceDaysFor,
  graceState,
  isLockedOut,
  lockoutAt,
  type AccountAccessState,
} from "./access";

const NOW = new Date("2026-12-23T12:00:00Z");
const DAY = 86_400_000;

function account(over: Partial<AccountAccessState> = {}): AccountAccessState {
  return {
    subscription_status: "active",
    subscription_expires_at: "2026-12-20T00:00:00Z",
    ...over,
  };
}

describe("graceDaysFor — paid accounts only", () => {
  it("gives a paying customer the standard 7 days", () => {
    expect(graceDaysFor(account())).toBe(DEFAULT_PAID_GRACE_DAYS);
    expect(DEFAULT_PAID_GRACE_DAYS).toBe(7);
  });

  /** The founder's instruction, in one test: trials get nothing. */
  it("gives a trial nothing", () => {
    expect(graceDaysFor(account({ subscription_status: "trialing" }))).toBe(0);
  });

  it("gives a trial nothing even if somebody set grace_days on it", () => {
    expect(
      graceDaysFor(account({ subscription_status: "trialing", grace_days: 30 })),
    ).toBe(0);
  });

  it("gives an already-expired or deactivated account nothing", () => {
    expect(graceDaysFor(account({ subscription_status: "expired" }))).toBe(0);
    expect(graceDaysFor(account({ subscription_status: "deactivated" }))).toBe(0);
  });

  it("honours a per-account override, including zero", () => {
    expect(graceDaysFor(account({ grace_days: 14 }))).toBe(14);
    expect(graceDaysFor(account({ grace_days: 0 }))).toBe(0);
  });

  it("caps an override at the ceiling the CHECK constraint enforces", () => {
    expect(graceDaysFor(account({ grace_days: 700 }))).toBe(MAX_GRACE_DAYS);
  });

  /**
   * NULL is "use the standard", which is what keeps the policy in code. If NULL
   * meant zero, every existing account would have been locked out on its date
   * and the column would have to be backfilled for the policy to apply at all.
   */
  it("treats a blank column as the standard, not as zero", () => {
    expect(graceDaysFor(account({ grace_days: null }))).toBe(7);
    expect(graceDaysFor(account({ grace_days: undefined }))).toBe(7);
  });

  /**
   * The column arrives when the founder pastes the migration, which is after
   * the deploy. Until then the field is simply absent from the row.
   */
  it("gives the standard on a database where the column does not exist yet", () => {
    const row = { subscription_status: "active", subscription_expires_at: "2026-12-20T00:00:00Z" };
    expect(graceDaysFor(row)).toBe(7);
  });

  it("falls back to the standard rather than to zero on an unreadable value", () => {
    expect(graceDaysFor(account({ grace_days: NaN }))).toBe(7);
    expect(graceDaysFor(account({ grace_days: -3 }))).toBe(7);
    expect(graceDaysFor(account({ grace_days: 2.5 }))).toBe(7);
  });
});

describe("lockoutAt", () => {
  it("is the expiry plus the grace for a paid account", () => {
    const at = lockoutAt(account({ subscription_expires_at: "2026-12-20T00:00:00Z" }));
    expect(at?.toISOString()).toBe("2026-12-27T00:00:00.000Z");
  });

  it("is the expiry itself for a trial", () => {
    const at = lockoutAt(
      account({ subscription_status: "trialing", subscription_expires_at: "2026-12-20T00:00:00Z" }),
    );
    expect(at?.toISOString()).toBe("2026-12-20T00:00:00.000Z");
  });

  it("is nothing at all when no expiry was ever set", () => {
    expect(lockoutAt(account({ subscription_expires_at: null }))).toBeNull();
  });

  it("is nothing at all when the date cannot be read", () => {
    expect(lockoutAt(account({ subscription_expires_at: "soon" }))).toBeNull();
  });
});

describe("isLockedOut", () => {
  it("lets a paying customer work through the grace window", () => {
    // 3 days past the date, 7 days of grace.
    expect(isLockedOut(account({ subscription_expires_at: "2026-12-20T00:00:00Z" }), NOW)).toBe(false);
  });

  it("locks the same customer out once the grace runs out", () => {
    expect(isLockedOut(account({ subscription_expires_at: "2026-12-10T00:00:00Z" }), NOW)).toBe(true);
  });

  /** The behaviour change the founder asked for, stated as one test. */
  it("locks a lapsed TRIAL out immediately, with no grace", () => {
    const trial = account({
      subscription_status: "trialing",
      subscription_expires_at: "2026-12-22T00:00:00Z",
    });
    expect(isLockedOut(trial, NOW)).toBe(true);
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

  it("is still inside the grace at the exact instant it ends", () => {
    const expires = new Date(NOW.getTime() - 7 * DAY).toISOString();
    // expiry + 7 days === NOW exactly.
    expect(isLockedOut(account({ subscription_expires_at: expires }), NOW)).toBe(false);
    // One millisecond later, it is over.
    expect(isLockedOut(account({ subscription_expires_at: expires }), new Date(NOW.getTime() + 1))).toBe(true);
  });

  /**
   * An override of 0 must behave exactly as the app did before grace existed,
   * so the founder can switch grace off for one account and get the old rule.
   */
  it("reproduces the old same-day lockout when grace is set to zero", () => {
    const noGrace = account({ grace_days: 0, subscription_expires_at: "2026-12-22T00:00:00Z" });
    expect(isLockedOut(noGrace, NOW)).toBe(true);
  });
});

describe("graceState", () => {
  it("describes a customer currently inside their grace", () => {
    const s = graceState(account({ subscription_expires_at: "2026-12-20T00:00:00Z" }), NOW);
    expect(s.inGrace).toBe(true);
    expect(s.days).toBe(7);
    expect(s.daysLeft).toBe(4);
    expect(s.endsAt?.toISOString()).toBe("2026-12-27T00:00:00.000Z");
  });

  it("is not 'in grace' before the date has even passed", () => {
    const s = graceState(account({ subscription_expires_at: "2027-03-01T00:00:00Z" }), NOW);
    expect(s.inGrace).toBe(false);
    expect(s.daysLeft).toBeNull();
    // The entitlement is still reported, so the screen can say what WOULD happen.
    expect(s.days).toBe(7);
  });

  it("is not 'in grace' once the grace is over", () => {
    expect(graceState(account({ subscription_expires_at: "2026-11-01T00:00:00Z" }), NOW).inGrace).toBe(false);
  });

  it("reports no grace at all for a lapsed trial", () => {
    const s = graceState(
      account({ subscription_status: "trialing", subscription_expires_at: "2026-12-20T00:00:00Z" }),
      NOW,
    );
    expect(s.days).toBe(0);
    expect(s.inGrace).toBe(false);
    expect(s.endsAt).toBeNull();
  });
});

/**
 * The rule exists once. These two screens must not grow their own copy back:
 * when they disagreed, a tenant could get a working sidebar around a locked
 * screen. Both files are asserted to call isLockedOut and to contain no
 * hand-rolled status comparison.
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
