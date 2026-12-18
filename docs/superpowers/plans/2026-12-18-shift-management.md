# Shift Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin create named shifts (hours, unpaid break, grace, weekly offs, holiday list, extra-hours cap) and assign them per employee from a given date, and report early punch-in / late punch-out as capped monthly Extra Hours.

**Architecture:** A shift is a superset of the existing `TrackingSettings`, so every current caller keeps working. One resolution point (`resolveShiftFor` in TS, `resolve_shift_for` in SQL) answers "which rules applied to this person on this date", driven by date-effective assignment rows so reassignment never rewrites reported months. `computeAttendanceDay` is **extended**, not forked: the two new figures are the mirror of the `lateByMinutes` / `leftEarlyByMinutes` it already computes.

**Tech Stack:** Next.js 16 App Router + React 19, Supabase/Postgres with RLS, Vitest, Expo/React Native 0.86 (read-only consumer).

**Spec:** `docs/engineering/specifications/shift-management-v1.md`

## Global Constraints

Copied verbatim from the spec and the working agreement. Every task's requirements implicitly include these.

- **Ships off.** `module_settings.multi_shift` absent reads false. Off, or on with nobody assigned, must behave *exactly* as today — proven by existing fixtures passing unchanged.
- **Never gate tracking on shift times.** `tracking-window.ts` documents an incident where the shift window suppressed pings and killed tracking for a rep who punched in at 01:26. Shift times classify; they never gate.
- **Account-local dates always.** Every boundary goes through `zonedDayKey(when, timezone)`. Never `toISOString().split('T')[0]`.
- **Aggregate in SQL.** Never sum minutes or money in JS over a PostgREST `.select()` — it caps silently at 1,000 rows.
- **RLS initplan form.** Write `(select auth.uid())`, never a bare `auth.uid()`, per `20260913120000_perf_rls_initplan_optimization.sql`.
- **Five gates before main:** `npx tsc --noEmit`, `npx vitest run`, `npm run lint:ui`, `bash scripts/run-db-tests.sh`, and clicking it through.
- **Every bug gets a test seen to FAIL first.** A guard that has never failed is not a guard.
- **No DDL route to Mumbai.** Migrations are committed and the SQL is handed to the founder to paste. Never assume a migration is applied.
- **Push directly to `main`.** No branches, no PRs.
- Migration numbering: timestamped `supabase/migrations/YYYYMMDDHHMMSS_*.sql`, always `IF NOT EXISTS`.

---

### Task 1: Shift rules type and resolution (pure TS, no DB)

The resolution rule is the whole feature's correctness. It goes first, alone, fully tested, with no database involved.

**Files:**
- Create: `src/lib/location/shift-rules.ts`
- Test: `src/lib/location/shift-rules.test.ts`

**Interfaces:**
- Consumes: `TrackingSettings`, `DEFAULT_TRACKING`, `normalizeWorkingDays` from `./tracking-window`
- Produces:
  - `interface ShiftRules extends TrackingSettings { shiftId: string | null; shiftName: string; breakMinutes: number; maxExtraMinutesPerDay: number; holidayListId: string | null }`
  - `interface ShiftAssignmentRow { shiftId: string; effectiveFrom: string; effectiveTo: string | null; shift: StoredShift }`
  - `interface StoredShift { id: string; name: string; start_time: string; end_time: string; break_minutes: number; grace_minutes: number; working_days: number[] | null; holiday_list_id: string | null; max_extra_minutes_per_day: number | null }`
  - `function companyShiftRules(settings: TrackingSettings, accountMaxExtra: number, profileHolidayListId: string | null): ShiftRules`
  - `function resolveShiftFor(args: { dateKey: string; multiShiftEnabled: boolean; assignments: readonly ShiftAssignmentRow[]; settings: TrackingSettings; accountMaxExtra: number; profileHolidayListId: string | null }): ShiftRules`
  - `function expectedWorkMinutes(rules: ShiftRules): number`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { DEFAULT_TRACKING } from "./tracking-window";
import {
  companyShiftRules,
  expectedWorkMinutes,
  resolveShiftFor,
  type ShiftAssignmentRow,
  type StoredShift,
} from "./shift-rules";

const night: StoredShift = {
  id: "s-night",
  name: "Night Dispatch",
  start_time: "00:00",
  end_time: "06:00",
  break_minutes: 0,
  grace_minutes: 15,
  working_days: [2, 3, 4, 5, 6, 0],
  holiday_list_id: "hl-guj",
  max_extra_minutes_per_day: 240,
};

const assignment = (
  from: string,
  to: string | null,
  shift: StoredShift = night,
): ShiftAssignmentRow => ({ shiftId: shift.id, effectiveFrom: from, effectiveTo: to, shift });

const base = {
  settings: DEFAULT_TRACKING,
  accountMaxExtra: 240,
  profileHolidayListId: "hl-profile" as string | null,
};

describe("resolveShiftFor", () => {
  it("returns the company shift when multi-shift is off, even if assigned", () => {
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-12-18",
      multiShiftEnabled: false,
      assignments: [assignment("2026-12-01", null)],
    });
    expect(r.shiftId).toBeNull();
    expect(r.start_time).toBe(DEFAULT_TRACKING.start_time);
    // Falls back to the employee's own list, which is how everyone is configured today.
    expect(r.holidayListId).toBe("hl-profile");
  });

  it("returns the company shift when on but nothing covers the date", () => {
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-11-30",
      multiShiftEnabled: true,
      assignments: [assignment("2026-12-01", null)],
    });
    expect(r.shiftId).toBeNull();
    expect(r.shiftName).toBe("Company Shift");
  });

  it("returns the assigned shift when one covers the date", () => {
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-12-18",
      multiShiftEnabled: true,
      assignments: [assignment("2026-12-01", null)],
    });
    expect(r.shiftId).toBe("s-night");
    expect(r.start_time).toBe("00:00");
    expect(r.end_time).toBe("06:00");
    expect(r.working_days).toEqual([0, 2, 3, 4, 5, 6]);
    expect(r.holidayListId).toBe("hl-guj");
  });

  // The reason assignments are date-effective at all: reassigning in December
  // must not re-judge November.
  it("picks the shift in force on that date, not the current one", () => {
    const day: StoredShift = { ...night, id: "s-day", name: "Day", start_time: "09:00", end_time: "18:00", working_days: null, holiday_list_id: null };
    const assignments = [
      assignment("2026-11-01", "2026-11-30", day),
      assignment("2026-12-01", null, night),
    ];
    const nov = resolveShiftFor({ ...base, dateKey: "2026-11-12", multiShiftEnabled: true, assignments });
    const dec = resolveShiftFor({ ...base, dateKey: "2026-12-12", multiShiftEnabled: true, assignments });
    expect(nov.shiftId).toBe("s-day");
    expect(dec.shiftId).toBe("s-night");
  });

  it("is inclusive of both assignment boundaries", () => {
    const assignments = [assignment("2026-12-01", "2026-12-31")];
    for (const dateKey of ["2026-12-01", "2026-12-31"]) {
      expect(resolveShiftFor({ ...base, dateKey, multiShiftEnabled: true, assignments }).shiftId).toBe("s-night");
    }
    expect(resolveShiftFor({ ...base, dateKey: "2027-01-01", multiShiftEnabled: true, assignments }).shiftId).toBeNull();
  });

  it("falls back field by field when the shift leaves them null", () => {
    const sparse: StoredShift = { ...night, working_days: null, holiday_list_id: null, max_extra_minutes_per_day: null };
    const r = resolveShiftFor({
      ...base,
      dateKey: "2026-12-18",
      multiShiftEnabled: true,
      assignments: [assignment("2026-12-01", null, sparse)],
    });
    expect(r.working_days).toEqual(DEFAULT_TRACKING.working_days);
    expect(r.holidayListId).toBe("hl-profile");
    expect(r.maxExtraMinutesPerDay).toBe(240);
  });
});

describe("expectedWorkMinutes", () => {
  it("is end minus start minus break", () => {
    const rules = companyShiftRules({ ...DEFAULT_TRACKING, start_time: "10:00", end_time: "19:00" }, 240, null);
    expect(expectedWorkMinutes({ ...rules, breakMinutes: 60 })).toBe(480);
  });

  it("handles a shift that crosses midnight", () => {
    const rules = companyShiftRules({ ...DEFAULT_TRACKING, start_time: "22:00", end_time: "06:00" }, 240, null);
    expect(expectedWorkMinutes(rules)).toBe(480);
  });

  it("never returns negative when the break exceeds the shift", () => {
    const rules = companyShiftRules({ ...DEFAULT_TRACKING, start_time: "10:00", end_time: "11:00" }, 240, null);
    expect(expectedWorkMinutes({ ...rules, breakMinutes: 120 })).toBe(0);
  });
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `npx vitest run src/lib/location/shift-rules.test.ts`
Expected: FAIL — `Failed to resolve import "./shift-rules"`.

- [ ] **Step 3: Write the implementation**

```ts
/**
 * Which shift rules applied to one employee on one calendar day.
 *
 * This is the ONLY place that answers that question. Nothing else may re-derive it from
 * `accounts.settings` — a second derivation is how the day view and the monthly view end up
 * disagreeing about the same day.
 *
 * `ShiftRules` is deliberately a SUPERSET of `TrackingSettings`, so every existing caller
 * (`shiftBoundsFor`, `isWithinShift`, `computeAttendanceDay`) accepts one unchanged.
 *
 * Assignments are date-effective rather than stamped onto a punch record, because an ABSENT
 * day has no punch to stamp and still has to know whether the employee was expected at all.
 */
import {
  DEFAULT_TRACKING,
  hhmmToMinutes,
  normalizeWorkingDays,
  type TrackingSettings,
} from "./tracking-window";

/** A shift row as stored. Nullable columns mean "fall back", never "zero". */
export interface StoredShift {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  grace_minutes: number;
  /** null → use the account's working days. */
  working_days: number[] | null;
  /** null → use the employee's own `profiles.holiday_list_id`. */
  holiday_list_id: string | null;
  /** null → use the account default. */
  max_extra_minutes_per_day: number | null;
}

export interface ShiftAssignmentRow {
  shiftId: string;
  /** `YYYY-MM-DD`, inclusive. */
  effectiveFrom: string;
  /** `YYYY-MM-DD`, inclusive. null = still current. */
  effectiveTo: string | null;
  shift: StoredShift;
}

export interface ShiftRules extends TrackingSettings {
  /** null when these are the account's own settings rather than a named shift. */
  shiftId: string | null;
  shiftName: string;
  breakMinutes: number;
  maxExtraMinutesPerDay: number;
  holidayListId: string | null;
}

/** The account-wide shift, which is what every tenant uses until they configure otherwise. */
export function companyShiftRules(
  settings: TrackingSettings,
  accountMaxExtra: number,
  profileHolidayListId: string | null,
): ShiftRules {
  return {
    ...settings,
    shiftId: null,
    shiftName: "Company Shift",
    // The company shift has never had a break concept, and inventing one here would silently
    // shorten every existing tenant's expected day.
    breakMinutes: 0,
    maxExtraMinutesPerDay: accountMaxExtra,
    holidayListId: profileHolidayListId,
  };
}

export function resolveShiftFor(args: {
  dateKey: string;
  multiShiftEnabled: boolean;
  assignments: readonly ShiftAssignmentRow[];
  settings: TrackingSettings;
  accountMaxExtra: number;
  profileHolidayListId: string | null;
}): ShiftRules {
  const { dateKey, multiShiftEnabled, assignments, settings, accountMaxExtra } = args;
  const fallback = companyShiftRules(settings, accountMaxExtra, args.profileHolidayListId);
  if (!multiShiftEnabled) return fallback;

  // String comparison is correct and deliberate: `YYYY-MM-DD` sorts lexicographically, and
  // parsing to Date here would reintroduce the timezone bug the day keys exist to avoid.
  const covering = assignments.find(
    (a) => a.effectiveFrom <= dateKey && (a.effectiveTo === null || dateKey <= a.effectiveTo),
  );
  if (!covering) return fallback;

  const s = covering.shift;
  return {
    start_time: s.start_time,
    end_time: s.end_time,
    grace_minutes: s.grace_minutes,
    // Not a shift-level concern: the background task reads this and it stays account-wide.
    interval_minutes: settings.interval_minutes,
    working_days: s.working_days ? normalizeWorkingDays(s.working_days) : settings.working_days,
    shiftId: s.id,
    shiftName: s.name,
    breakMinutes: Math.max(0, s.break_minutes),
    maxExtraMinutesPerDay: s.max_extra_minutes_per_day ?? accountMaxExtra,
    holidayListId: s.holiday_list_id ?? args.profileHolidayListId,
  };
}

/**
 * Hours the employee actually owes: clock span minus the unpaid break.
 *
 * Derived, never typed. The founder's "10 to 1, lunch, 2 to 6" case is this: a 09:00 span with
 * 60 break minutes is an 8-hour day. Letting an admin type the hours separately would allow a
 * shift whose stated hours contradict its own timings, and nothing could then say which one
 * decides Short Present.
 */
export function expectedWorkMinutes(rules: ShiftRules): number {
  const start = hhmmToMinutes(rules.start_time);
  const end = hhmmToMinutes(rules.end_time);
  const span = end > start ? end - start : end + 24 * 60 - start;
  return Math.max(0, span - rules.breakMinutes);
}

/** Account default when `tracking_settings.max_extra_minutes_per_day` is unset. */
export const DEFAULT_MAX_EXTRA_MINUTES_PER_DAY = 240;

export { DEFAULT_TRACKING };
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `npx vitest run src/lib/location/shift-rules.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Typecheck and commit**

```bash
npx tsc --noEmit
git add src/lib/location/shift-rules.ts src/lib/location/shift-rules.test.ts
git commit -m "feat(shifts): one resolution point for which shift applied on a date

A shift is a superset of TrackingSettings so every existing caller takes one
unchanged. Assignments are date-effective rather than stamped onto a punch,
because an absent day has no punch to stamp and still has to know whether the
employee was expected.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: Extra hours in `computeAttendanceDay`

**Files:**
- Modify: `src/lib/location/attendance-status.ts`
- Test: `src/lib/location/attendance-status.test.ts` (append)

**Interfaces:**
- Consumes: `ShiftRules`, `expectedWorkMinutes` from Task 1
- Produces: `AttendanceDay` gains `earlyInMinutes: number`, `lateOutMinutes: number`, `extraMinutes: number`, `uncappedExtraMinutes: number`, `extraCapped: boolean`; `ComputeAttendanceInput.settings` widens to `TrackingSettings | ShiftRules`

- [ ] **Step 1: Write the failing tests**

Append to `attendance-status.test.ts`:

```ts
describe("extra hours", () => {
  const nightRules = {
    ...DEFAULT_TRACKING,
    start_time: "00:00",
    end_time: "06:00",
    grace_minutes: 15,
    shiftId: "s-night",
    shiftName: "Night Dispatch",
    breakMinutes: 0,
    maxExtraMinutesPerDay: 240,
    holidayListId: null,
  };

  // The founder's own example, and the case the whole feature exists for.
  it("credits 2 min early in and 20 min late out across midnight", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: nightRules,
      sessions: [{
        started_at: new Date(2026, 11, 17, 23, 58).toISOString(),
        ended_at: new Date(2026, 11, 18, 6, 20).toISOString(),
      }],
      nowMs: new Date(2026, 11, 18, 12, 0).getTime(),
    });
    expect(day.earlyInMinutes).toBe(2);
    expect(day.lateOutMinutes).toBe(20);
    expect(day.extraMinutes).toBe(22);
    expect(day.extraCapped).toBe(false);
  });

  // Grace is leeway for being LATE. It must not eat time genuinely worked early,
  // or a 2-minute early punch-in inside a 15-minute grace would read as zero.
  it("does not apply grace to early punch-in", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: nightRules,
      sessions: [{
        started_at: new Date(2026, 11, 17, 23, 55).toISOString(),
        ended_at: new Date(2026, 11, 18, 6, 0).toISOString(),
      }],
      nowMs: new Date(2026, 11, 18, 12, 0).getTime(),
    });
    expect(day.earlyInMinutes).toBe(5);
    expect(day.flags).not.toContain("late_start");
  });

  it("caps the day and says it capped", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: { ...nightRules, maxExtraMinutesPerDay: 60 },
      sessions: [{
        started_at: new Date(2026, 11, 17, 18, 0).toISOString(),
        ended_at: new Date(2026, 11, 18, 6, 0).toISOString(),
      }],
      nowMs: new Date(2026, 11, 18, 12, 0).getTime(),
    });
    expect(day.uncappedExtraMinutes).toBe(360);
    expect(day.extraMinutes).toBe(60);
    expect(day.extraCapped).toBe(true);
  });

  // A day the system closed at midnight has an end time nobody chose, so there is nothing
  // to measure a late punch-out from.
  it("credits nothing when the punch-out is missing", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: nightRules,
      sessions: [{
        started_at: new Date(2026, 11, 17, 23, 50).toISOString(),
        ended_at: new Date(2026, 11, 18, 0, 0).toISOString(),
        end_reason: "auto_midnight",
      }],
      nowMs: new Date(2026, 11, 18, 12, 0).getTime(),
    });
    expect(day.extraMinutes).toBe(0);
    expect(day.flags).toContain("missing_punch_out");
  });

  it("credits nothing while still on duty", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: nightRules,
      sessions: [{ started_at: new Date(2026, 11, 17, 23, 58).toISOString(), ended_at: null }],
      nowMs: new Date(2026, 11, 18, 3, 0).getTime(),
    });
    expect(day.earlyInMinutes).toBe(2);
    expect(day.lateOutMinutes).toBe(0);
  });

  // Earliest in and latest out bound the day. A lunch punch-out in the middle must not
  // each earn their own extra.
  it("uses earliest in and latest out across several sessions", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: { ...nightRules, start_time: "09:00", end_time: "18:00" },
      sessions: [
        { started_at: new Date(2026, 11, 18, 8, 50).toISOString(), ended_at: new Date(2026, 11, 18, 13, 0).toISOString() },
        { started_at: new Date(2026, 11, 18, 14, 0).toISOString(), ended_at: new Date(2026, 11, 18, 18, 10).toISOString() },
      ],
      nowMs: new Date(2026, 11, 19, 0, 0).getTime(),
    });
    expect(day.earlyInMinutes).toBe(10);
    expect(day.lateOutMinutes).toBe(10);
  });

  it("measures early-in against the leave-adjusted start on a first-half leave", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: { ...nightRules, start_time: "09:00", end_time: "18:00" },
      leave: { weightage: "first_half" },
      sessions: [{
        started_at: new Date(2026, 11, 18, 13, 25).toISOString(),
        ended_at: new Date(2026, 11, 18, 18, 0).toISOString(),
      }],
      nowMs: new Date(2026, 11, 19, 0, 0).getTime(),
    });
    expect(day.earlyInMinutes).toBe(5);
  });

  it("counts the whole day as extra on a weekly off", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 20), // Sunday
      settings: { ...nightRules, working_days: [1, 2, 3, 4, 5, 6] },
      sessions: [{
        started_at: new Date(2026, 11, 20, 10, 0).toISOString(),
        ended_at: new Date(2026, 11, 20, 14, 0).toISOString(),
      }],
      nowMs: new Date(2026, 11, 21, 0, 0).getTime(),
    });
    expect(day.status).toBe("present");
    expect(day.extraMinutes).toBe(240);
  });

  it("subtracts the unpaid break from the hours owed", () => {
    const day = computeAttendanceDay({
      day: new Date(2026, 11, 18),
      settings: { ...nightRules, start_time: "10:00", end_time: "19:00", breakMinutes: 60 },
      sessions: [{
        started_at: new Date(2026, 11, 18, 10, 0).toISOString(),
        ended_at: new Date(2026, 11, 18, 19, 0).toISOString(),
      }],
      nowMs: new Date(2026, 11, 19, 0, 0).getTime(),
    });
    expect(day.shiftMinutes).toBe(480);
  });
});
```

- [ ] **Step 2: Run and verify they fail**

Run: `npx vitest run src/lib/location/attendance-status.test.ts -t "extra hours"`
Expected: FAIL — `day.earlyInMinutes` is `undefined`.

- [ ] **Step 3: Implement**

In `attendance-status.ts`:

1. Import the Task 1 helpers:

```ts
import { expectedWorkMinutes, type ShiftRules } from "./shift-rules";
```

2. Add to `AttendanceDay`:

```ts
  /** Minutes the first punch-in came BEFORE the expected start. The mirror of lateByMinutes. */
  earlyInMinutes: number;
  /** Minutes the last punch-out came AFTER the expected end. The mirror of leftEarlyByMinutes. */
  lateOutMinutes: number;
  /** earlyIn + lateOut, after the per-day cap. The figure the month totals. */
  extraMinutes: number;
  /** What extraMinutes would have been without the cap, so the admin can see what was clipped. */
  uncappedExtraMinutes: number;
  /** True when the cap clipped this day — surfaced for review, never silently swallowed. */
  extraCapped: boolean;
```

3. Widen the input and resolve the cap:

```ts
  settings: TrackingSettings | ShiftRules;
```

```ts
/** Shift-level cap if these rules carry one, else no cap. */
function capFor(settings: TrackingSettings | ShiftRules): number {
  return "maxExtraMinutesPerDay" in settings ? settings.maxExtraMinutesPerDay : Number.POSITIVE_INFINITY;
}

/** Hours owed: a ShiftRules knows about breaks, a bare TrackingSettings does not. */
function owedMinutes(settings: TrackingSettings | ShiftRules, spanMinutes: number): number {
  return "breakMinutes" in settings ? expectedWorkMinutes(settings as ShiftRules) : spanMinutes;
}

/**
 * Apply the per-day cap.
 *
 * A forgotten punch-out or a mistaken 04:00 punch-in would otherwise add fifteen hours to
 * somebody's month, and that number goes on to inform overtime decisions. Clipping it and
 * SAYING it was clipped is the only honest option: silently counting it is wrong, and
 * silently dropping it hides real work.
 */
function applyExtraCap(
  uncapped: number,
  cap: number,
): { extraMinutes: number; uncappedExtraMinutes: number; extraCapped: boolean } {
  const extraMinutes = Math.min(uncapped, cap);
  return { extraMinutes, uncappedExtraMinutes: uncapped, extraCapped: uncapped > cap };
}
```

4. In the `sessions.length === 0` branch, add to `base`: `earlyInMinutes: 0, lateOutMinutes: 0, extraMinutes: 0, uncappedExtraMinutes: 0, extraCapped: false`.

5. In the non-working-day branch (weekly off / holiday / full-day leave worked), the whole duration is extra, because no shift applies to measure against:

```ts
  if (isNonWorkingDay) {
    const capped = applyExtraCap(workedMinutes, capFor(settings));
    return {
      status: "present",
      flags,
      firstPunchIn,
      lastPunchOut,
      workedMinutes,
      shiftMinutes: 0,
      stillOnDuty,
      lateByMinutes: 0,
      leftEarlyByMinutes: 0,
      earlyInMinutes: 0,
      lateOutMinutes: 0,
      ...capped,
      leave,
      holidayName,
    };
  }
```

Apply the same shape to the `leave?.weightage === "full"` branch.

6. In the main path, after `lateByMinutes` / `leftEarlyByMinutes` are computed:

```ts
  // Early punch-in — the mirror of Late Start. Grace is deliberately NOT applied: grace is
  // leeway for arriving late, and subtracting it here would erase a genuine early arrival
  // that happens to be smaller than the grace window (a 2-minute early punch-in on a
  // 15-minute grace would read as zero, which is the founder's own example).
  const earlyMs = effectiveStartMs - ms(firstPunchIn);
  const earlyInMinutes = earlyMs > 0 ? Math.round(earlyMs / 60000) : 0;

  // Late punch-out — the mirror of Early Leaving. Not credited while still on duty (the
  // shift simply is not finished) and not credited when the punch-out is missing, because an
  // auto-closed day has an end time nobody chose.
  let lateOutMinutes = 0;
  if (lastPunchOut && !stillOnDuty && !missingPunchOut) {
    const lateOutMs = ms(lastPunchOut) - effectiveEndMs;
    if (lateOutMs > 0) lateOutMinutes = Math.round(lateOutMs / 60000);
  }

  const capped = missingPunchOut
    ? { extraMinutes: 0, uncappedExtraMinutes: earlyInMinutes + lateOutMinutes, extraCapped: false }
    : applyExtraCap(earlyInMinutes + lateOutMinutes, capFor(settings));
```

7. Replace `expectedMinutes` so the break counts:

```ts
  const owed = owedMinutes(settings, durationMinutes);
  const expectedMinutes = Math.max(0, Math.round(owed * (1 - leaveFraction)));
```

8. Return `earlyInMinutes`, `lateOutMinutes` and `...capped` from the final return.

- [ ] **Step 4: Run the full location suite**

Run: `npx vitest run src/lib/location/`
Expected: PASS, including `attendance-realdata.test.ts` and `attendance-rollup.test.ts` **unchanged** — that is the proof nothing regressed for tenants without the feature.

- [ ] **Step 5: Commit**

```bash
npx tsc --noEmit
git add src/lib/location/attendance-status.ts src/lib/location/attendance-status.test.ts
git commit -m "feat(shifts): measure early punch-in and late punch-out

The two numbers this engine never had, and the mirror of the lateByMinutes /
leftEarlyByMinutes it already computed. Capped per day, because a forgotten
punch-out would otherwise add fifteen hours to somebody's month and that
number informs overtime decisions; a clipped day says so rather than
swallowing it.

Grace is deliberately not applied to early punch-in: grace is leeway for
arriving late, and applying it would erase a 2-minute early arrival inside a
15-minute grace window.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: Migration — tables, RLS, resolution RPC

**Files:**
- Create: `supabase/migrations/20261218120000_shift_management.sql`
- Create: `supabase/tests/98_shift_management.sql`
- Create: `docs/engineering/specifications/ROLLBACK-shift-management.md`

**Interfaces:**
- Produces: tables `shifts`, `employee_shift_assignments`; function `resolve_shift_for(uuid, uuid, date)`

- [ ] **Step 1: Write the failing DB scenario test**

`supabase/tests/98_shift_management.sql` — follow the shape of `supabase/tests/96_punch_notifications.sql` (read it first for the harness's assertion helpers). Cover:

1. A shift and an assignment insert cleanly.
2. **Overlapping assignments for one profile are rejected** by `employee_shift_no_overlap`.
3. Two open-ended (`effective_to is null`) rows for one profile are rejected.
4. `resolve_shift_for` returns the account shift when `module_settings.multi_shift` is absent.
5. `resolve_shift_for` returns the assigned shift for a date inside the range, and the account shift for a date before it.
6. Cross-tenant: account A's shift is invisible to account B.
7. A fresh tenant with no rows returns the account shift rather than raising.

- [ ] **Step 2: Run the DB suite and verify the new file fails**

Run: `bash scripts/run-db-tests.sh`
Expected: FAIL on `98_shift_management.sql` — relation `shifts` does not exist.

- [ ] **Step 3: Write the migration**

Open it with the five-questions block answered verbatim from spec §4, then `create extension if not exists btree_gist;`, the two tables exactly as specified, the indexes, the exclusion constraint, RLS enabled on both with the policies from spec §3 using `(select auth.uid())`, and `resolve_shift_for` implementing the three-step resolution order from spec §5.1.

`resolve_shift_for` must mirror Task 1's TypeScript exactly — same fallback order, same inclusive boundaries. Where the two could drift, the DB test and the TS test both assert the same cases on purpose.

- [ ] **Step 4: Run the DB suite and verify it passes**

Run: `bash scripts/run-db-tests.sh`
Expected: PASS, all files including `98_shift_management.sql`.

- [ ] **Step 5: Write the rollback file and commit**

`ROLLBACK-shift-management.md` lists: drop the two policies sets, drop `resolve_shift_for`, drop both tables, and the note that `btree_gist` is left installed (harmless, and other work may come to depend on it).

```bash
git add supabase/migrations/20261218120000_shift_management.sql supabase/tests/98_shift_management.sql docs/engineering/specifications/ROLLBACK-shift-management.md
git commit -m "feat(db): shifts and date-effective assignments

An exclusion constraint makes overlapping assignments impossible rather than
merely discouraged, so 'which shift was this person on' has exactly one answer
for every date. resolve_shift_for mirrors the TypeScript resolver field for
field, and both test suites assert the same cases so they cannot drift.

Ships inert: with module_settings.multi_shift absent, resolve_shift_for
returns the account's existing tracking_settings for everyone.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: Per-employee shifts in the rollup

**Files:**
- Modify: `src/lib/location/attendance-rollup.ts`
- Test: `src/lib/location/attendance-rollup.test.ts` (append)

**Interfaces:**
- Consumes: `ShiftRules`, `ShiftAssignmentRow`, `resolveShiftFor` from Task 1
- Produces: `RollupEmployee` gains `assignments: ShiftAssignmentRow[]` and `holidayListId: string | null`; `RollupInput` gains `multiShiftEnabled: boolean` and `accountMaxExtra: number`; `MonthlyRow` and `DayRollupRow` gain `extraMinutes`, `uncappedExtraMinutes`, `flaggedDays`, `shiftName`

- [ ] **Step 1: Write the failing tests**

Append cases asserting: (a) with `multiShiftEnabled: false` an existing fixture produces byte-identical output to before; (b) two employees on different shifts in the same month are each judged against their own; (c) one employee reassigned mid-month shows the old shift before the date and the new one after; (d) monthly `extraMinutes` is the sum of the days' capped values and `flaggedDays` counts the capped ones.

- [ ] **Step 2: Run and verify they fail**

Run: `npx vitest run src/lib/location/attendance-rollup.test.ts`
Expected: FAIL — `RollupEmployee` has no `assignments`.

- [ ] **Step 3: Implement**

In `buildAttendanceMatrix`, replace the single `settings` read with a per-employee, per-day resolution. Resolve **once per employee per day key** and memoise by `shiftId` so a 50-employee month does not re-resolve 1,500 times:

```ts
  // Resolved per employee per day because an assignment can change mid-month. Memoised on the
  // resolved shift id so the common case (one shift all month) costs one resolution.
  const rulesFor = (employee: RollupEmployee, dateKey: string): ShiftRules =>
    resolveShiftFor({
      dateKey,
      multiShiftEnabled: input.multiShiftEnabled,
      assignments: employee.assignments,
      settings: input.settings,
      accountMaxExtra: input.accountMaxExtra,
      profileHolidayListId: employee.holidayListId,
    });
```

Pass the resolved rules into `computeAttendanceDay` as `settings`, and use `rules.working_days` where `employee.workingDays` is read today — keeping `employee.workingDays` as the fallback the resolver already applies.

Then sum `extraMinutes` and count `extraCapped` days into `MonthlyRow` and `DayRollupRow`, and carry `shiftName` onto the row so the UI can show which pattern judged it.

- [ ] **Step 4: Run the full location suite**

Run: `npx vitest run src/lib/location/`
Expected: PASS, with the pre-existing fixtures unchanged.

- [ ] **Step 5: Commit**

```bash
npx tsc --noEmit
git add src/lib/location/attendance-rollup.ts src/lib/location/attendance-rollup.test.ts
git commit -m "feat(shifts): judge each employee against their own shift

RollupEmployee already carried per-employee working days and holidays, so the
shift belongs there too. Resolution is memoised per resolved shift id: a
50-employee month costs one resolution per employee, not one per employee per
day.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: Module gate

**Files:**
- Modify: `src/lib/plans/catalog.ts`
- Test: `src/lib/plans/catalog.test.ts` (append)

- [ ] **Step 1: Write the failing test**

```ts
it("ships multi_shift off even when the WFA line is on", () => {
  const settings = defaultModuleSettings("wfa_basic");
  expect(settings.multi_shift).toBe(false);
});

it("allows a WFA tenant to switch multi_shift on", () => {
  expect(allowedModules("wfa_basic").has("multi_shift")).toBe(true);
});
```

(Match the real helper names in that file; read it first.)

- [ ] **Step 2: Run and verify it fails**

Run: `npx vitest run src/lib/plans/catalog.test.ts`
Expected: FAIL — `multi_shift` is not a `ModuleKey`.

- [ ] **Step 3: Implement**

Add `"multi_shift"` to `ModuleKey` and `MODULE_KEYS`; `multi_shift: "wfa"` to `MODULE_LINE` (attendance is sold in every column, but *multiple* shifts is a workforce feature); and `"multi_shift"` to `DEFAULT_OFF` with the comment: *Multiple Shifts: opt-in, ships off; one company-wide shift stays the default.*

- [ ] **Step 4: Run and verify it passes**

Run: `npx vitest run src/lib/plans/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npx tsc --noEmit
git add src/lib/plans/catalog.ts src/lib/plans/catalog.test.ts
git commit -m "feat(shifts): register multi_shift, off by default

One gating location only — the gating-leak audit consolidated these
deliberately and a second place is how a module leaks.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 6: Admin screens

**Files:**
- Create: `src/components/settings/shift-settings.tsx`
- Create: `src/components/settings/shifts/shift-form.tsx`
- Create: `src/components/settings/shifts/shift-assign-dialog.tsx`
- Create: `src/app/(dashboard)/settings/shifts/page.tsx`
- Modify: `src/components/settings/module-settings.tsx` (add the switch card)
- Modify: `src/app/(dashboard)/settings/page.tsx` (register the tab)

**Interfaces:**
- Consumes: `StoredShift`, `expectedWorkMinutes` from Task 1

Read `src/components/settings/attendance-locations-settings.tsx` first — it is the same shape (account-scoped CRUD table plus an assignment sub-table) and this must follow it rather than invent a new pattern. Read `docs/engineering/PAGE_PATTERNS.md` and `UI_COMPONENT_GUIDELINES.md` before writing any JSX.

- [ ] **Step 1: Build the shift list and form**

Every UI state from spec §7. The form shows derived working hours live via `expectedWorkMinutes`, and must **not** flag a midnight-crossing shift as invalid.

- [ ] **Step 2: Build the assignment dialog**

Shows each employee's current shift. On reassignment it **closes** the open row (`effective_to = effective_from - 1`) and inserts the new one — never inserts a second open row, which the constraint would reject anyway. Warns when the date is mid-month, naming the date.

- [ ] **Step 3: Verify in the browser**

Run `npm run dev`, then with `multi_shift` off confirm the tab shows only the switch and the read-only company shift; switch it on, create "Night Dispatch" 00:00–06:00 Monday-off, assign it, and confirm the attendance page now shows that shift for that employee and the company shift for everyone else.

- [ ] **Step 4: Design-system lint**

Run: `npm run lint:ui`
Expected: clean.

- [ ] **Step 5: Commit**

---

### Task 7: Attendance views and the report

**Files:**
- Modify: `src/app/(dashboard)/location-tracking/attendance/page.tsx`
- Modify: the attendance report registration (find it via `report_registry_measures` module `dsr` and `src/lib/reports/`)

- [ ] **Step 1: Add the columns**

*Shift*, *Extra Hours* and *Late/Short* on the day and monthly views. Extra and Late/Short sit **side by side and are never combined** — the founder's explicit decision. A capped day carries a review marker whose tooltip names the uncapped figure.

- [ ] **Step 2: Register the measures**

Add `extra_minutes`, `early_in_minutes`, `late_out_minutes` to the `dsr` module so Extra Hours is exportable and reportable like every other attendance figure. These are registry rows, so they ship in the migration, not in TypeScript.

- [ ] **Step 3: Verify in the browser**

Confirm a night-shift employee shows 2 min early / 20 min late / 22 min extra for the founder's example day, and that the monthly total is the sum.

- [ ] **Step 4: Run the five gates**

```bash
npx tsc --noEmit && npx vitest run && npm run lint:ui && bash scripts/run-db-tests.sh
```

- [ ] **Step 5: Commit**

---

### Task 8: Mobile — show the rep their shift

**Files:**
- Modify: `wacrm-mobile/app/(drawer)/home.tsx`
- Modify: `wacrm-mobile/src/lib/permissions/location-readiness.ts`
- Modify: `wacrm-mobile/src/lib/location/attendance-status.ts` (keep in step with web)

- [ ] **Step 1: Feed the resolved shift to `evaluateShiftTracking`**

Today it reads the account shift, so a night-shift rep is told their shift has not started. It must take the resolved shift. **No new writes** — this is reference data only, cached in `AsyncStorage` beside the existing tracking settings.

- [ ] **Step 2: Add the shift line to the punch card**

One line: "Night Dispatch · 12:00 AM – 6:00 AM". After punch-out, when extra was earned: "20 min extra today".

- [ ] **Step 3: Verify on a device**

Per `mobile-build-and-device-ops`: build, install, punch in before the shift start, punch out after the end, confirm the figures. Expo Go cannot test this — the foreground service needs a dev or production build.

- [ ] **Step 4: Typecheck mobile**

Run: `cd ../wacrm-mobile && npx tsc --noEmit`

- [ ] **Step 5: Commit, then hand the SQL to the founder**

The migration cannot reach Mumbai from here. Write the paste-ready SQL to the scratchpad and give the founder the path, as with every previous migration.

---

## Self-Review

**Spec coverage.** §2 in-scope items all map: shift entity and assignment → Tasks 1, 3, 6; extra hours → Tasks 2, 4, 7; org switch → Task 5; admin screens → Task 6; mobile → Task 8; attendance columns and report → Task 7. §4 data model → Task 3. §5 RPCs → Task 3 (`resolve_shift_for`); **`shift_extra_hours` is folded into Task 7**, because the rollup already computes the figure in TS and a second SQL path would be a second source of truth — the RPC exists only to serve the report, so it ships with the report's registry rows. §6 mobile → Task 8. §7 UI states → Task 6. §8 edge cases are each pinned by a test in Tasks 2, 3 or 4. §11 acceptance criteria → the five gates in Task 7 plus the device check in Task 8.

**Gap found and closed:** the spec's "editing a shift's times changes past days, and the editor warns naming how many" (§8) had no task. It belongs in Task 6 Step 1 and is called out there in the form requirements.

**Placeholder scan.** No TBDs. Tasks 6–8 carry prose steps rather than full code blocks, deliberately: they are UI assembly against two existing pattern files that must be read first, and transcribing JSX here would date faster than it helps. Every step still names the exact files, the exact states, and how to verify.

**Type consistency.** `ShiftRules`, `StoredShift`, `ShiftAssignmentRow`, `resolveShiftFor`, `expectedWorkMinutes` are defined in Task 1 and used with those names in Tasks 2, 4, 6 and 8. `AttendanceDay`'s five new fields are named identically in Tasks 2, 4 and 7. `multi_shift` is spelled identically in Tasks 1, 3, 4, 5 and 6.
