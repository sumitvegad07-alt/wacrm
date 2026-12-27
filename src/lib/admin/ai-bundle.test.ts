import { describe, expect, it } from "vitest";
import {
  AI_BUNDLE_DEFAULTS,
  bundleState,
  changedSettings,
  currentMonth,
  isAiBundleMissing,
  isUuid,
  monthLabel,
  monthOptions,
  nextMonth,
  parseMonth,
  parseWholeNumber,
  sortBundleCompanies,
  validateBundlePack,
  readSettingsVersion,
  validateBundleSettings,
} from "./ai-bundle";

// 27 December 2026, 11:30 in India.
const NOW = new Date("2026-12-27T06:00:00Z");

const good = {
  enabled: true,
  entriesPerUser: 150,
  seats: null,
  maxVoiceSeconds: 60,
  strongPercent: 30,
  endsOn: null,
  note: null,
};

function errorsOf(body: unknown): Record<string, string> {
  const r = validateBundleSettings(body, NOW);
  return r.ok ? {} : r.errors;
}

describe("months are India's calendar months", () => {
  it("turns over at midnight in India, not in UTC", () => {
    expect(currentMonth(new Date("2026-12-31T18:29:59Z"))).toBe("2026-12");
    expect(currentMonth(new Date("2026-12-31T18:30:00Z"))).toBe("2027-01");
  });

  it("steps over the year end", () => {
    expect(nextMonth("2026-12")).toBe("2027-01");
    expect(nextMonth("2027-01")).toBe("2027-02");
  });

  it("reads only YYYY-MM with a real month", () => {
    expect(parseMonth("2026-12")).toBe("2026-12");
    for (const bad of ["2026-13", "2026-00", "2026-1", "2026-12-01", "", null, 202612, "x2026-12"]) {
      expect(parseMonth(bad)).toBeNull();
    }
  });

  it("offers next month first, then back to the month the bundle was built", () => {
    expect(monthOptions(NOW)).toEqual(["2027-01", "2026-12"]);
    expect(monthOptions(new Date("2027-02-10T06:00:00Z"))).toEqual([
      "2027-03", "2027-02", "2027-01", "2026-12",
    ]);
  });

  it("names a month in words", () => {
    expect(monthLabel("2027-01")).toBe("January 2027");
  });
});

describe("parseWholeNumber", () => {
  it("takes whole numbers, typed or numeric", () => {
    expect(parseWholeNumber(150)).toBe(150);
    expect(parseWholeNumber(" 150 ")).toBe(150);
    expect(parseWholeNumber("0")).toBe(0);
  });

  it("never turns a blank or anything else into a number", () => {
    for (const bad of ["", "   ", null, undefined, true, false, [], [5], {}, "1.5", 1.5, "1e2", "-1", "0x10", "12a", NaN, Infinity]) {
      expect(parseWholeNumber(bad)).toBeNull();
    }
  });
});

describe("validateBundleSettings", () => {
  it("returns the row to store", () => {
    expect(
      validateBundleSettings(
        { ...good, entriesPerUser: "200", seats: "12", endsOn: "2027-03-31", note: "  trial " },
        NOW,
      ),
    ).toEqual({
      ok: true,
      value: {
        enabled: true,
        entries_per_user: 200,
        seats: 12,
        max_voice_seconds: 60,
        strong_percent: 30,
        ends_on: "2027-03-31",
        note: "trial",
      },
    });
  });

  it("accepts the starting values", () => {
    const r = validateBundleSettings(
      {
        ...good,
        entriesPerUser: AI_BUNDLE_DEFAULTS.entries_per_user,
        maxVoiceSeconds: AI_BUNDLE_DEFAULTS.max_voice_seconds,
        strongPercent: AI_BUNDLE_DEFAULTS.strong_percent,
      },
      NOW,
    );
    expect(r.ok).toBe(true);
  });

  it.each(["entriesPerUser", "maxVoiceSeconds", "strongPercent"])(
    "refuses a blank %s instead of saving 0",
    (key) => {
      for (const blank of ["", "  ", null, undefined]) {
        expect(errorsOf({ ...good, [key]: blank })).toHaveProperty(key);
      }
    },
  );

  it("treats blank users covered as all paid users, but not a missing or unreadable one", () => {
    for (const blank of [null, "", "  "]) {
      const r = validateBundleSettings({ ...good, seats: blank }, NOW);
      expect(r.ok && r.value.seats).toBeNull();
    }
    const { seats: _seats, ...withoutSeats } = good;
    expect(errorsOf(withoutSeats)).toHaveProperty("seats");
    expect(errorsOf({ ...good, seats: "ten" })).toHaveProperty("seats");
    expect(errorsOf({ ...good, seats: 0 })).toHaveProperty("seats");
  });

  it("keeps to the limits the database keeps to", () => {
    const edges: [string, number, number][] = [
      ["entriesPerUser", 0, 10000],
      ["maxVoiceSeconds", 5, 120],
      ["strongPercent", 0, 100],
    ];
    for (const [key, min, max] of edges) {
      expect(errorsOf({ ...good, [key]: min })).toEqual({});
      expect(errorsOf({ ...good, [key]: max })).toEqual({});
      expect(errorsOf({ ...good, [key]: max + 1 })).toHaveProperty(key);
      if (min > 0) expect(errorsOf({ ...good, [key]: min - 1 })).toHaveProperty(key);
    }
  });

  it("needs a real yes or no for the switch", () => {
    for (const bad of [undefined, null, "true", 1]) {
      expect(errorsOf({ ...good, enabled: bad })).toHaveProperty("enabled");
    }
  });

  it("needs a real date, not passed while the bundle is on", () => {
    expect(errorsOf({ ...good, endsOn: "2027-02-30" })).toHaveProperty("endsOn");
    expect(errorsOf({ ...good, endsOn: "31/03/2027" })).toHaveProperty("endsOn");
    expect(errorsOf({ ...good, endsOn: "2026-12-26" })).toHaveProperty("endsOn");
    expect(errorsOf({ ...good, endsOn: "2026-12-27" })).toEqual({});
    // Turning off a company whose date has passed must still be possible.
    expect(errorsOf({ ...good, enabled: false, endsOn: "2026-12-26" })).toEqual({});
  });

  it("does not let a request that leaves out the date or the note wipe them", () => {
    const { endsOn: _e, note: _n, ...rest } = good;
    expect(Object.keys(errorsOf(rest)).sort()).toEqual(["endsOn", "note"]);
  });

  it("refuses something that is not an object", () => {
    for (const bad of [null, undefined, "x", 5, []]) {
      expect(validateBundleSettings(bad, NOW).ok).toBe(false);
    }
  });
});

describe("validateBundlePack", () => {
  const ID = "77777777-7777-4777-8777-777777777777";
  const pack = { id: ID, entries: 500, month: "2026-12", note: "" };

  it("stores the first day of the month", () => {
    expect(validateBundlePack(pack, NOW)).toEqual({
      ok: true,
      value: { id: ID, month: "2026-12-01", entries: 500, note: null },
    });
    expect(validateBundlePack({ ...pack, month: "2027-01" }, NOW).ok).toBe(true);
  });

  it("allows only this month or the next", () => {
    for (const month of ["2026-11", "2027-02", "", undefined]) {
      expect(validateBundlePack({ ...pack, month }, NOW).ok).toBe(false);
    }
  });

  it("needs one entry or more", () => {
    for (const entries of ["", null, undefined, 0, -5, 1.5, "abc", 1_000_001]) {
      expect(validateBundlePack({ ...pack, entries }, NOW).ok).toBe(false);
    }
  });
});

describe("the id the browser gives a pack", () => {
  it("must be a uuid, and is stored in one spelling", () => {
    const pack = { entries: 5, month: "2026-12", note: null };
    for (const id of [undefined, null, "", "abc", 5]) {
      expect(validateBundlePack({ ...pack, id }, NOW).ok).toBe(false);
    }
    const r = validateBundlePack({ ...pack, id: "AAAAAAAA-7777-4777-8777-777777777777" }, NOW);
    expect(r.ok && r.value.id).toBe("aaaaaaaa-7777-4777-8777-777777777777");
  });
});

describe("readSettingsVersion", () => {
  it("keeps the text exactly, and tells no row from not sent", () => {
    expect(readSettingsVersion({ updatedAt: "2026-12-20T05:00:00.123456+00:00" })).toBe(
      "2026-12-20T05:00:00.123456+00:00",
    );
    expect(readSettingsVersion({ updatedAt: null })).toBeNull();
    for (const bad of [{}, { updatedAt: "" }, { updatedAt: 5 }, null, []]) {
      expect(readSettingsVersion(bad)).toBeUndefined();
    }
  });
});

describe("changedSettings", () => {
  const row = {
    enabled: true, entries_per_user: 150, seats: null, max_voice_seconds: 60,
    strong_percent: 30, ends_on: null, note: null,
  };

  it("finds only what is different", () => {
    expect(changedSettings(row, { ...row, seats: 5 })).toEqual({
      before: { seats: null },
      after: { seats: 5 },
    });
    expect(changedSettings(row, { ...row })).toBeNull();
  });

  it("records everything for a company set up for the first time", () => {
    expect(changedSettings(null, row)).toEqual({ before: null, after: row });
  });
});

describe("bundleState", () => {
  it("is on through the end date and ended the day after", () => {
    expect(bundleState(null, NOW)).toBe("off");
    expect(bundleState({ enabled: false, ends_on: null }, NOW)).toBe("off");
    expect(bundleState({ enabled: true, ends_on: null }, NOW)).toBe("on");
    expect(bundleState({ enabled: true, ends_on: "2026-12-27" }, NOW)).toBe("on");
    expect(bundleState({ enabled: true, ends_on: "2026-12-26" }, NOW)).toBe("ended");
  });
});

describe("sortBundleCompanies", () => {
  it("puts companies with the bundle first, then ones that had it, then the rest by name", () => {
    const s = (enabled: boolean, ends_on: string | null = null) => ({ enabled, ends_on });
    const rows = [
      { name: "Alpha", settings: null },
      { name: "Zeta", settings: s(true) },
      { name: "beta", settings: s(true) },
      { name: "Gone", settings: s(false) },
      { name: null, settings: null },
      { name: "Late", settings: s(true, "2026-12-01") },
    ];
    expect(sortBundleCompanies(rows, NOW).map((r) => r.name)).toEqual([
      "beta", "Zeta", "Gone", "Late", null, "Alpha",
    ]);
  });
});

describe("isAiBundleMissing", () => {
  it("is only about the settings table itself", () => {
    for (const message of [
      'relation "public.ai_bundle_accounts" does not exist',
      'relation "ai_bundle_accounts" does not exist',
      "Could not find the table 'public.ai_bundle_accounts' in the schema cache",
    ]) {
      expect(isAiBundleMissing({ message })).toBe(true);
    }
    for (const message of [
      "Could not find the table 'public.ai_bundle_packs' in the schema cache",
      "Could not find the function public.ai_bundle_admin_usage(p_month) in the schema cache",
      "permission denied for table ai_bundle_accounts",
      "Could not find the table 'public.accounts' in the schema cache",
    ]) {
      expect(isAiBundleMissing({ message })).toBe(false);
    }
    expect(isAiBundleMissing(null)).toBe(false);
  });

  it("is never said about a missing column", () => {
    for (const message of [
      "column ai_bundle_accounts.seats does not exist",
      'column "seats" of relation "ai_bundle_accounts" does not exist',
      "Could not find the 'seats' column of 'ai_bundle_accounts' in the schema cache",
    ]) {
      expect(isAiBundleMissing({ message })).toBe(false);
    }
  });
});

describe("isUuid", () => {
  it("keeps junk ids away from the database", () => {
    expect(isUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isUuid("abc")).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});
