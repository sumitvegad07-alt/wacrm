import { describe, expect, it } from "vitest";
import { isSmartSellingEnabled, showSmartSellingSetting } from "./settings";

const withFlag = (v: unknown) => ({ extra_settings: { smart_selling_enabled: v } });

describe("isSmartSellingEnabled", () => {
  it("is on only for a real true", () => {
    expect(isSmartSellingEnabled(withFlag(true))).toBe(true);
  });

  it.each([null, undefined, {}, { extra_settings: null }, withFlag(false), withFlag("true"), withFlag(1)])(
    "is off for %j",
    (settings) => {
      expect(isSmartSellingEnabled(settings)).toBe(false);
    },
  );
});

describe("showSmartSellingSetting", () => {
  it("stays hidden before launch, so nobody meets a half-finished update", () => {
    expect(showSmartSellingSetting({}, false)).toBe(false);
  });

  it("shows before launch where it is already on, so a demo company can switch it off", () => {
    expect(showSmartSellingSetting(withFlag(true), false)).toBe(true);
  });

  it("shows for everybody after launch", () => {
    expect(showSmartSellingSetting({}, true)).toBe(true);
  });
});
