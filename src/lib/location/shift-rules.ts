/**
 * Which shift rules applied to one employee on one calendar day.
 *
 * This is the ONLY place that answers that question. Nothing else may re-derive it from
 * `accounts.settings` — a second derivation is how the day view and the monthly view end up
 * disagreeing about the same day, and the SQL twin (`resolve_shift_for`) is deliberately a
 * field-for-field mirror of this file so the two cannot drift.
 *
 * `ShiftRules` is deliberately a SUPERSET of `TrackingSettings`, so every existing caller
 * (`shiftBoundsFor`, `isWithinShift`, `computeAttendanceDay`) accepts one unchanged.
 *
 * Assignments are date-effective rather than stamped onto a punch record, because an ABSENT
 * day has no punch to stamp and still has to know whether the employee was expected at all.
 * That is also what freezes history: moving somebody to a night shift in December must not
 * re-judge the November their manager already reviewed.
 *
 * As everywhere in this module, shift times CLASSIFY and never gate. See the incident note at
 * the top of `tracking-window.ts`.
 */
import {
  DEFAULT_TRACKING,
  hhmmToMinutes,
  normalizeWorkingDays,
  type TrackingSettings,
} from "./tracking-window";

/** Account default when `tracking_settings.max_extra_minutes_per_day` is unset. */
export const DEFAULT_MAX_EXTRA_MINUTES_PER_DAY = 240;

/**
 * A shift row as stored.
 *
 * A null in any of the three optional columns means "fall back", never "zero" — a shift that
 * leaves `working_days` blank inherits the company week rather than declaring a zero-day one.
 */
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
    // shorten every existing tenant's expected day and push them towards Short Present.
    breakMinutes: 0,
    maxExtraMinutesPerDay: accountMaxExtra,
    holidayListId: profileHolidayListId,
  };
}

export function resolveShiftFor(args: {
  dateKey: string;
  multiShiftEnabled: boolean;
  assignments: readonly ShiftAssignmentRow[];
  /**
   * The fallback rules when no shift applies.
   *
   * Callers that know the employee pass the EMPLOYEE's effective settings here, not the raw
   * account ones — `working_days` in particular, because weekly offs were already per-employee
   * before shifts existed (they come from the holiday list assigned to the person; see
   * `resolveEmployeeCalendars` and the note in attendance-rollup.ts). The attendance page
   * already builds exactly that object. Passing the bare account settings instead would quietly
   * undo a per-person weekly off the moment an admin left a shift's days blank.
   */
  settings: TrackingSettings;
  accountMaxExtra: number;
  profileHolidayListId: string | null;
}): ShiftRules {
  const { dateKey, multiShiftEnabled, assignments, settings, accountMaxExtra } = args;
  const fallback = companyShiftRules(settings, accountMaxExtra, args.profileHolidayListId);

  // Two of the three resolution branches land here, and both are ordinary: a tenant who has
  // not switched the feature on, and an employee nobody has assigned yet. Neither is an error.
  if (!multiShiftEnabled) return fallback;

  // String comparison is correct and deliberate: `YYYY-MM-DD` sorts lexicographically, and
  // parsing to Date here would reintroduce the very timezone bug that day keys exist to avoid
  // (see `zonedDayKey` in attendance-rollup.ts). Both bounds are inclusive.
  const covering = assignments.find(
    (a) => a.effectiveFrom <= dateKey && (a.effectiveTo === null || dateKey <= a.effectiveTo),
  );
  if (!covering) return fallback;

  const s = covering.shift;
  return {
    start_time: s.start_time,
    end_time: s.end_time,
    grace_minutes: s.grace_minutes,
    // Not a shift-level concern: the mobile background task reads this to decide how often to
    // record a location, which has nothing to do with which shift somebody is on.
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
 * Derived, never typed. The founder's "10 to 1, lunch, 2 to 6" case is exactly this — a 9-hour
 * span with 60 break minutes is an 8-hour day. Letting an admin type the hours separately
 * would allow a shift whose stated hours contradict its own timings, and nothing could then
 * say which of the two decides Short Present.
 *
 * Research note (greytHR, Zoho People, 2026-12-18): a genuine split shift is a different
 * feature — greytHR caps it at two sessions with a mandatory two-hour gap, which is why a
 * one-hour lunch is modelled here as a break rather than as two shifts.
 */
export function expectedWorkMinutes(rules: ShiftRules): number {
  const start = hhmmToMinutes(rules.start_time);
  const end = hhmmToMinutes(rules.end_time);
  // A night shift wraps past midnight, so the end is on the next day.
  const span = end > start ? end - start : end + 24 * 60 - start;
  return Math.max(0, span - rules.breakMinutes);
}

export { DEFAULT_TRACKING };
