import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_PERIOD, isOverdueDay, matchesPeriod } from "./period-filter";

// ============================================================
// The clock is PINNED in every case here.
//
// This file used to build its fixtures from `new Date()` and date them with
// `toISOString()`, which is UTC. Between 00:00 and 05:30 IST those two are
// different days, so four cases failed every night and passed every morning —
// which is exactly how a date bug survives a green suite. Nothing below reads
// the real clock or the machine's timezone.
//
// 2026-12-24 is a Thursday. The week it sits in runs Sun 2026-12-20 to
// Sat 2026-12-26, which is the window "This Week" is expected to use.
// ============================================================

const IST = "Asia/Kolkata";

/** 00:30 in India on 24 Dec — still 23 Dec in UTC. The hour that broke it. */
const SMALL_HOURS = new Date("2026-12-23T19:00:00Z");
/** 23:30 in India on 24 Dec — still 24 Dec in UTC. The other end of the day. */
const LATE_EVENING = new Date("2026-12-24T18:00:00Z");

const YESTERDAY = "2026-12-23";
const TODAY = "2026-12-24";
const TOMORROW = "2026-12-25";

describe("matchesPeriod at 00:30 IST — the small hours that used to lie", () => {
  for (const [label, now] of [
    ["00:30 IST", SMALL_HOURS],
    ["23:30 IST", LATE_EVENING],
  ] as const) {
    describe(`at ${label}`, () => {
      const at = (dueDate: string | null, period: Parameters<typeof matchesPeriod>[1]) =>
        matchesPeriod(dueDate, period, undefined, undefined, IST, now);

      test("Today is the account's day, not UTC's", () => {
        expect(at(TODAY, "Today")).toBe(true);
        expect(at(YESTERDAY, "Today")).toBe(false);
        expect(at(TOMORROW, "Today")).toBe(false);
      });

      test("Tomorrow keeps tomorrow only", () => {
        expect(at(TOMORROW, "Tomorrow")).toBe(true);
        expect(at(TODAY, "Tomorrow")).toBe(false);
        expect(at(YESTERDAY, "Tomorrow")).toBe(false);
      });

      test("Overdue keeps the past only — today is not overdue at 00:30", () => {
        expect(at(YESTERDAY, "Overdue")).toBe(true);
        expect(at(TODAY, "Overdue")).toBe(false);
        expect(at(TOMORROW, "Overdue")).toBe(false);
      });

      test("the Overdue badge agrees with the Overdue filter", () => {
        expect(isOverdueDay(YESTERDAY, IST, now)).toBe(true);
        expect(isOverdueDay(TODAY, IST, now)).toBe(false);
        expect(isOverdueDay(null, IST, now)).toBe(false);
      });

      test("This Week is Sunday to Saturday around the account's today", () => {
        expect(at("2026-12-20", "This Week")).toBe(true); // Sunday
        expect(at("2026-12-26", "This Week")).toBe(true); // Saturday
        expect(at("2026-12-19", "This Week")).toBe(false);
        expect(at("2026-12-27", "This Week")).toBe(false);
      });

      test("This Month is the account's calendar month", () => {
        expect(at("2026-12-01", "This Month")).toBe(true);
        expect(at("2026-12-31", "This Month")).toBe(true);
        expect(at("2026-11-30", "This Month")).toBe(false);
        expect(at("2027-01-01", "This Month")).toBe(false);
      });
    });
  }
});

describe("the account's timezone decides, not the viewer's", () => {
  // 2026-12-24T19:00Z is 25 Dec in India and still 24 Dec in New York. Whichever
  // zone the account keeps, its OWN day is the one the filter answers from.
  const EVENING_UTC = new Date("2026-12-24T19:00:00Z");

  test("the same instant lands on different days for different accounts", () => {
    expect(matchesPeriod(TOMORROW, "Today", undefined, undefined, IST, EVENING_UTC)).toBe(true);
    expect(
      matchesPeriod(TODAY, "Today", undefined, undefined, "America/New_York", EVENING_UTC),
    ).toBe(true);
    expect(matchesPeriod(TODAY, "Today", undefined, undefined, IST, EVENING_UTC)).toBe(false);
    expect(
      matchesPeriod(TOMORROW, "Today", undefined, undefined, "America/New_York", EVENING_UTC),
    ).toBe(false);
  });

  test("a bare date is never shifted a day by the zone it is read in", () => {
    // The old code parsed "2026-12-24" as UTC midnight, which is 23 Dec in
    // New York — so a task due today read as overdue there.
    expect(
      matchesPeriod(TODAY, "Overdue", undefined, undefined, "America/New_York", EVENING_UTC),
    ).toBe(false);
  });
});

describe("matchesPeriod, clock pinned to 00:30 IST", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SMALL_HOURS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // No `now` and no timezone passed: these exercise the defaults the app runs
  // with, which is where the nightly bug actually bit.
  test("the defaults answer for India", () => {
    expect(matchesPeriod(TODAY, "Today")).toBe(true);
    expect(matchesPeriod(YESTERDAY, "Today")).toBe(false);
    expect(matchesPeriod(TOMORROW, "Tomorrow")).toBe(true);
    expect(matchesPeriod(YESTERDAY, "Overdue")).toBe(true);
    expect(matchesPeriod(TODAY, "Overdue")).toBe(false);
  });

  test("All keeps everything, dated or not", () => {
    expect(matchesPeriod("2026-11-24", "All")).toBe(true);
    expect(matchesPeriod(null, "All")).toBe(true);
  });

  // The whole point of the earlier change: an unscheduled task is not a future
  // task, and it must not vanish from the screen named after today.
  test("Today also keeps tasks with no due date", () => {
    expect(matchesPeriod(null, "Today")).toBe(true);
    expect(matchesPeriod(undefined, "Today")).toBe(true);
  });

  // Picking a range by hand means naming dates on purpose, so undated
  // tasks stay out of it.
  test("a hand-picked period still drops undated tasks", () => {
    expect(matchesPeriod(null, "Tomorrow")).toBe(false);
    expect(matchesPeriod(null, "This Week")).toBe(false);
    expect(matchesPeriod(null, "Overdue")).toBe(false);
  });

  test("Custom Range honours both ends inclusively", () => {
    expect(matchesPeriod("2026-12-26", "Custom Range", TOMORROW, "2026-12-27")).toBe(true);
    expect(matchesPeriod("2026-12-29", "Custom Range", TOMORROW, "2026-12-27")).toBe(false);
    expect(matchesPeriod("2026-12-27", "Custom Range", TOMORROW, "2026-12-27")).toBe(true);
    expect(matchesPeriod(TODAY, "Custom Range", TOMORROW, "2026-12-27")).toBe(false);
  });

  test("Custom Range with no dates chosen keeps dated rows", () => {
    expect(matchesPeriod("2027-04-02", "Custom Range")).toBe(true);
  });

  test("a due date carrying a real time is read in the account's zone", () => {
    // 2026-12-24T19:00Z is already 25 Dec in India.
    expect(matchesPeriod("2026-12-24T19:00:00Z", "Tomorrow")).toBe(true);
    expect(matchesPeriod("2026-12-24T10:00:00Z", "Today")).toBe(true);
  });

  test("an unreadable due date is not filed under a named period", () => {
    expect(matchesPeriod("not a date", "Overdue")).toBe(false);
    expect(matchesPeriod("not a date", "Tomorrow")).toBe(false);
    expect(matchesPeriod("not a date", "Today")).toBe(true);
  });

  test("the page default is Today", () => {
    expect(DEFAULT_PERIOD).toBe("Today");
  });
});
