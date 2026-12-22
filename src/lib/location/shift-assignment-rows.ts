/**
 * Turn raw PostgREST assignment rows into the shape `resolveShiftFor` wants.
 *
 * THIS FILE EXISTS BECAUSE OF A SILENT, TOTAL FAILURE.
 *
 * The Attendance page embedded the shift with
 * `shifts(id, name, start_time, …)` and then read `raw.shifts?.[0]`, because a
 * comment asserted that PostgREST returns a to-one embed as an array. It does
 * not: a to-ONE embed comes back as an OBJECT. On an object `?.[0]` is
 * `undefined`, so every row was skipped and the map came out EMPTY — and
 * `resolveShiftFor` then fell back to the single company shift for every
 * employee in the account.
 *
 * Nothing threw. Nothing was blank. The admin screen listed the shifts and
 * their rosters quite happily. Multiple Shifts simply did not apply, and a
 * night rep working 22:00–06:00 still read Late Start and Short Present — the
 * precise fault the feature was built to cure. Verified against production on
 * 2026-12-22, which answered `"shifts":{"name":"Night Shift"}`.
 *
 * Two lessons are baked in here:
 *  - a wrong TYPE ANNOTATION is not caught by the compiler, the tests or a
 *    release, because `as` asserts rather than checks. The shape has to be
 *    handled at runtime.
 *  - BOTH shapes are accepted. PostgREST's choice depends on how it reads the
 *    constraint, and a quiet revert to "everyone on the company shift" is
 *    not something anybody would notice from the screen.
 */
import type { ShiftAssignmentRow, StoredShift } from "./shift-rules";

/** One row as PostgREST hands it over, before the shape is settled. */
export interface RawAssignmentRow {
  profile_id: string;
  shift_id: string;
  effective_from: string;
  effective_to: string | null;
  /** Object for a to-one embed; array tolerated in case that ever changes. */
  shifts: StoredShift | StoredShift[] | null | undefined;
}

/** The embedded shift, whichever shape it arrived in. */
export function embeddedShift(
  shifts: StoredShift | StoredShift[] | null | undefined,
): StoredShift | null {
  if (!shifts) return null;
  return (Array.isArray(shifts) ? shifts[0] : shifts) ?? null;
}

/**
 * profile id -> their assignments. A row whose shift could not be read is
 * dropped, because an assignment with no shift cannot judge anything — but
 * that is the failure mode this whole file is about, so it must only ever
 * happen for a genuinely missing embed.
 */
export function assignmentsByProfile(
  rows: readonly RawAssignmentRow[],
): Map<string, ShiftAssignmentRow[]> {
  const out = new Map<string, ShiftAssignmentRow[]>();
  for (const raw of rows) {
    const shift = embeddedShift(raw.shifts);
    if (!shift) continue;
    const list = out.get(raw.profile_id) ?? [];
    list.push({
      shiftId: raw.shift_id,
      effectiveFrom: raw.effective_from,
      effectiveTo: raw.effective_to,
      shift,
    });
    out.set(raw.profile_id, list);
  }
  return out;
}
