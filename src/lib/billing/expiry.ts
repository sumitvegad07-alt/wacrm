// ============================================================
// Marking a subscription expired once its date has passed.
//
// ── What this does NOT do, and why that matters ──
//
// It does not take anybody's access away. The app has always locked a tenant
// out by date on its own, and since 2026-12-23 that decision lives in exactly
// one place — `isLockedOut()` in lib/billing/access.ts, which both
// dashboard-shell.tsx and header.tsx call.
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
//   trialing           ->  expired, once the date has passed
//   active             ->  never. A lapsed PAID account keeps `active` so it
//                          keeps the EXTEND TEMPORARY button; it is locked out
//                          by the date regardless. See EXPIRABLE below.
//   deactivated        ->  never. Somebody switched that on deliberately, and
//                          overwriting it would erase that decision.
//   expired            ->  never. Already said.
//   no expiry date     ->  never. "Blank means no expiry" is what the
//                          superadmin screen promises, and the shell agrees:
//                          a null date makes isTimeExpired false forever.
//   soft-deleted       ->  never. Not a customer; excluded from every other
//                          commercial figure for the same reason.
//
// It expires TRIALS ONLY. An earlier version expired lapsed paid accounts too,
// on the reasoning that the list should not call them Active; that is now
// deliberately reversed, because the EXTEND TEMPORARY button is for paid
// accounts and `subscription_status` is the only thing that can tell a paid
// account from a trial once the date has passed. See EXPIRABLE below.
//
// The consequence to know: a lapsed PAID account keeps reading `active` in the
// superadmin list. It is still locked out — by the date, which is what the app
// has always locked on — and the list's period column says "Ended 22 days ago"
// beside it, so nothing is hidden. What would be hidden, the other way round,
// is which of those accounts ever paid.
//
// ── TEMPORARY EXTENSIONS, and why this job needs no special case ──
//
// An expired customer can press EXTEND TEMPORARY and get 7 more days. That
// extension lives in `accounts.extended_until` and OVERRIDES the status rather
// than hiding behind it, so this job can keep doing exactly what it did: move
// a lapsed account to `expired` and nothing else. The extended customer is
// still let in, by isLockedOut(), while their status correctly reads expired.
//
// The one thing that must stay true is that this job never marks an account
// expired while the app would still let it in — otherwise the list it exists to
// correct would start lying in the other direction. The date compared below is
// therefore `lockoutAt()` from lib/billing/access.ts, which honours a live
// extension, and never `subscription_expires_at` on its own.
// ============================================================

import type { SubscriptionStatus } from "@/lib/admin/billing";
import { lockoutAt } from "@/lib/billing/access";

/**
 * The statuses a lapsed account is moved OUT of. TRIALS ONLY — and that is
 * load-bearing, not a simplification.
 *
 * It is also what the founder actually asked for, on 2026-12-23: "if their
 * TRIAL is expired automatically it's status should be marked expired
 * automatically." The first version of this job also expired lapsed PAID
 * accounts, which he had not asked for.
 *
 * Why it must stay trials-only: `canSelfExtend()` in lib/billing/access.ts
 * lets a PAID account press EXTEND TEMPORARY and a trial not, and it decides
 * that from `subscription_status` alone. Checked against live data on
 * 2026-12-24, nothing else can carry that distinction — `subscription_plan`
 * holds CRM / SFA / WFA for trials and paying customers alike, and `expired`
 * already contained a lapsed trial. So the two rules together give `expired`
 * one meaning, "was never a paying customer", and a lapsed paid account keeps
 * `active`:
 *
 *   trialing + past date  ->  expired   (no button, by status)
 *   active   + past date  ->  active    (locked out by DATE, keeps the button)
 *
 * If this list ever grows back to include `active`, a paying customer loses
 * the button the first night after their subscription lapses — exactly when
 * they need it. expiry.test.ts and access.test.ts both assert it.
 */
const EXPIRABLE: readonly string[] = ["trialing"];

export const EXPIRED_STATUS: SubscriptionStatus = "expired";

/** Just enough of an account row to decide. */
export interface ExpiryCandidate {
  id: string;
  name?: string | null;
  subscription_status: string | null;
  subscription_expires_at: string | null;
  /** A temporary extension. Absent until the migration is pasted; see access.ts. */
  extended_until?: string | null;
  deleted_at?: string | null;
}

/**
 * Has this account's paid or trial period run out, extension included?
 *
 * The date is `lockoutAt()`, the same instant the app itself stops letting the
 * tenant in, so this job marks precisely the accounts already being turned
 * away — not one more, and never a day early. A date that cannot be read
 * yields no lockout instant at all and is therefore left alone: refusing to
 * act on a value we do not understand is the safe direction when the
 * alternative is expiring a customer over a typo.
 */
export function hasLapsed(account: ExpiryCandidate, now: Date): boolean {
  if (account.deleted_at) return false;
  if (!EXPIRABLE.includes(account.subscription_status ?? "")) return false;

  const stops = lockoutAt(account);
  if (!stops) return false;

  return stops.getTime() < now.getTime();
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
