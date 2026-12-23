import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { accountsToExpire, hasLapsed, EXPIRED_STATUS, type ExpiryCandidate } from "./expiry";
import { SUBSCRIPTION_STATUSES } from "@/lib/admin/billing";

const NOW = new Date("2026-12-23T12:00:00Z");

function account(over: Partial<ExpiryCandidate> = {}): ExpiryCandidate {
  return {
    id: "acc-1",
    name: "Shree Narmada",
    subscription_status: "trialing",
    subscription_expires_at: "2026-12-01T00:00:00Z",
    deleted_at: null,
    ...over,
  };
}

describe("hasLapsed", () => {
  it("expires a trial whose date has passed — the founder's ask", () => {
    expect(hasLapsed(account(), NOW)).toBe(true);
  });

  it("expires a PAID account past its date too, not only trials", () => {
    expect(hasLapsed(account({ subscription_status: "active" }), NOW)).toBe(true);
  });

  it("leaves an account whose date is still ahead", () => {
    expect(hasLapsed(account({ subscription_expires_at: "2027-03-01T00:00:00Z" }), NOW)).toBe(
      false,
    );
  });

  it("leaves an account with no expiry date — blank means no expiry", () => {
    expect(hasLapsed(account({ subscription_expires_at: null }), NOW)).toBe(false);
  });

  it("never touches a deactivated account, which somebody switched on deliberately", () => {
    expect(hasLapsed(account({ subscription_status: "deactivated" }), NOW)).toBe(false);
  });

  it("never re-expires one that is already expired", () => {
    expect(hasLapsed(account({ subscription_status: "expired" }), NOW)).toBe(false);
  });

  it("ignores a soft-deleted tenant, which is not a customer", () => {
    expect(hasLapsed(account({ deleted_at: "2026-11-01T00:00:00Z" }), NOW)).toBe(false);
  });

  it("does not expire somebody over an unreadable date", () => {
    expect(hasLapsed(account({ subscription_expires_at: "not a date" }), NOW)).toBe(false);
    expect(hasLapsed(account({ subscription_status: null }), NOW)).toBe(false);
  });

  /**
   * The whole safety argument for scheduling this unattended rests on it: the
   * job may only mark accounts the app is ALREADY turning away. One second
   * early would lock a paying customer out of a day they had bought.
   */
  it("flips at exactly the same instant the app locks the tenant out", () => {
    const at = "2026-12-23T12:00:00Z";
    const oneSecondBefore = new Date(Date.parse(at) - 1000);
    const oneSecondAfter = new Date(Date.parse(at) + 1000);

    expect(hasLapsed(account({ subscription_expires_at: at }), oneSecondBefore)).toBe(false);
    expect(hasLapsed(account({ subscription_expires_at: at }), new Date(at))).toBe(false);
    expect(hasLapsed(account({ subscription_expires_at: at }), oneSecondAfter)).toBe(true);
  });
});

describe("accountsToExpire", () => {
  it("picks out only the lapsed ones and leaves the rest alone", () => {
    const rows = [
      account({ id: "lapsed-trial" }),
      account({ id: "lapsed-paid", subscription_status: "active" }),
      account({ id: "still-running", subscription_expires_at: "2027-06-01T00:00:00Z" }),
      account({ id: "forever", subscription_expires_at: null }),
      account({ id: "switched-off", subscription_status: "deactivated" }),
      account({ id: "already-done", subscription_status: "expired" }),
      account({ id: "deleted", deleted_at: "2026-10-01T00:00:00Z" }),
    ];

    expect(accountsToExpire(rows, NOW).map((a) => a.id)).toEqual(["lapsed-trial", "lapsed-paid"]);
  });

  it("is idempotent — a second run the same night finds nothing left", () => {
    const rows = [account()];
    const first = accountsToExpire(rows, NOW);
    expect(first).toHaveLength(1);

    const after = rows.map((a) => ({ ...a, subscription_status: EXPIRED_STATUS }));
    expect(accountsToExpire(after, NOW)).toEqual([]);
  });

  it("does nothing to an empty book", () => {
    expect(accountsToExpire([], NOW)).toEqual([]);
  });
});

describe("the status it writes", () => {
  it("is one the database will accept", () => {
    expect(SUBSCRIPTION_STATUSES as readonly string[]).toContain(EXPIRED_STATUS);
  });

  /**
   * Pinned against the shell itself. If somebody changes how the app decides a
   * tenant is locked out, this job's "never locks anybody out who is not
   * already locked out" guarantee needs re-reading — and a failing test is how
   * that conversation should start.
   */
  it("decides on the very same date the app locks on", () => {
    // Not "a similar comparison" — literally the same function. The guarantee
    // this job rests on ("it cannot lock out anybody who is not already locked
    // out") is only true while that stays so, which is why it is asserted
    // rather than trusted.
    const src = readFileSync(join(process.cwd(), "src", "lib", "billing", "expiry.ts"), "utf8");
    expect(src).toContain("lockoutAt(account)");
    expect(src).toMatch(/from ["']@\/lib\/billing\/access["']/);
    // And no hand-rolled date comparison left behind beside it.
    expect(src).not.toContain("account.subscription_expires_at)");

    const shell = readFileSync(
      join(process.cwd(), "src", "app", "(dashboard)", "dashboard-shell.tsx"),
      "utf8",
    );
    expect(shell).toContain("isLockedOut(account, now)");
  });
});
