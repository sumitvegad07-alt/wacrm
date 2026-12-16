import { describe, expect, it, vi } from "vitest";
import {
  SEAT_FREEING_STATUSES,
  countSeatUsage,
  occupiesSeat,
  seatLimitReachedMessage,
  tallySeats,
} from "./seats";

describe("occupiesSeat", () => {
  it("counts an active user", () => {
    expect(occupiesSeat("active")).toBe(true);
  });

  // The bug: a 15-seat company deactivated 2 leavers and still could not add
  // their 2 replacements, because every profiles row held a seat.
  it("does NOT count a deactivated user", () => {
    expect(occupiesSeat("inactive")).toBe(false);
    expect(occupiesSeat("terminated")).toBe(false);
  });

  it("still counts a suspended user — a suspension is temporary and billed", () => {
    expect(occupiesSeat("suspended")).toBe(true);
  });

  it("counts a legacy row with no status, rather than giving away a seat", () => {
    expect(occupiesSeat(null)).toBe(true);
    expect(occupiesSeat(undefined)).toBe(true);
    expect(occupiesSeat("")).toBe(true);
  });

  it("counts an unrecognised status, rather than giving away a seat", () => {
    expect(occupiesSeat("archived")).toBe(true);
  });

  it("ignores case and stray spacing", () => {
    expect(occupiesSeat(" Inactive ")).toBe(false);
    expect(occupiesSeat("INACTIVE")).toBe(false);
  });
});

describe("tallySeats", () => {
  it("separates seats used from seats released", () => {
    expect(
      tallySeats(["active", "active", "inactive", null, "suspended", "terminated"]),
    ).toEqual({ total: 6, used: 4, freed: 2 });
  });

  it("handles an account with nobody on it", () => {
    expect(tallySeats([])).toEqual({ total: 0, used: 0, freed: 0 });
  });
});

/** Minimal stand-in for the Supabase builder chain the module uses. */
function clientReturning(total: number | null, freed: number | null) {
  const inSpy = vi.fn(async () => ({ count: freed, error: null }));
  const eq = vi.fn(() => ({
    in: inSpy,
    then: (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ count: total, error: null }).then(resolve),
  }));
  const select = vi.fn(() => ({ eq }));
  return { client: { from: vi.fn(() => ({ select })) }, inSpy, eq, select };
}

describe("countSeatUsage", () => {
  it("subtracts the deactivated users from the head count", async () => {
    const { client } = clientReturning(15, 2);
    await expect(countSeatUsage(client, "acc-1")).resolves.toEqual({
      total: 15,
      used: 13,
      freed: 2,
    });
  });

  it("asks the database only for the statuses that free a seat", async () => {
    const { client, inSpy } = clientReturning(15, 2);
    await countSeatUsage(client, "acc-1");
    expect(inSpy).toHaveBeenCalledWith("status", SEAT_FREEING_STATUSES);
  });

  it("returns null when a count is missing, so the caller can fail safe", async () => {
    await expect(countSeatUsage(clientReturning(null, 0).client, "a")).resolves.toBeNull();
    await expect(countSeatUsage(clientReturning(5, null).client, "a")).resolves.toBeNull();
  });

  it("never reports more seats used than exist", async () => {
    // Defensive: the two head-counts are separate round trips, so a profile
    // deactivated between them could make freed > total for an instant.
    const { client } = clientReturning(3, 4);
    await expect(countSeatUsage(client, "a")).resolves.toEqual({
      total: 3,
      used: 0,
      freed: 4,
    });
  });
});

describe("seatLimitReachedMessage", () => {
  it("names the limit and the self-service way out", () => {
    const msg = seatLimitReachedMessage(15);
    expect(msg).toContain("15");
    expect(msg).toContain("Inactive");
  });
});
