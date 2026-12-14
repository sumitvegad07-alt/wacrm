import { describe, expect, it } from "vitest";
import { defaultAmount, expenseRateLabel, isPerKmRate, perKmSource, ratePerKm } from "./rate";

describe("isPerKmRate", () => {
  // The bug, as a test that FAILS against `is_per_km !== 'NO'`: the three
  // seeded Regular types all carry NULL, and NULL is not per-km.
  it("treats a null is_per_km as not per-km", () => {
    expect(isPerKmRate({ is_per_km: null, rate_per_km: null })).toBe(false);
  });

  it("treats a missing is_per_km as not per-km", () => {
    expect(isPerKmRate({})).toBe(false);
    expect(isPerKmRate(null)).toBe(false);
    expect(isPerKmRate(undefined)).toBe(false);
  });

  it("says NO is not per-km", () => {
    expect(isPerKmRate({ is_per_km: "NO" })).toBe(false);
  });

  it("says SYSTEM and USER are per-km", () => {
    expect(isPerKmRate({ is_per_km: "SYSTEM" })).toBe(true);
    expect(isPerKmRate({ is_per_km: "USER" })).toBe(true);
  });
});

describe("perKmSource", () => {
  it("is null for a type that is not per-km, whichever way it says so", () => {
    expect(perKmSource({ is_per_km: null })).toBeNull();
    expect(perKmSource({ is_per_km: "NO" })).toBeNull();
  });

  it("names who sets the rate otherwise", () => {
    expect(perKmSource({ is_per_km: "USER" })).toBe("USER");
  });
});

describe("ratePerKm / defaultAmount", () => {
  it("read a null column as 0 rather than printing it", () => {
    expect(ratePerKm({ rate_per_km: null })).toBe(0);
    expect(defaultAmount({ default_amount: null })).toBe(0);
    expect(ratePerKm(null)).toBe(0);
    expect(defaultAmount(undefined)).toBe(0);
  });

  it("pass a real figure through", () => {
    expect(ratePerKm({ rate_per_km: 9 })).toBe(9);
    expect(defaultAmount({ default_amount: 1200 })).toBe(1200);
  });
});

describe("expenseRateLabel", () => {
  // The three rows on the founder's screen, exactly as the database holds them.
  const FOOD = { allowance_type: "REGULAR", is_per_km: null, rate_per_km: null, default_amount: 200 };

  it("never prints the word null", () => {
    expect(expenseRateLabel(FOOD)).toBe("Default: \u20B9200");
    expect(expenseRateLabel(FOOD)).not.toMatch(/null/);
  });

  it("prints the flat amount for a Regular type that says NO", () => {
    expect(expenseRateLabel({ is_per_km: "NO", default_amount: 1200, rate_per_km: null }))
      .toBe("Default: \u20B91200");
  });

  it("prints the per-km rate for a travel type", () => {
    expect(expenseRateLabel({ is_per_km: "SYSTEM", rate_per_km: 9, default_amount: null }))
      .toBe("Rate: \u20B99/km (SYSTEM)");
  });

  it("prints zero, not null, for a per-km type whose rate was never set", () => {
    expect(expenseRateLabel({ is_per_km: "USER", rate_per_km: null }))
      .toBe("Rate: \u20B90/km (USER)");
  });
});
