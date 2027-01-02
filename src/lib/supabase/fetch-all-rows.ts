/**
 * Walk a PostgREST query past the row cap instead of silently stopping at it.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * PostgREST applies a server-side maximum (1,000 rows on this project) to every
 * request. It does NOT error, does not set a flag anybody checks, and does not
 * truncate visibly — the client simply receives a thousand rows and carries on
 * as if that were the whole answer.
 *
 * That is fine for a list screen, which asks for one page. It is wrong anywhere
 * the code then treats the array as complete, and the live Location Tracking
 * feed did exactly that:
 *
 *     .from('location_pings').select('*')
 *     .gte('recorded_at', dayStart).order('recorded_at', { ascending: true })
 *     ...
 *     const lastPing = pings[pings.length - 1];   // "the rep's latest position"
 *
 * A rep tracked every fifteen seconds produces about 2,900 pings in a shift, so
 * `pings` held the first 1,000 — roughly the first four hours — and
 * `pings[pings.length - 1]` was a point from mid-morning. The battery reading
 * beside their name, the address, the end of the route line and the distance
 * travelled were all computed from a truncated day, and all of them read as
 * stale rather than as missing. That is "live feed me bahot sara data galat
 * dikhta he".
 *
 * `chunk` must stay at or under the server's cap; a larger value is silently
 * cut back to it, the loop sees a short batch and stops early — which is the
 * original bug wearing a hat.
 * ────────────────────────────────────────────────────────────────────────────
 */

/** A whole team's GPS points for a day or more: see `parallel` and `max` below. */
export const TEAM_POINTS = { parallel: 6, max: 300_000 } as const;

/** PostgREST's per-request maximum on this project. */
export const PAGE = 1000;

/**
 * A guard, not a limit anyone should reach: ~24 hours of 15-second pings for a
 * single rep is about 5,800 rows. Fifty thousand means a filter is missing, and
 * walking to the end of that would hang the browser.
 */
export const MAX_ROWS = 50_000;

export interface PageResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * @param page builds one request for the half-open range [from, to].
 * `parallel` asks for that many pages at once, for a whole team's GPS points.
 * The query MUST carry a deterministic `.order(...)`; without one PostgREST may
 * return overlapping or missing rows between pages.
 */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  { chunk = PAGE, max = MAX_ROWS, parallel = 1 }: { chunk?: number; max?: number; parallel?: number } = {},
): Promise<{ rows: T[]; truncated: boolean; error: string | null }> {
  const size = Math.min(chunk, PAGE);
  const rows: T[] = [];
  let from = 0;

  for (;;) {
    // The first page goes alone, as most answers fit in it; then `parallel` at a time.
    const count = from === 0 ? 1 : Math.max(1, parallel);
    const pages = await Promise.all(
      Array.from({ length: count }, (_, i) => page(from + i * size, from + (i + 1) * size - 1)),
    );
    for (const res of pages) {
      if (res.error) return { rows, truncated: false, error: res.error.message };

      const batch = res.data ?? [];
      // Not push(...batch): one call per row keeps a large answer off the stack.
      for (const row of batch) rows.push(row);

      // A short batch means the server has no more rows for this filter.
      if (batch.length < size) return { rows, truncated: false, error: null };
      if (rows.length >= max) return { rows: rows.slice(0, max), truncated: true, error: null };
    }
    from += size * count;
  }
}
