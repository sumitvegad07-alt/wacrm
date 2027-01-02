/** Which planner rows apply on one calendar date. Mirrors the phone's planner-ops.ts. */
export interface DatedAssignment {
  assignee_id: string;
  day_of_week: number | null;
  start_date?: string | null;
  end_date?: string | null;
}

/** Monday 1 … Sunday 7, read from a YYYY-MM-DD string without touching the clock. */
function isoDow(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}

function appliesOn(a: DatedAssignment, dateStr: string): boolean {
  // Both ends set: a one-day route or a cover. Those dates only, never weekly.
  if (a.start_date && a.end_date) return a.start_date <= dateStr && a.end_date >= dateStr;
  return (
    (a.day_of_week || 1) === isoDow(dateStr) &&
    (!a.start_date || a.start_date <= dateStr) &&
    (!a.end_date || a.end_date >= dateStr)
  );
}

/**
 * The rows in force on a date. For each salesman a dated row replaces their
 * weekly one that day, as get_route_for does in the database.
 */
export function assignmentsOnDate<T extends DatedAssignment>(rows: T[], dateStr: string): T[] {
  const applying = rows.filter((a) => appliesOn(a, dateStr));
  const overridden = new Set(applying.filter((a) => a.end_date).map((a) => a.assignee_id));
  return applying.filter((a) => a.end_date || !overridden.has(a.assignee_id));
}
