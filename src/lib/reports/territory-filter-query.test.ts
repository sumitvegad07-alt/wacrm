import { describe, expect, it } from "vitest";
import { territoryOptionFilters } from "./territory-filter-query";

describe("territoryOptionFilters", () => {
  it("lists only areas in the Area box before a city is chosen", () => {
    // It used to send no condition at all, so Area listed countries and states.
    expect(territoryOptionFilters(4, [1, 2, 3, 4], {})).toEqual({ level: 4, deleted_at: null });
  });
  it("narrows to the parent once one is chosen", () => {
    expect(territoryOptionFilters(5, [1, 2, 3, 4, 5], { territory_4: "a" })).toEqual({
      level: 5, deleted_at: null, parent_id: "a",
    });
  });
  it("uses the nearest enabled level as the parent", () => {
    expect(territoryOptionFilters(5, [1, 2, 3, 5], { territory_3: "city" })).toMatchObject({ parent_id: "city" });
  });
});
