import { describe, expect, it } from "vitest";
import { groupByKeySet } from "./tenant";

/**
 * The seed used to go in as ONE PostgREST insert. PostgREST takes the column
 * list from the union of a multi-row body's keys and writes NULL wherever a row
 * does not supply one, so "Food" — which never mentioned is_per_km — came back
 * with is_per_km NULL simply because "Travel by Bike" in the same array did
 * mention it. Grouping by key-set is what lets the column's own DEFAULT apply.
 */
describe("groupByKeySet", () => {
  it("keeps a uniform batch as one request", () => {
    const rows = [{ a: 1, b: 2 }, { a: 3, b: 4 }];
    expect(groupByKeySet(rows)).toEqual([rows]);
  });

  it("splits the ragged expense-type seed so the short rows keep their defaults", () => {
    const groups = groupByKeySet([
      { name: "Food", default_amount: 200 },
      { name: "Hotel", default_amount: 1200 },
      { name: "Travel by Bike", default_amount: 0, is_per_km: "SYSTEM" },
      { name: "Bus / Train Fare" },
    ]);
    expect(groups).toHaveLength(3);
    expect(groups[0].map((r) => r.name)).toEqual(["Food", "Hotel"]);
    expect(groups[1].map((r) => r.name)).toEqual(["Travel by Bike"]);
    expect(groups[2].map((r) => r.name)).toEqual(["Bus / Train Fare"]);
    // No group may mix a row that names a key with one that does not.
    for (const group of groups) {
      const keys = group.map((r) => Object.keys(r).sort().join(","));
      expect(new Set(keys).size).toBe(1);
    }
  });

  it("ignores key ORDER — the same columns in a different order are one batch", () => {
    expect(groupByKeySet([{ a: 1, b: 2 }, { b: 3, a: 4 }])).toHaveLength(1);
  });

  it("loses no row", () => {
    const rows = [{ a: 1 }, { b: 1 }, { a: 2 }, { a: 3, b: 3 }];
    expect(groupByKeySet(rows).flat()).toHaveLength(rows.length);
  });

  it("returns nothing for nothing", () => {
    expect(groupByKeySet([])).toEqual([]);
  });
});
