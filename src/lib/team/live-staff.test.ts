import { describe, expect, it } from "vitest";
import {
  deactivatedUserIds,
  isDeactivated,
  isLiveStaff,
  liveStaffOnly,
} from "./live-staff";

describe("who belongs in live data", () => {
  it("keeps an active employee", () => {
    expect(isLiveStaff("active")).toBe(true);
    expect(isDeactivated("active")).toBe(false);
  });

  it("drops a deactivated employee", () => {
    expect(isLiveStaff("inactive")).toBe(false);
    expect(isLiveStaff("terminated")).toBe(false);
  });

  it("keeps a suspended employee", () => {
    // A suspension is temporary, the person is still billed and still has a
    // working login, so they can still punch in. They stay on the roster.
    expect(isLiveStaff("suspended")).toBe(true);
  });

  it("keeps rows whose status is NULL, missing or unrecognised", () => {
    // Legacy rows written before `profiles.status` existed. Making an employee
    // vanish off the attendance sheet is the worse failure, so unknown means
    // present — the same direction occupiesSeat takes.
    expect(isLiveStaff(null)).toBe(true);
    expect(isLiveStaff(undefined)).toBe(true);
    expect(isLiveStaff("")).toBe(true);
    expect(isLiveStaff("on_leave")).toBe(true);
  });

  it("ignores case and stray whitespace", () => {
    expect(isLiveStaff(" Inactive ")).toBe(false);
    expect(isLiveStaff("TERMINATED")).toBe(false);
  });
});

describe("liveStaffOnly", () => {
  const roster = [
    { user_id: "u1", full_name: "Asha", status: "active" },
    { user_id: "u2", full_name: "Bharat", status: "inactive" },
    { user_id: "u3", full_name: "Chetan", status: null },
    { user_id: "u4", full_name: "Divya", status: "terminated" },
    { user_id: "u5", full_name: "Esha", status: "suspended" },
  ];

  it("removes only the deactivated people", () => {
    expect(liveStaffOnly(roster).map((r) => r.full_name)).toEqual([
      "Asha",
      "Chetan",
      "Esha",
    ]);
  });

  it("does not touch the input array", () => {
    const copy = [...roster];
    liveStaffOnly(roster);
    expect(roster).toEqual(copy);
  });

  it("passes null and undefined straight through", () => {
    // A failed query must keep reading as "no data", never as "empty team".
    expect(liveStaffOnly(null)).toBeNull();
    expect(liveStaffOnly(undefined)).toBeUndefined();
  });
});

describe("deactivatedUserIds", () => {
  it("collects the user_ids whose live rows must be dropped", () => {
    const ids = deactivatedUserIds([
      { user_id: "u1", status: "active" },
      { user_id: "u2", status: "inactive" },
      { user_id: "u4", status: "terminated" },
      { user_id: null, status: "inactive" },
    ]);
    expect([...ids].sort()).toEqual(["u2", "u4"]);
  });

  it("is empty for a missing list, so nothing is filtered out by accident", () => {
    expect(deactivatedUserIds(null).size).toBe(0);
    expect(deactivatedUserIds(undefined).size).toBe(0);
    expect(deactivatedUserIds([]).size).toBe(0);
  });
});

/**
 * The shape that was actually on screen, captured from account 001001 (the
 * founder's own) on 2026-12-21, the day he reported this: 24 profiles, 15 of
 * them switched to Inactive, every one of them rendered a row on Attendance,
 * the Live Feed and Tracking Health. Nine people were doing the work; the
 * screens listed twenty-four.
 *
 * Kept as a fixture rather than a live query so the suite stays offline, and
 * so this stays a regression test for the real case rather than a synthetic one.
 */
const REAL_ROSTER_001001 = [
  { full_name: "Ansh", status: "inactive" },
  { full_name: "Arpit", status: "inactive" },
  { full_name: "Delivery testing", status: "inactive" },
  { full_name: "Google Test", status: "inactive" },
  { full_name: "IOS", status: "inactive" },
  { full_name: "Jignesh", status: "inactive" },
  { full_name: "Kranti", status: "inactive" },
  { full_name: "Naveen", status: "inactive" },
  { full_name: "Naveen", status: "inactive" },
  { full_name: "Ravi", status: "inactive" },
  { full_name: "Rohit", status: "inactive" },
  { full_name: "Saurabh", status: "inactive" },
  { full_name: "Shanti lal mehta", status: "inactive" },
  { full_name: "Suvam", status: "inactive" },
  { full_name: "utsav", status: "inactive" },
  { full_name: "Admin One", status: "active" },
  { full_name: "Field Two", status: "active" },
  { full_name: "Field Three", status: "active" },
  { full_name: "Field Four", status: "active" },
  { full_name: "Field Five", status: "active" },
  { full_name: "Field Six", status: "active" },
  { full_name: "Field Seven", status: "active" },
  { full_name: "Field Eight", status: "active" },
  { full_name: "Field Nine", status: "active" },
];

describe("the roster the founder reported", () => {
  it("shows 9 of 24, not 24 of 24", () => {
    expect(REAL_ROSTER_001001).toHaveLength(24);
    expect(liveStaffOnly(REAL_ROSTER_001001)).toHaveLength(9);
  });

  it("keeps nobody who cannot log in", () => {
    for (const row of liveStaffOnly(REAL_ROSTER_001001)) {
      expect(row.status).toBe("active");
    }
  });

  it("loses nobody: dropped + kept is still everybody", () => {
    const kept = liveStaffOnly(REAL_ROSTER_001001).length;
    const dropped = REAL_ROSTER_001001.filter((r) => !isLiveStaff(r.status)).length;
    expect(kept + dropped).toBe(REAL_ROSTER_001001.length);
  });
});
