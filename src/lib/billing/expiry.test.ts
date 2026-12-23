import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { accountsToExpire, hasLapsed, EXPIRED_STATUS, type ExpiryCandidate } from "./expiry";
import { canSelfExtend, isLockedOut } from "./access";
import { SUBSCRIPTION_STATUSES } from "@/lib/admin/billing";

const NOW = new Date("2026-12-23T12:00:00Z");
const PAST = "2026-01-01T00:00:00Z";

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

  it("does NOT move a PAID account past its date — it keeps the button", () => {
    // `hasLapsed` answers "should the job rewrite this row's status", not "is
    // this account locked out". A lapsed paid account IS locked out, by the
    // date; it just keeps `active`, which is the only remaining way to tell it
    // from a trial. See EXPIRABLE in expiry.ts and the invariant block below.
    expect(hasLapsed(account({ subscription_status: "active" }), NOW)).toBe(false);
    expect(
      isLockedOut({ subscription_status: "active", subscription_expires_at: PAST }, NOW),
    ).toBe(true);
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

    // `lapsed-paid` is deliberately absent: a lapsed PAID account keeps
    // `active` so it keeps the EXTEND TEMPORARY button. Trials only.
    expect(accountsToExpire(rows, NOW).map((a) => a.id)).toEqual(["lapsed-trial"]);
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

// ============================================================
// THE INVARIANT THAT TIES THE TWO FILES TOGETHER.
//
// `canSelfExtend` decides "is this a paid account?" from `subscription_status`
// alone. That only works while this job leaves a lapsed PAID account on
// `active` and moves only a lapsed TRIAL to `expired`. Break either half and a
// paying customer loses the EXTEND TEMPORARY button on the first night after
// their subscription lapses — exactly when they need it.
//
// Asserted here against the job, and in access.test.ts against the rule.
// ============================================================
describe("the paid-vs-trial invariant", () => {
  const past = PAST;
  const now = new Date("2026-06-01T00:00:00Z");

  it("DOES expire a lapsed trial", () => {
    const rows = accountsToExpire(
      [{ id: "t", subscription_status: "trialing", subscription_expires_at: past }],
      now,
    );
    expect(rows.map((r) => r.id)).toEqual(["t"]);
  });

  it("DOES NOT expire a lapsed paid account — it keeps the button", () => {
    const rows = accountsToExpire(
      [{ id: "p", subscription_status: "active", subscription_expires_at: past }],
      now,
    );
    expect(rows).toEqual([]);
  });

  it("a lapsed paid account is still LOCKED OUT, by the date", () => {
    // The status staying `active` must not be mistaken for still having
    // access. The lockout has always been by date and still is.
    expect(
      isLockedOut({ subscription_status: "active", subscription_expires_at: past }, now),
    ).toBe(true);
  });

  it("the two rules agree: whatever this job expires, cannot self-extend", () => {
    const statuses = ["active", "trialing", "expired", "deactivated"];
    for (const subscription_status of statuses) {
      const row = { id: subscription_status, subscription_status, subscription_expires_at: past };
      const expired = accountsToExpire([row], now).length === 1;
      if (expired) {
        // If the job moves it, it was a trial, so it must not get the button.
        expect(canSelfExtend({ ...row, subscription_status: "expired" })).toBe(false);
      }
    }
  });

  it("the job's own list is trials only", () => {
    // A direct read of the source, so widening EXPIRABLE back to include
    // `active` fails here with the reason attached rather than somewhere far
    // away in a UI test.
    const src = readFileSync(
      new URL("./expiry.ts", import.meta.url),
      "utf8",
    ).replace(/\r\n/g, "\n");
    const list = src.match(/const EXPIRABLE: readonly string\[\] = \[([^\]]*)\]/);
    expect(list, "EXPIRABLE should still be declared in expiry.ts").toBeTruthy();
    expect(list![1]).toContain("trialing");
    expect(
      list![1],
      "EXPIRABLE must NOT include `active`: a lapsed paid account has to keep " +
        "`active` or it loses the EXTEND TEMPORARY button. See the comment in expiry.ts.",
    ).not.toContain("active");
  });
});
