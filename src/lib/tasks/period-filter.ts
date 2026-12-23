import {
  DEFAULT_ACCOUNT_TIMEZONE,
  accountDayKey,
  dayKeyWeekday,
  shiftDayKey,
} from "@/lib/dashboard/date-utils";

export type TaskPeriod =
  | "All"
  | "Overdue"
  | "Today"
  | "Tomorrow"
  | "This Week"
  | "This Month"
  | "Custom Range";

/**
 * My Activity opens on today rather than on everything, so a rep with four
 * hundred finished tasks behind them sees the handful that matter now.
 */
export const DEFAULT_PERIOD: TaskPeriod = "Today";

/**
 * Which calendar day a due date names.
 *
 * `tasks.due_date` is a Postgres `date`, so PostgREST hands it over as the bare
 * day — "2026-12-24" — with no instant and no zone in it. This used to be fed
 * to `new Date()`, which reads a bare day as UTC midnight, and then compared
 * against the BROWSER's clock by date-fns `isToday`. Those two bases only agree
 * east of UTC: for a viewer in London or New York, every task read a day early.
 *
 * So the day is taken literally when the value already is a day, and resolved
 * in the ACCOUNT's zone only when it carries a real time.
 */
function dueDay(dueDate: string, timezone: string): string | null {
  const bare = /^\d{4}-\d{2}-\d{2}$/.exec(dueDate.trim());
  if (bare) return bare[0];

  const t = Date.parse(dueDate);
  if (Number.isNaN(t)) return null;
  return accountDayKey(timezone, new Date(t));
}

/**
 * Does a task's due date fall inside the chosen period?
 *
 * Every comparison is between yyyy-mm-dd day keys, which sort as strings, and
 * "today" is the ACCOUNT's day — the house rule — not the viewer's and not
 * UTC's. Before that, a rep opening Tasks at 01:00 from a laptop still set to
 * UTC saw tomorrow's work filed under today.
 *
 * `Today` is the only period that keeps undated tasks. A task with no due
 * date is not a future task, it is an unscheduled one, and dropping it would
 * make it invisible on the screen the app opens to. Every other period is a
 * date range the user named on purpose, so an undated task is correctly
 * outside it.
 */
export function matchesPeriod(
  dueDate: string | null | undefined,
  period: TaskPeriod,
  customStart?: string,
  customEnd?: string,
  timezone: string = DEFAULT_ACCOUNT_TIMEZONE,
  now: Date = new Date(),
): boolean {
  if (period === "All") return true;
  if (!dueDate) return period === "Today";

  const day = dueDay(dueDate, timezone);
  // An unreadable date is not silently filed under any named period, but it is
  // not hidden from the screen the app opens to either.
  if (!day) return period === "Today";

  const today = accountDayKey(timezone, now);

  switch (period) {
    case "Overdue":
      return day < today;
    case "Today":
      return day === today;
    case "Tomorrow":
      return day === shiftDayKey(today, 1);
    case "This Week": {
      // Sunday-to-Saturday, which is what date-fns `isThisWeek` used here
      // before and therefore what every tenant is used to seeing.
      const weekStart = shiftDayKey(today, -dayKeyWeekday(today));
      return day >= weekStart && day <= shiftDayKey(weekStart, 6);
    }
    case "This Month":
      return day.slice(0, 7) === today.slice(0, 7);
    case "Custom Range": {
      if (!customStart || !customEnd) return true;
      // Both ends come from <input type="date">, so they are already days.
      const start = dueDay(customStart, timezone);
      const end = dueDay(customEnd, timezone);
      if (!start || !end) return true;
      return day >= start && day <= end;
    }
    default:
      return true;
  }
}

/**
 * Is this task past its due day? The red "Overdue" badge on a row has to agree
 * with what the Overdue filter selects, so both answer from here.
 */
export function isOverdueDay(
  dueDate: string | null | undefined,
  timezone: string = DEFAULT_ACCOUNT_TIMEZONE,
  now: Date = new Date(),
): boolean {
  if (!dueDate) return false;
  const day = dueDay(dueDate, timezone);
  if (!day) return false;
  return day < accountDayKey(timezone, now);
}
