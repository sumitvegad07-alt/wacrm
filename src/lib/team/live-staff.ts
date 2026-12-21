/**
 * Who appears in LIVE data.
 *
 * 2026-12-21, the founder:
 *
 * > "When the user is inactivated its data is still visible — in attendance,
 * > live feed and many places at location tracking, which is not ideal.
 * > However for the transactional data like order, payment, expense, reports
 * > it's good, it should be visible — but it should not be visible in live
 * > data."
 *
 * Two different questions share one status list, and this module exists so the
 * difference is written down rather than re-decided per screen:
 *
 *  - **Live data** = who is on the team *right now*: today's attendance roster,
 *    the Live Feed, All Locations, Tracking Health, the Field Staff map.
 *    A deactivated person cannot log in, cannot punch in and cannot send a
 *    ping, so a row for them is never anything but a permanently red "Absent"
 *    that pushes real employees off page one. They are excluded.
 *
 *  - **Records** = what actually happened: orders, payments, expenses, visits,
 *    leave history, every report. A leaver's orders are still the company's
 *    orders and the money was still collected, so hiding them would silently
 *    change last month's totals. Those screens are deliberately NOT touched.
 *
 * The status list is the SAME list that frees a paid seat
 * (`src/lib/billing/seats.ts`), and it is imported rather than copied: a
 * person who is not billed and cannot log in is exactly the person who should
 * not be in live data. If that list ever changes, both answers change together.
 */

import { occupiesSeat } from "@/lib/billing/seats";

/**
 * Is this `profiles.status` someone who belongs in live data?
 *
 * NULL / undefined / anything unrecognised counts as present — the safe
 * direction, and the same one `occupiesSeat` takes. A status we have never
 * seen must never make a working employee disappear off the attendance sheet.
 */
export function isLiveStaff(status: string | null | undefined): boolean {
  return occupiesSeat(status);
}

/** The inverse of {@link isLiveStaff}, for reading at the call site. */
export function isDeactivated(status: string | null | undefined): boolean {
  return !occupiesSeat(status);
}

/** The shape every caller has: a profile row that was asked for `status`. */
interface StatusRow {
  status?: string | null;
}

/**
 * Drop deactivated people from a list of profiles.
 *
 * Filtered in JS, not with a PostgREST `.not('status', 'in', …)`: `status NOT
 * IN (…)` is NULL for a NULL status, so the database would drop every legacy
 * row written before the column existed and the screen would lose real
 * employees. See the same trap in `countSeatUsage`. Staff lists are a few
 * dozen rows per tenant, so there is nothing to gain by pushing it down.
 *
 * Returns a new array; the input is not touched. `null`/`undefined` in means
 * the same out, so a failed query still reads as "no data" rather than "empty
 * team".
 */
export function liveStaffOnly<T extends StatusRow>(rows: readonly T[]): T[];
export function liveStaffOnly<T extends StatusRow>(
  rows: readonly T[] | null | undefined,
): T[] | null | undefined;
export function liveStaffOnly<T extends StatusRow>(
  rows: readonly T[] | null | undefined,
): T[] | null | undefined {
  if (!rows) return rows;
  return rows.filter((r) => isLiveStaff(r.status));
}

/**
 * The `user_id`s of deactivated people, for filtering rows that are keyed by
 * user rather than being profiles themselves — live pings, open tracking
 * sessions, realtime presence.
 *
 * Needed because those screens are driven by the ping, not by the roster: a
 * rep deactivated halfway through the day still has this morning's pings, and
 * without this they would keep a dot on the live map labelled "Field staff".
 */
export function deactivatedUserIds(
  profiles: readonly (StatusRow & { user_id?: string | null })[] | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  for (const p of profiles ?? []) {
    if (p.user_id && isDeactivated(p.status)) ids.add(p.user_id);
  }
  return ids;
}
