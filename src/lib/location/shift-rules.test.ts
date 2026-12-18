import { describe, expect, it } from "vitest";
import { DEFAULT_TRACKING } from "./tracking-window";
import {
  companyShiftRules,
  expectedWorkMinutes,
  resolveShiftFor,
  type ShiftAssignmentRow,
  type StoredShift,
} from "./shift-rules";

const night: StoredShift = {
  id: "s-night",
  name: "Night Dispatch",
  start_time: "00:00",
  end_time: "06:00",
  break_minutes: 0,
  grace_minutes: 15,
  working_days: [2, 3, 4, 5, 6, 0],
  holiday_list_id: "hl-guj",
  max_extra_minutes_per_day: 240,
};

const assignment = (
  from: string,
  to: string | null,
  shift: StoredShift = night,
): ShiftAssignmentRow => ({ shiftId: shift.id, effectiveFrom: from, effectiveTo: to, shift });

const base = {
  settings: DEFAULT_TRACKING,
  accountMaxExtra: 240,
  profileHolidayListId: "hl-profile" as string | null,
};

describe("resolveShiftFor", () => {
  it("returns the company shift when multi-shift is off, even if assigned", () => {
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-12-18",
      multiShiftEnabled: false,
      assignments: [assignment("2026-12-01", null)],
    });
    expect(r.shiftId).toBeNull();
    expect(r.start_time).toBe(DEFAULT_TRACKING.start_time);
    // Falls back to the employee's own list, which is how everyone is configured today.
    expect(r.holidayListId).toBe("hl-profile");
  });

  it("returns the company shift when on but nothing covers the date", () => {
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-11-30",
      multiShiftEnabled: true,
      assignments: [assignment("2026-12-01", null)],
    });
    expect(r.shiftId).toBeNull();
    expect(r.shiftName).toBe("Company Shift");
  });

  it("returns the assigned shift when one covers the date", () => {
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-12-18",
      multiShiftEnabled: true,
      assignments: [assignment("2026-12-01", null)],
    });
    expect(r.shiftId).toBe("s-night");
    expect(r.start_time).toBe("00:00");
    expect(r.end_time).toBe("06:00");
    expect(r.working_days).toEqual([0, 2, 3, 4, 5, 6]);
    expect(r.holidayListId).toBe("hl-guj");
  });

  // The reason assignments are date-effective at all: reassigning in December
  // must not re-judge November.
  it("picks the shift in force on that date, not the current one", () => {
    const day: StoredShift = {
      ...night,
      id: "s-day",
      name: "Day",
      start_time: "09:00",
      end_time: "18:00",
      working_days: null,
      holiday_list_id: null,
    };
    const assignments = [
      assignment("2026-11-01", "2026-11-30", day),
      assignment("2026-12-01", null, night),
    ];
    const nov = resolveShiftFor({
      ...base,
      dateKey: "2026-11-12",
      multiShiftEnabled: true,
      assignments,
    });
    const dec = resolveShiftFor({
      ...base,
      dateKey: "2026-12-12",
      multiShiftEnabled: true,
      assignments,
    });
    expect(nov.shiftId).toBe("s-day");
    expect(dec.shiftId).toBe("s-night");
  });

  it("is inclusive of both assignment boundaries", () => {
    const assignments = [assignment("2026-12-01", "2026-12-31")];
    for (const dateKey of ["2026-12-01", "2026-12-31"]) {
      expect(
        resolveShiftFor({ ...base, dateKey, multiShiftEnabled: true, assignments }).shiftId,
      ).toBe("s-night");
    }
    expect(
      resolveShiftFor({ ...base, dateKey: "2027-01-01", multiShiftEnabled: true, assignments })
        .shiftId,
    ).toBeNull();
  });

  it("falls back field by field when the shift leaves them null", () => {
    const sparse: StoredShift = {
      ...night,
      working_days: null,
      holiday_list_id: null,
      max_extra_minutes_per_day: null,
    };
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-12-18",
      multiShiftEnabled: true,
      assignments: [assignment("2026-12-01", null, sparse)],
    });
    expect(r.working_days).toEqual(DEFAULT_TRACKING.working_days);
    expect(r.holidayListId).toBe("hl-profile");
    expect(r.maxExtraMinutesPerDay).toBe(240);
  });
});

describe("expectedWorkMinutes", () => {
  it("is end minus start minus break", () => {
    const rules = companyShiftRules(
      { ...DEFAULT_TRACKING, start_time: "10:00", end_time: "19:00" },
      240,
      null,
    );
    expect(expectedWorkMinutes({ ...rules, breakMinutes: 60 })).toBe(480);
  });

  it("handles a shift that crosses midnight", () => {
    const rules = companyShiftRules(
      { ...DEFAULT_TRACKING, start_time: "22:00", end_time: "06:00" },
      240,
      null,
    );
    expect(expectedWorkMinutes(rules)).toBe(480);
  });

  it("never returns negative when the break exceeds the shift", () => {
    const rules = companyShiftRules(
      { ...DEFAULT_TRACKING, start_time: "10:00", end_time: "11:00" },
      240,
      null,
    );
    expect(expectedWorkMinutes({ ...rules, breakMinutes: 120 })).toBe(0);
  });
});
