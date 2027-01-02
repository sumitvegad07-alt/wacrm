import { describe, expect, it } from "vitest";
import { readAssignmentMode } from "./use-extra-settings";

describe("readAssignmentMode", () => {
  it("comes from the company's own settings", () => {
    expect(readAssignmentMode({ assignment_mode: "direct" })).toBe("direct");
    expect(readAssignmentMode({ assignment_mode: "area" })).toBe("area");
  });
  it("is Area Wise for a company that never chose", () => {
    expect(readAssignmentMode(null)).toBe("area");
    expect(readAssignmentMode({})).toBe("area");
  });
});
