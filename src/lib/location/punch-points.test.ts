import { describe, it, expect } from "vitest";
import { collectPunchPoints, punchOutPoint } from "./punch-points";

const at = (lat: number, source?: string) => ({ lat, lng: 72.1, source: source ?? "auto" });

describe("punch points", () => {
  it("takes the tagged punch-in and punch-out", () => {
    const slot = collectPunchPoints([at(1, "punch_in"), at(2), at(3, "punch_out")]);
    expect(slot.inPt?.lat).toBe(1);
    expect(punchOutPoint(slot, true)?.lat).toBe(3);
  });

  // The reported bug: punched in, never punched out, and the admin still saw a
  // punch-out position — the rep's live tracked location, re-recorded every
  // fifteen seconds.
  it("shows NO punch-out position while the shift is still open", () => {
    const slot = collectPunchPoints([at(1, "punch_in"), at(2), at(3), at(4)]);
    expect(punchOutPoint(slot, false)).toBeNull();
  });

  it("still shows the legacy untagged last point once the shift has closed", () => {
    const slot = collectPunchPoints([at(1), at(2), at(3)]);
    expect(punchOutPoint(slot, true)?.lat).toBe(3);
  });

  it("falls back to the first untagged point for the punch-in", () => {
    const slot = collectPunchPoints([at(5), at(6)]);
    expect(slot.inPt?.lat).toBe(5);
  });

  // A shift the system closed at midnight has an ended_at nobody chose.
  // computeAttendanceDay already reports lastPunchOut as null for it, so the
  // coordinate must be blank for the same reason the time prints "--".
  it("shows nothing for a shift the system closed at midnight", () => {
    const slot = collectPunchPoints([at(1, "punch_in"), at(9)]);
    expect(punchOutPoint(slot, false)).toBeNull();
  });

  it("has no points at all for a session with no pings", () => {
    const slot = collectPunchPoints([]);
    expect(slot.inPt).toBeNull();
    expect(punchOutPoint(slot, true)).toBeNull();
  });
});
