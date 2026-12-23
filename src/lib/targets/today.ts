/**
 * Today, in the browser's own zone.
 *
 * `new Date().toISOString().slice(0, 10)` is UTC, and India is UTC+5:30, so
 * between midnight and 05:30 IST it answers with YESTERDAY. The New Target
 * dialog seeded its period anchor with it, so an admin setting a target at
 * 00:30 on 1 January filed it against December — silently, permanently, and
 * against the wrong month for the rest of the target's life.
 *
 * The same trap is fixed in the phone app's copy
 * (wacrm-mobile/src/lib/targets/today.ts), where it also decided which
 * targets a rep's home card asked for.
 *
 * This is the BROWSER's zone, not the account's. The exact period boundaries
 * are still computed by `target_period_bounds()` in the account's timezone —
 * that has not changed and must not. All this decides is which day the form
 * offers as the anchor before the admin touches it, and the browser's own
 * date is the only answer that matches what the admin's clock says.
 */

/** `YYYY-MM-DD` for a date, read in the browser's own zone. */
export function localDateKey(d: Date = new Date()): string {
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * A `YYYY-MM-DD` key as a LOCAL date.
 *
 * `new Date("2026-12-01")` parses as UTC midnight, so anywhere behind UTC it
 * renders as 30 November. Splitting the parts builds the day that was stored.
 */
export function dateFromKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/**
 * "1 Dec – 31 Dec 2026", the same sentence the phone shows.
 *
 * The web printed the raw `2026-12-01 to 2026-12-31` while the phone showed
 * this, for the same target — two screens describing one row differently, in
 * a format no Indian SME writes a date in.
 */
export function periodLabel(startKey: string, endKey: string): string {
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  const start = dateFromKey(startKey).toLocaleDateString("en-IN", opts);
  const end = dateFromKey(endKey).toLocaleDateString("en-IN", { ...opts, year: "numeric" });
  return `${start} \u2013 ${end}`;
}
