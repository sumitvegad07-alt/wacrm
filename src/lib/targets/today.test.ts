import { describe, expect, it, test } from "vitest";
import { dateFromKey, localDateKey, periodLabel } from "./today";

// ---------------------------------------------------------------------------
// The whole point of this helper is the 5½ hours a day when UTC and IST
// disagree about what day it is. A test that only checks "it returns a date"
// would have passed against the broken code it replaces, so these assert the
// disagreement itself.
// ---------------------------------------------------------------------------
describe("localDateKey", () => {
  test("reads the LOCAL day, not the UTC one", () => {
    // 00:30 on 1 January in IST is still 18:30 on 31 December in UTC. This is
    // the case that filed a January target against December.
    const istEarlyNewYear = new Date("2027-01-01T00:30:00+05:30");
    expect(istEarlyNewYear.toISOString().slice(0, 10)).toBe("2026-12-31");

    // The helper is only honest about this when the test itself runs in IST,
    // which CI does not guarantee — so assert the RULE rather than the string:
    // whatever zone this runs in, the key must match the local calendar date.
    const key = localDateKey(istEarlyNewYear);
    const p = (n: number) => String(n).padStart(2, "0");
    expect(key).toBe(
      `${istEarlyNewYear.getFullYear()}-${p(istEarlyNewYear.getMonth() + 1)}-${p(
        istEarlyNewYear.getDate(),
      )}`,
    );
  });

  test("pads single-digit months and days", () => {
    expect(localDateKey(new Date(2027, 0, 5))).toBe("2027-01-05");
    expect(localDateKey(new Date(2027, 10, 30))).toBe("2027-11-30");
  });

  test("never drifts a day, in any zone, for a local midday", () => {
    // Midday local is far enough from either boundary that the local date is
    // unambiguous, so this holds wherever it runs — and it is exactly what
    // toISOString() still gets wrong for a zone more than 12 hours from UTC.
    for (const [y, m, d] of [
      [2026, 11, 31],
      [2027, 0, 1],
      [2027, 1, 28],
      [2028, 1, 29],
    ] as const) {
      const noon = new Date(y, m, d, 12, 0, 0);
      expect(localDateKey(noon)).toBe(
        `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      );
    }
  });
});

describe("dateFromKey", () => {
  // new Date("2026-12-01") is UTC midnight, so anywhere behind UTC it renders
  // as 30 November -- the stored day, shown as the day before.
  it("builds the day that was stored, not a UTC instant", () => {
    const d = dateFromKey("2026-12-01");
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(11);
    expect(d.getDate()).toBe(1);
  });

  it("round-trips with localDateKey", () => {
    for (const key of ["2026-01-01", "2026-02-28", "2026-12-31", "2027-03-09"]) {
      expect(localDateKey(dateFromKey(key))).toBe(key);
    }
  });
});

describe("periodLabel", () => {
  // The web printed the raw ISO pair while the phone showed this, for the very
  // same target -- two screens describing one row differently.
  it("reads the way the phone reads, and the way an invoice is dated", () => {
    expect(periodLabel("2026-12-01", "2026-12-31")).toBe("1 Dec \u2013 31 Dec 2026");
  });

  it("names both months when a period spans them", () => {
    expect(periodLabel("2026-04-01", "2026-06-30")).toBe("1 Apr \u2013 30 Jun 2026");
  });

  it("does not shift the first of a month back a day", () => {
    expect(periodLabel("2026-01-01", "2026-01-31")).toContain("1 Jan");
  });
});
