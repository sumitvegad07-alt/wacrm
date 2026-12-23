// ============================================================
// THE one rule deciding whether a tenant is let in.
//
// It used to be written out twice, in dashboard-shell.tsx and in header.tsx,
// as the same copy-pasted expression:
//
//   const isTimeExpired = expiryDate ? expiryDate < now : false;
//   const isExpired = status === 'expired' || status === 'deactivated' || isTimeExpired;
//
// Two copies of an access rule is one copy too many — the day they disagree,
// a tenant sees a working sidebar wrapped around a locked screen, or worse.
// Adding the grace period gave a reason to collapse them into one function,
// which is now the only place the rule exists.
//
// ── The grace period (founder's rule, 2026-12-23) ──
//
// An account that is **Active** — a paying customer — keeps working for 7 days
// after its subscription date passes. A **trial** gets nothing: a trial that
// has run out has run out, and the whole point of the trial is that it ends.
//
// 7 days is policy and lives HERE, in code, not in the database. The
// `accounts.grace_days` column is an OVERRIDE: NULL means "the standard", so
// every account follows the policy by default and changing the policy later is
// a one-line edit rather than an UPDATE across the whole book. 0 means this
// particular account gets no grace at all.
//
// ── The interaction that is easy to get wrong ──
//
// Grace is only visible while the status is still `active`. Once the nightly
// job flips an account to `expired`, the STATUS locks it out and the dates stop
// mattering. So the job must not flip until the grace has run out — otherwise
// the flip itself would cancel the grace it was supposed to honour. That is why
// `lib/billing/expiry.ts` asks THIS module for the date, rather than comparing
// against `subscription_expires_at` itself.
// ============================================================

/** The standard grace for a paying customer whose date has passed. */
export const DEFAULT_PAID_GRACE_DAYS = 7;

/**
 * The ceiling, matching the CHECK constraint in
 * 20261223120000_subscription_grace_period.sql. A grace measured in months is
 * a free account; a typo of 700 for 7 must not become one quietly.
 */
export const MAX_GRACE_DAYS = 90;

/**
 * Grace is for PAID accounts only, so it hangs off exactly one status.
 * `trialing` is excluded on purpose and by instruction.
 */
const GRACE_STATUSES: readonly string[] = ["active"];

/** Statuses that lock a tenant out on their own, whatever the dates say. */
const BLOCKING_STATUSES: readonly string[] = ["expired", "deactivated"];

const DAY_MS = 86_400_000;

/** Just enough of an `accounts` row to decide access. */
export interface AccountAccessState {
  subscription_status: string | null;
  subscription_expires_at: string | null;
  /**
   * `accounts.grace_days`. Optional because the column arrives when the
   * founder pastes the migration, which is after the deploy — until then every
   * account reads as `undefined` and gets the standard 7, which is both the
   * intended behaviour and the lenient direction.
   */
  grace_days?: number | null;
  deleted_at?: string | null;
}

/**
 * How many days past the expiry date this account keeps working.
 *
 * Anything unreadable falls back to the standard rather than to zero: a bad
 * value in one column must not lock a paying customer out early.
 */
export function graceDaysFor(account: AccountAccessState): number {
  if (!GRACE_STATUSES.includes(account.subscription_status ?? "")) return 0;

  const raw = account.grace_days;
  if (raw === null || raw === undefined) return DEFAULT_PAID_GRACE_DAYS;

  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
    return DEFAULT_PAID_GRACE_DAYS;
  }

  return Math.min(n, MAX_GRACE_DAYS);
}

/**
 * The instant access actually stops: the expiry date plus any grace.
 *
 * `null` means there is nothing to stop — no expiry date was ever set, which
 * the superadmin screen promises means "no expiry".
 */
export function lockoutAt(account: AccountAccessState): Date | null {
  if (!account.subscription_expires_at) return null;

  const at = Date.parse(account.subscription_expires_at);
  // A date we cannot read is treated as no date at all. Refusing to act on a
  // value we do not understand is the safe direction when the alternative is
  // shutting a customer out over a typo.
  if (Number.isNaN(at)) return null;

  return new Date(at + graceDaysFor(account) * DAY_MS);
}

export interface GraceState {
  /** Days of grace this account is entitled to. 0 for trials. */
  days: number;
  /** Past its date, but still inside the grace window. */
  inGrace: boolean;
  /** When the grace runs out. Null when there is no date or no grace. */
  endsAt: Date | null;
  /** Whole days of grace remaining, rounded up. Null when not in grace. */
  daysLeft: number | null;
}

/** The grace window as a screen needs to describe it. */
export function graceState(account: AccountAccessState, now: Date): GraceState {
  const days = graceDaysFor(account);
  const endsAt = lockoutAt(account);
  const expiresAt = account.subscription_expires_at
    ? Date.parse(account.subscription_expires_at)
    : NaN;

  const past = !Number.isNaN(expiresAt) && expiresAt < now.getTime();
  const inGrace = days > 0 && past && !!endsAt && endsAt.getTime() >= now.getTime();

  return {
    days,
    inGrace,
    endsAt: days > 0 ? endsAt : null,
    daysLeft: inGrace && endsAt
      ? Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS))
      : null,
  };
}

/**
 * Should the app turn this account away?
 *
 * The single rule. `dashboard-shell.tsx` and `header.tsx` both call it, and
 * `lib/billing/expiry.ts` is pinned to the same date, so the nightly job can
 * never mark an account expired while the app would still let it in.
 */
export function isLockedOut(account: AccountAccessState | null | undefined, now: Date): boolean {
  if (!account) return false;

  if (BLOCKING_STATUSES.includes(account.subscription_status ?? "")) return true;

  const stops = lockoutAt(account);
  // `<` and not `<=`, matching the comparison the shell has always used.
  return stops ? stops.getTime() < now.getTime() : false;
}
