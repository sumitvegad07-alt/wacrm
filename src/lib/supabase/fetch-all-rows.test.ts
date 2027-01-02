import { describe, it, expect, vi } from "vitest";
import { fetchAllRows, PAGE, TEAM_POINTS } from "./fetch-all-rows";

/** A fake table of `n` rows that honours the requested range, like PostgREST. */
const table = (n: number) =>
  vi.fn(async (from: number, to: number) => ({
    data: Array.from({ length: n }, (_, i) => ({ i })).slice(from, to + 1),
    error: null,
  }));

describe("fetchAllRows", () => {
  it("keeps every row in order when it asks for several pages at once", async () => {
    const { rows } = await fetchAllRows(table(7300), TEAM_POINTS);
    expect(rows.map((r) => r.i)).toEqual(Array.from({ length: 7300 }, (_, i) => i));
  });

  it("returns a short result in one request", async () => {
    const page = table(12);
    const { rows, truncated } = await fetchAllRows(page);
    expect(rows).toHaveLength(12);
    expect(truncated).toBe(false);
    expect(page).toHaveBeenCalledTimes(1);
  });

  // The actual bug: a day of 15-second tracking is ~2,900 pings, and the single
  // un-paged request returned the first 1,000 — so "the latest ping" was four
  // hours old and the Live Feed showed a stale battery level and a route that
  // stopped mid-morning.
  it("walks past the 1,000-row cap, and the LAST row really is the last", async () => {
    const page = table(2900);
    const { rows } = await fetchAllRows(page);
    expect(rows).toHaveLength(2900);
    expect(rows[rows.length - 1]).toEqual({ i: 2899 });
    expect(page).toHaveBeenCalledTimes(3);
  });

  it("stops exactly on a page boundary without an extra round trip's worth of rows", async () => {
    const { rows } = await fetchAllRows(table(PAGE * 2));
    expect(rows).toHaveLength(PAGE * 2);
  });

  it("reports an error instead of returning half an answer as if it were whole", async () => {
    const page = vi.fn(async () => ({ data: null, error: { message: "boom" } }));
    const { error, rows } = await fetchAllRows(page);
    expect(error).toBe("boom");
    expect(rows).toHaveLength(0);
  });

  it("refuses to walk for ever when a filter is missing", async () => {
    const { rows, truncated } = await fetchAllRows(table(10_000), { max: 2500 });
    expect(rows).toHaveLength(2500);
    expect(truncated).toBe(true);
  });

  it("never asks for more than the server will give, which would stop it early", async () => {
    const page = table(2500);
    await fetchAllRows(page, { chunk: 10_000 });
    expect(page).toHaveBeenNthCalledWith(1, 0, PAGE - 1);
  });
});
