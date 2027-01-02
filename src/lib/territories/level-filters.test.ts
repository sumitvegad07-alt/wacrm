import { describe, expect, it } from "vitest";
import { normalizeTerritorySettings } from "./settings";
import {
  applyTerritoryLevelFilters,
  levelColumnId,
  levelFilterKey,
  nameAtLevel,
  optionsForLevel,
  smallLevels,
  type DeepTerritory,
} from "./level-filters";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";
const S1 = "bbbbbbbb-0000-4000-8000-000000000001";
const S2 = "bbbbbbbb-0000-4000-8000-000000000002";
const CITY = "cccccccc-0000-4000-8000-000000000001";

const rows: DeepTerritory[] = [
  { id: A, parent_id: CITY, level: 4, name: "Station Road", parentName: "Rajkot" },
  { id: B, parent_id: "x", level: 4, name: "Station Road", parentName: "Surat" },
  { id: S1, parent_id: A, level: 5, name: "Lane 1", parentName: "Station Road" },
  { id: S2, parent_id: A, level: 5, name: "Lane 2", parentName: "Station Road" },
];

const settings = (area: boolean, sub: boolean) =>
  normalizeTerritorySettings({
    levels: [
      { position: 1, name: "Country", enabled: true },
      { position: 2, name: "State", enabled: true },
      { position: 3, name: "City", enabled: true },
      { position: 4, name: "Beat", enabled: area },
      { position: 5, name: "Sub Area", enabled: sub },
    ],
  });

function recorder() {
  const calls: string[] = [];
  const q = {
    or: (e: string) => { calls.push(`or ${e}`); return q; },
    in: (c: string, v: readonly unknown[]) => { calls.push(`in ${c} ${v.join(",")}`); return q; },
  };
  return { q, calls };
}

describe("territory level filters", () => {
  it("offers a level below City only when the account has switched it on", () => {
    expect(smallLevels(settings(false, false))).toEqual([]);
    expect(smallLevels(settings(true, false)).map((l) => l.name)).toEqual(["Beat"]);
    expect(smallLevels(settings(true, true)).map((l) => l.position)).toEqual([4, 5]);
  });

  it("says which city an area is in when two share a name", () => {
    expect(optionsForLevel(rows, 4)).toEqual([
      { value: A, label: "Station Road (Rajkot)" },
      { value: B, label: "Station Road (Surat)" },
    ]);
    expect(optionsForLevel(rows, 5).map((o) => o.label)).toEqual(["Lane 1", "Lane 2"]);
  });

  it("names the area of a record tagged to a sub area", () => {
    expect(nameAtLevel(rows, S1, 4)).toBe("Station Road");
    expect(nameAtLevel(rows, S1, 5)).toBe("Lane 1");
    expect(nameAtLevel(rows, A, 5)).toBeNull();
    expect(nameAtLevel(rows, null, 4)).toBeNull();
  });

  it("finds an area's own records and those in its sub areas, and typed ones with no tag", () => {
    const { q, calls } = recorder();
    applyTerritoryLevelFilters(q, { [levelColumnId(4)]: [A] }, rows, settings(true, true));
    expect(calls).toEqual([
      `or territory_id.in.(${A},${S1},${S2}),and(territory_id.is.null,area.in.("Station Road"))`,
    ]);
  });

  it("matches a sub area exactly", () => {
    const { q, calls } = recorder();
    applyTerritoryLevelFilters(q, { [levelColumnId(5)]: [S2] }, rows, settings(true, true));
    expect(calls).toEqual([`in territory_id ${S2}`]);
  });

  it("ignores a saved filter for a level since switched off, and anything not an id", () => {
    const { q, calls } = recorder();
    applyTerritoryLevelFilters(q, { [levelColumnId(5)]: [S2] }, rows, settings(true, false));
    applyTerritoryLevelFilters(q, { [levelColumnId(5)]: ["x),id.eq.(1"] }, rows, settings(true, true));
    expect(calls).toEqual([]);
  });

  it("escapes a quote in an area name", () => {
    const { q, calls } = recorder();
    applyTerritoryLevelFilters(
      q,
      { [levelColumnId(4)]: [A] },
      [{ ...rows[0], name: 'The "Hub", East' }],
      settings(true, false),
    );
    expect(calls[0]).toContain('area.in.("The \\"Hub\\", East")');
  });

  it("re-runs the query when areas arrive only if one is being filtered", () => {
    expect(levelFilterKey({}, rows)).toBe("");
    expect(levelFilterKey({ [levelColumnId(4)]: [A] }, [])).not.toBe(
      levelFilterKey({ [levelColumnId(4)]: [A] }, rows),
    );
  });
});
