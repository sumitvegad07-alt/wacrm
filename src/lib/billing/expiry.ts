// ============================================================
// Marking a subscription expired once its date has passed.
//
// ── What this does NOT do, and why that matters ──
//
// It does not take anybody's access away. `dashboard-shell.tsx` has always
// locked a tenant out the moment `subscription_expires_at` is in the past,
// whatever the status says:
//
//   const isTimeExpired = expiryDate ? expiryDate < now : false;
//   const isExpired = status === 'expired' || status === 'deactivated' || isTimeExpired;
//
// So the lockout is already automatic. What was NOT automatic is the status
// column: a trial that ran out in October still read "Trialing" in the
// superadmin list in December. The founder was looking at a list that lied to
// him — every commercial figure on /admin/billing counts "trialing" tenants,
// and some of those trials had been dead for weeks.
//
// This job therefore only makes the stored status agree with what the app is
// already doing. That is a deliberate and useful property: it CANNOT lock
// anybody out who is not already locked out, so it is safe to schedule with
// no grace period to argue about and nothing to undo if it is wrong.
//
// ── Which accounts it touches ──
//
//   active, trialing   ->  expired, once the date has passed
//   deactivated        ->  never. Somebody switched that on deliberately, and
//                          overwriting it would erase that decision.
//   expired            ->  never. Already said.
//   no expiry date     ->  never. "Blank means no expiry" is what the
//                          superadmin screen promises, and the shell agrees:
//                          a null date makes isTimeExpired false forever.
//   soft-deleted       ->  never. Not a customer; excluded from every other
//                          commercial figure for the same reason.
//
// It expires PAID accounts too, not just trials. The founder asked about
// trials, but the same column drives both, the app already locks a lapsed
// paid account out on the date, and leaving those reading "Active" would keep
// the list lying about exactly the customers who matter most.
// ============================================================

import type { SubscriptionStatus } from "@/lib/admin/billing";

/** The statuses a lapsed account is moved OUT of. */
const EXPIRABLE: readonly string[] = ["active", "trialing"];

export const EXPIRED_STATUS: SubscriptionStatus = "expired";

/** Just enough of an account row to decide. */
export interface ExpiryCandidate {
  id: string;
  name?: string | null;
  subscription_status: string | null;
  subscription_expires_at: string | null;
  deleted_at?: string | null;
}

/**
 * Has this account's paid or trial period run out?
 *
 * Compared as instants, the same way `dashboard-shell.tsx` compares them, so
 * the job marks precisely the accounts the app is already turning away — not
 * one more, and never a day early. An unparseable date is treated as NOT
 * expired: refusing to act on a value we cannot read is the safe direction,
 * since the alternative is expiring somebody over a typo.
 */
export function hasLapsed(account: ExpiryCandidate, now: Date): boolean {
  if (account.deleted_at) return false;
  if (!EXPIRABLE.includes(account.subscription_status ?? "")) return false;
  if (!account.subscription_expires_at) return false;

  const at = Date.parse(account.subscription_expires_at);
  if (Number.isNaN(at)) return false;

  return at < now.getTime();
}

/**
 * The accounts to mark expired on this run.
 *
 * A pure function over rows the caller has already fetched, so the decision
 * can be tested without a database and previewed without writing anything —
 * the same split the retention job uses.
 */
export function accountsToExpire(
  accounts: ExpiryCandidate[],
  now: Date,
): ExpiryCandidate[] {
  return accounts.filter((a) => hasLapsed(a, now));
}
