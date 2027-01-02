// ============================================================
// THE one rule deciding whether a tenant is let in.
//
// It used to be written out twice, in dashboard-shell.tsx and in header.tsx,
// as the same copy-pasted expression:
//
//   const isTimeExpired = expiryDate ? expiryDate < now : false;
//   const isExpired = status === 'expired' || status === 'deactivated' || isTimeExpired;
//
// Two copies of an access rule is one copy too many — the day they disagree, a
// tenant sees a working header wrapped around a locked screen, or worse. There
// is now one function, and a test asserts both screens call it.
//
// ── Extra time, and the shape the founder chose (2026-12-23) ──
//
// An earlier version of this file gave every paying account an automatic,
// invisible 7-day grace. The founder rejected it: he wants the customer to ASK.
// An expired PAID account sees the locked screen, presses EXTEND TEMPORARY,
// confirms their company name, phone and email, and gets 7 more days — once.
// A trial gets the screen and no button: "Paid accounts only", 2026-12-24.
//
// So extra time now arrives two ways, and both land on `accounts.extended_until`:
//
//   the customer asks   POST /api/account/extend, once per subscription period
//   OZZO grants it      the superadmin company screen, any number of times
//
// `extended_until` is a DATE, not a day count, and it is deliberately NOT
// `subscription_expires_at`:
//
//   * the status and the expiry keep telling the truth. The account IS expired
//     and has NOT paid; /admin/billing still counts it as expired, which is
//     what the founder needs to see.
//   * the nightly expiry job needs no special case. It moves a lapsed account
//     to `expired` exactly as before, and the extension outlives that, because
//     an extension overrides the status rather than hiding behind it.
//   * when the 7 days run out the account simply locks again. Nothing has to
//     be undone, and no column has to be put back to a value we remembered.
// ============================================================

/** How many days one self-service EXTEND TEMPORARY press buys. */
export const SELF_EXTEND_DAYS = 7;

/**
 * How many times a customer may extend themselves per subscription period.
 *
 * One. Without this the button is not a grace period, it is a free product:
 * anybody could press it every seven days forever. "Per period" means the
 * count resets when the expiry date itself moves, which only happens when
 * OZZO renews them — so a customer who has actually paid may ask again later.
 */
export const SELF_EXTEND_LIMIT = 1;

/** Statuses that lock a tenant out on their own, whatever the dates say. */
const BLOCKING_STATUSES: readonly string[] = ["expired", "deactivated"];

/**
 * Who may press EXTEND TEMPORARY: a PAID account and nobody else.
 *
 * The founder's rule, 2026-12-24: "Paid accounts only." A trial that has run
 * out has run out — the trial length is the offer, and a button that adds a
 * week to it would make every trial 17 days.
 *
 * `active` is the whole list, and that is only safe because of a matching rule
 * in lib/billing/expiry.ts: the nightly job moves a lapsed TRIAL to `expired`
 * and LEAVES A LAPSED PAID ACCOUNT ALONE. So a paid customer keeps `active`
 * after their date passes (locked out by the date, not the status) and keeps
 * the button, while `expired` comes to mean "was never a paying customer".
 *
 * That invariant is the only thing making this one-word list correct. It is
 * asserted in access.test.ts and in expiry.test.ts, in both directions.
 *
 * Checked against live data 2026-12-24: of 26 accounts, `subscription_plan`
 * distinguishes nothing (trials and paid customers both hold CRM / SFA / WFA),
 * and `expired` already contained a lapsed trial — so neither the plan nor the
 * expired status could have carried this on its own.
 */
const SELF_EXTENDABLE_STATUSES: readonly string[] = ["active"];

/**
 * Who OZZO may grant time to from the superadmin screen: anybody not
 * deactivated. Expiring is something that happens to a customer; being
 * deactivated is something OZZO did to them, and no amount of extra time
 * should quietly undo it.
 *
 * Deliberately WIDER than the self-service list. The founder answering the
 * phone to a trial who wants two more days is a sales decision; a trial
 * helping themselves is not.
 */
const OZZO_EXTENDABLE_STATUSES: readonly string[] = ["active", "expired", "trialing"];

export const DAY_MS = 86_400_000;

/** Just enough of an `accounts` row to decide access. */
export interface AccountAccessState {
  subscription_status: string | null;
  subscription_expires_at: string | null;
  /**
   * `accounts.extended_until` — temporary access granted past the expiry, by
   * the customer's own request or by OZZO. Optional because the column arrives
   * when the founder pastes the migration, which is after the deploy; until
   * then nobody has an extension and every account behaves exactly as it did
   * before this feature existed.
   */
  extended_until?: string | null;
  deleted_at?: string | null;
}

/** A date column parsed, or null if absent or unreadable. */
function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const t = Date.parse(value);
  // A date we cannot read is treated as no date at all. Refusing to act on a
  // value we do not understand is the safe direction when the alternative is
  // shutting a paying customer out over a typo.
  return Number.isNaN(t) ? null : new Date(t);
}

/** Is this account's temporary extension still running? */
export function hasLiveExtension(account: AccountAccessState, now: Date): boolean {
  const until = parseDate(account.extended_until);
  return !!until && until.getTime() > now.getTime();
}

/**
 * The instant access stops, extension included. `null` means nothing stops it:
 * no expiry date was ever set, which the superadmin screen promises means "no
 * expiry".
 *
 * Note an extension can only ever move this LATER. An `extended_until` in the
 * past is spent, not a shortening — which matters, because every expired
 * account keeps its old extension date forever.
 */
export function lockoutAt(account: AccountAccessState): Date | null {
  let expires = parseDate(account.subscription_expires_at);
  // Dates saved before 2027-01-02 sit at exactly midnight UTC and mean "through
  // that day": let them run to the end of it in India (18:29:59 UTC).
  if (expires && expires.getTime() % DAY_MS === 0) {
    expires = new Date(expires.getTime() + 18.5 * 3_600_000 - 1000);
  }
  const until = parseDate(account.extended_until);

  if (!expires) return null;
  if (!until) return expires;

  return until.getTime() > expires.getTime() ? until : expires;
}

export interface ExtensionState {
  /** Past its date or status, but let in by a live extension. */
  active: boolean;
  /** When the extension runs out. Null when there is no extension. */
  endsAt: Date | null;
  /** Whole days remaining, rounded up. Null when no extension is running. */
  daysLeft: number | null;
}

/** The extension as a screen needs to describe it. */
export function extensionState(account: AccountAccessState, now: Date): ExtensionState {
  const endsAt = parseDate(account.extended_until);
  const active = !!endsAt && endsAt.getTime() > now.getTime();

  return {
    active,
    endsAt,
    daysLeft: active && endsAt
      ? Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS))
      : null,
  };
}

/**
 * Should the app turn this account away?
 *
 * The single rule. `dashboard-shell.tsx` and `header.tsx` both call it, and
 * `lib/billing/expiry.ts` is pinned to the same decision, so the nightly job
 * can never mark an account expired while the app would still let it in.
 */
export function isLockedOut(
  account: AccountAccessState | null | undefined,
  now: Date,
): boolean {
  if (!account) return false;

  // Checked FIRST, and this is the whole design: a live extension lets the
  // tenant in even though the status still reads `expired`. The status is not
  // rewritten when somebody is given more time, so nothing has to be put back
  // when the extension runs out — and the founder's own figures keep counting
  // the account as the unpaid one it is.
  if (hasLiveExtension(account, now)) {
    // Except deactivated. That was a decision, not a lapse, and an extension
    // must not quietly reverse it.
    if (account.subscription_status === "deactivated") return true;
    return false;
  }

  if (BLOCKING_STATUSES.includes(account.subscription_status ?? "")) return true;

  const stops = lockoutAt(account);
  // `<` and not `<=`, matching the comparison the shell has always used.
  return stops ? stops.getTime() < now.getTime() : false;
}

/**
 * Was this a TRIAL rather than a paying customer?
 *
 * Only for WORDING — "Your free trial has ended" instead of "Your account is
 * expired". Saying "expired" to somebody who never subscribed reads like a
 * fault on our side, and the reply worth having from them is about buying.
 *
 * Lives here rather than in the shell so the shell holds no status comparison
 * at all. access.test.ts forbids one there, because a second hand-rolled copy
 * of the lockout rule is exactly how the first one drifted.
 *
 * Both spellings count: a lapsed trial keeps `trialing` until the nightly job
 * moves it to `expired`, and `expired` only ever means a lapsed trial — see
 * EXPIRABLE in lib/billing/expiry.ts.
 */
export function isTrialAccount(account: AccountAccessState): boolean {
  const status = account.subscription_status ?? "";
  return status === "trialing" || status === "expired";
}

/**
 * May this account's own admin press EXTEND TEMPORARY?
 *
 * PAID accounts only. Called by the expired screen to decide whether to show
 * the button at all, and by the route to decide whether to honour it — the
 * screen alone would be a suggestion, not a rule.
 */
export function canSelfExtend(account: AccountAccessState): boolean {
  if (account.deleted_at) return false;
  return SELF_EXTENDABLE_STATUSES.includes(account.subscription_status ?? "");
}

/**
 * May OZZO grant this account more time from the superadmin screen?
 *
 * Anybody but a deactivated or deleted account. Separate from
 * `canSelfExtend` so the narrow rule and the wide one cannot be confused for
 * each other, and so neither can be enforced in one place and forgotten in the
 * other.
 */
export function canOzzoExtend(account: AccountAccessState): boolean {
  if (account.deleted_at) return false;
  return OZZO_EXTENDABLE_STATUSES.includes(account.subscription_status ?? "");
}

/**
 * Where a fresh extension should end.
 *
 * Counted from NOW, not from the expiry date: the customer pressing the button
 * is already locked out, possibly weeks after their date, and "7 days from your
 * expiry" would hand them an extension that ran out before they asked.
 *
 * It never shortens an extension that is already running longer.
 */
export function extensionEndsAt(account: AccountAccessState, now: Date, days = SELF_EXTEND_DAYS): Date {
  const fresh = new Date(now.getTime() + days * DAY_MS);
  const current = parseDate(account.extended_until);
  return current && current.getTime() > fresh.getTime() ? current : fresh;
}
