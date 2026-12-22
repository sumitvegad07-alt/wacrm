import { describe, it, expect } from "vitest";
import { batteryOptimizationState } from "./battery-optimization-state";

describe("batteryOptimizationState", () => {
  it("says On, and says what it costs, when the phone can be dozed", () => {
    const s = batteryOptimizationState({ on: true, androidApiLevel: 34 });
    expect(s.label).toBe("On");
    expect(s.ok).toBe(false);
    expect(s.hint).toMatch(/unrestricted battery/i);
  });

  it("says Off with nothing to do when the exemption is in place", () => {
    const s = batteryOptimizationState({ on: false, androidApiLevel: 34 });
    expect(s.label).toBe("Off");
    expect(s.ok).toBe(true);
    expect(s.hint).toBeNull();
  });

  // The whole point of the file: "Unknown" must never reach an admin's screen.
  it("never says Unknown", () => {
    for (const input of [
      { on: null },
      { on: undefined },
      { on: null, androidApiLevel: 34 },
      { on: null, manufacturer: "Apple" },
    ]) {
      expect(batteryOptimizationState(input).label).not.toMatch(/unknown/i);
    }
  });

  it("tells an Android admin the app is out of date, not that something is broken", () => {
    const s = batteryOptimizationState({ on: null, androidApiLevel: 33, manufacturer: "samsung" });
    expect(s.label).toBe("Not reported");
    expect(s.hint).toMatch(/update the app/i);
  });

  it("explains an iPhone instead of asking for an update it cannot do", () => {
    const s = batteryOptimizationState({ on: null, androidApiLevel: null, manufacturer: "Apple" });
    expect(s.label).toBe("Not used on iPhone");
    expect(s.hint).toBeNull();
  });

  it("treats a missing manufacturer on Android as an old build, not an iPhone", () => {
    const s = batteryOptimizationState({ on: null, androidApiLevel: 31, manufacturer: null });
    expect(s.label).toBe("Not reported");
  });
});
