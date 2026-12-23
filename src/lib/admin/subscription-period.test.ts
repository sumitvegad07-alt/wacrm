import { describe, expect, it } from "vitest";

import { describePeriod, formatDay } from "./subscription-period";

// 23 Dec 2026, 06:30 UTC = 12:00 IST.
const NOW = new Date("2026-12-23T06:30:00Z");

describe("describePeriod", () => {
  it("counts the days left on a live subscription", () => {
    const p = describePeriod("2027-03-01T00:00:00Z", NOW);
    expect(p.note).toBe("68 days left");
    expect(p.tone).toBe("ok");
    expect(p.endLabel).toBe("01 Mar 2027");
  });

  it("turns amber inside the 15-day window the renewal notice already uses", () => {
    // 23 Dec + 16 days = 8 Jan, still green; + 15 days = 7 Jan, amber.
    expect(describePeriod("2027-01-08T00:00:00Z", NOW).note).toBe("16 days left");
    expect(describePeriod("2027-01-08T00:00:00Z", NOW).tone).toBe("ok");
    expect(describePeriod("2027-01-07T00:00:00Z", NOW).note).toBe("15 days left");
    expect(describePeriod("2027-01-07T00:00:00Z", NOW).tone).toBe("soon");
  });

  it("says a single day in the singular", () => {
    expect(describePeriod("2026-12-24T09:00:00Z", NOW).note).toBe("1 day left");
  });

  it("says when it ends today rather than showing zero", () => {
    const p = describePeriod("2026-12-23T18:00:00Z", NOW);
    expect(p.note).toBe("Ends today");
    expect(p.daysLeft).toBe(0);
    expect(p.tone).toBe("soon");
  });

  it("says how long ago a lapsed one ended", () => {
    expect(describePeriod("2026-12-22T09:00:00Z", NOW).note).toBe("Ended yesterday");
    expect(describePeriod("2026-12-01T09:00:00Z", NOW).note).toBe("Ended 22 days ago");
    expect(describePeriod("2026-12-01T09:00:00Z", NOW).tone).toBe("over");
  });

  /**
   * Days are counted on the IST calendar, not in milliseconds. An expiry at
   * 19:00 UTC is already tomorrow in India, and counting the raw gap would
   * have read "0 days left" on a subscription that in fact runs all tomorrow.
   */
  it("counts whole IST days, not elapsed milliseconds", () => {
    // 2026-12-23T19:00Z is 2026-12-24 00:30 IST — tomorrow, 1 day left.
    const p = describePeriod("2026-12-23T19:00:00Z", NOW);
    expect(p.daysLeft).toBe(1);
    expect(p.note).toBe("1 day left");
  });

  it("treats a blank expiry as a real state, not as missing data", () => {
    const p = describePeriod(null, NOW);
    expect(p.note).toBe("No expiry");
    expect(p.tone).toBe("none");
    expect(p.daysLeft).toBeNull();
  });

  it("does not guess at a date it cannot read", () => {
    expect(describePeriod("whenever", NOW).note).toBe("Date not readable");
  });
});

describe("formatDay", () => {
  it("reads as a person in India would write it", () => {
    expect(formatDay("2026-12-23T06:30:00Z")).toBe("23 Dec 2026");
  });

  it("shows a dash rather than Invalid Date", () => {
    expect(formatDay(null)).toBe("—");
    expect(formatDay("")).toBe("—");
    expect(formatDay("nonsense")).toBe("—");
  });

  /** 2 Jan 2027 at 20:00 UTC is already 3 Jan in IST. */
  it("formats in IST, not UTC", () => {
    expect(formatDay("2027-01-02T20:00:00Z")).toBe("03 Jan 2027");
  });
});
