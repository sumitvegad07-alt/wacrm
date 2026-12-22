import { describe, expect, it } from "vitest";
import {
  assignmentsByProfile,
  embeddedShift,
  type RawAssignmentRow,
} from "./shift-assignment-rows";
import type { StoredShift } from "./shift-rules";

const NIGHT: StoredShift = {
  id: "430c06fa-dce0-4caa-a251-01475da9d1b1",
  name: "Night Shift",
  start_time: "22:00",
  end_time: "06:00",
  break_minutes: 30,
  grace_minutes: 15,
  working_days: null,
  holiday_list_id: null,
  max_extra_minutes_per_day: null,
};

describe("embeddedShift", () => {
  // THE REGRESSION. Production answers with an OBJECT. The old code read
  // shifts[0] and silently dropped every assignment, which switched Multiple
  // Shifts off for the whole account without a single error.
  it("reads a to-one embed returned as an OBJECT", () => {
    expect(embeddedShift(NIGHT)?.name).toBe("Night Shift");
  });

  it("still reads one returned as an array", () => {
    expect(embeddedShift([NIGHT])?.name).toBe("Night Shift");
  });

  it("is null for a missing embed", () => {
    expect(embeddedShift(null)).toBeNull();
    expect(embeddedShift(undefined)).toBeNull();
    expect(embeddedShift([])).toBeNull();
  });
});

describe("assignmentsByProfile", () => {
  const rows: RawAssignmentRow[] = [
    {
      profile_id: "p1",
      shift_id: NIGHT.id,
      effective_from: "2026-12-22",
      effective_to: null,
      shifts: NIGHT,
    },
    {
      profile_id: "p2",
      shift_id: NIGHT.id,
      effective_from: "2026-12-22",
      effective_to: null,
      shifts: NIGHT,
    },
  ];

  it("keeps every row when the embed is an object", () => {
    const map = assignmentsByProfile(rows);
    expect(map.size).toBe(2);
    expect(map.get("p1")?.[0].shift.start_time).toBe("22:00");
  });

  // Two people on ONE shift is normal and must be kept — this is the case the
  // founder reported as a failure on 2026-12-22. It is not one.
  it("allows two people to share a shift", () => {
    expect([...assignmentsByProfile(rows).keys()].sort()).toEqual(["p1", "p2"]);
  });

  it("keeps a person's successive assignments together, in order given", () => {
    const map = assignmentsByProfile([
      { ...rows[0], effective_from: "2026-11-01", effective_to: "2026-11-30" },
      rows[0],
    ]);
    expect(map.get("p1")).toHaveLength(2);
  });

  it("drops a row whose shift genuinely did not come back", () => {
    expect(assignmentsByProfile([{ ...rows[0], shifts: null }]).size).toBe(0);
  });
});
