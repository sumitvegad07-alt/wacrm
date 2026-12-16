/**
 * Who occupies a paid user seat.
 *
 * Billing is per user, and `accounts.user_count` is how many seats a company
 * has bought. Until now the app compared that number against EVERY row in
 * `profiles`, so a person who had left the company still held a seat: a
 * 15-seat customer who deactivated 2 leavers could not add their 2
 * replacements without calling us to raise the limit.
 *
 * A deactivated person is not billed, so they must not hold a seat either.
 * This module is the single place that decides that, so the limit check, the
 * customer's Subscription panel and the superadmin company list can never
 * disagree about how many seats are in use.
 */

/**
 * `profiles.status` values that release the seat.
 *
 * - `inactive`   — switched off in Team → Employees (the leaver case).
 * - `terminated` — left for good.
 *
 * `suspended` is NOT here on purpose: a suspension is temporary, the person is
 * coming back, and the company is still billed for them. `active` and a NULL
 * status (legacy rows written before the column existed) both hold a seat.
 */
export const SEAT_FREEING_STATUSES = ["inactive", "terminated"] as const;

export type SeatFreeingStatus = (typeof SEAT_FREEING_STATUSES)[number];

/**
 * Does this `profiles.status` hold a paid seat?
 *
 * NULL / undefined / anything unrecognised counts as holding one — the safe
 * direction. A status we have never seen must never silently stop being
 * billed.
 */
export function occupiesSeat(status: string | null | undefined): boolean {
  if (typeof status !== "string") return true;
  return !(SEAT_FREEING_STATUSES as readonly string[]).includes(
    status.trim().toLowerCase(),
  );
}

/** Split a list of profile statuses into seats used and seats released. */
export function tallySeats(statuses: ReadonlyArray<string | null | undefined>): {
  total: number;
  used: number;
  freed: number;
} {
  const used = statuses.filter(occupiesSeat).length;
  return { total: statuses.length, used, freed: statuses.length - used };
}

/**
 * The narrow slice of a Supabase client this module needs: `.from()`.
 *
 * Deliberately untyped past that point. The three callers hand in three
 * different clients (service-role, request-scoped RLS, anon) whose generated
 * generics do not line up, and pinning the builder type here would only make
 * them cast.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SeatCountClient = { from: (table: string) => any };

export interface SeatUsage {
  /** Every profile on the account, deactivated ones included. */
  total: number;
  /** Profiles holding a paid seat — the number the limit is compared against. */
  used: number;
  /** Deactivated profiles, which are no longer billed. */
  freed: number;
}

/**
 * Count the seats an account is using.
 *
 * Two head-counts rather than one negated filter: `status NOT IN (...)` is NULL
 * for a NULL status, so PostgREST would drop legacy rows from the count and
 * hand a tenant free seats. `IN` never matches NULL, so subtracting is exact.
 *
 * Returns null if either count comes back null (an error, or RLS hiding the
 * table) so the caller can fail safe instead of reading it as "zero seats
 * used".
 */
export async function countSeatUsage(
  client: SeatCountClient,
  accountId: string,
): Promise<SeatUsage | null> {
  const [totalRes, freedRes] = await Promise.all([
    client
      .from("profiles")
      .select("*", { count: "exact", head: true })
      .eq("account_id", accountId),
    client
      .from("profiles")
      .select("*", { count: "exact", head: true })
      .eq("account_id", accountId)
      .in("status", SEAT_FREEING_STATUSES),
  ]);

  const total = totalRes.count;
  const freed = freedRes.count;
  if (total === null || total === undefined) return null;
  if (freed === null || freed === undefined) return null;

  const used = Math.max(0, total - freed);
  return { total, used, freed };
}

/**
 * The message a company sees when every seat is taken.
 *
 * It now names the way out that does not need us: switch a leaver to Inactive
 * in Team → Employees and the seat comes back immediately.
 */
export function seatLimitReachedMessage(limit: number): string {
  return (
    `You have used all ${limit} of your paid user seats. ` +
    `Set a user who has left to Inactive in Team → Employees to free their seat, ` +
    `or contact us to add more seats.`
  );
}
