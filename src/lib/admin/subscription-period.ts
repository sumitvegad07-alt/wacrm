// ============================================================
// How a subscription's period reads in the superadmin companies list.
//
// The founder asked to see the period on that table. Two stored facts make it
// up, and neither is invented here:
//
//   accounts.created_at              when they signed up
//   accounts.subscription_expires_at when the current period ends
//
// There is no start-of-period column on `accounts`, so this does NOT pretend
// to know when a renewal began — it shows the signup date as the start of the
// relationship and the expiry as the end of what is paid for. His renewal
// register (`platform_subscriptions`) does hold real per-period start dates,
// but it is a hand-kept book that most accounts have no row in, and a column
// that is accurate for some tenants and silently wrong for the rest is worse
// than one that is plainly one thing.
//
// `daysLeft` is counted in whole IST days rather than in milliseconds, because
// "expires today" and "expired yesterday" are what somebody reads off a
// screen — a subscription ending at 23:00 tonight is not "0.4 days left".
// ============================================================

export const IST = "Asia/Kolkata";

export interface SubscriptionPeriod {
  /** The expiry as a short date, or null when there is no expiry at all. */
  endLabel: string | null;
  /** Whole IST days until expiry. Negative once past. Null with no expiry. */
  daysLeft: number | null;
  /** What to say about the time remaining, in the founder's own words. */
  note: string;
  /** How urgent that note is, for the colour the cell uses. */
  tone: "none" | "ok" | "soon" | "over";
}

/** A Date as yyyy-mm-dd in IST, which is the day a person in India sees. */
function istDay(value: Date): string {
  // en-CA formats as yyyy-mm-dd, which sorts and subtracts cleanly.
  return value.toLocaleDateString("en-CA", { timeZone: IST });
}

/** Whole days from one IST calendar day to another. */
function daysBetween(fromDay: string, toDay: string): number {
  const from = Date.parse(`${fromDay}T00:00:00Z`);
  const to = Date.parse(`${toDay}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

/** A date as "23 Dec 2026", in IST. */
export function formatDay(value: string | null | undefined): string {
  if (!value) return "—";
  const t = Date.parse(value);
  if (Number.isNaN(t)) return "—";
  return new Date(t).toLocaleDateString("en-IN", {
    timeZone: IST,
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * The period as the table shows it.
 *
 * `now` is passed in rather than read, so the wording is testable and a run at
 * 23:55 IST cannot disagree with the same run a minute later for any reason
 * but the date genuinely turning over.
 */
export function describePeriod(
  expiresAt: string | null | undefined,
  now: Date,
): SubscriptionPeriod {
  if (!expiresAt) {
    // The superadmin screen promises "leave blank for no expiry", and the
    // dashboard shell keeps that promise, so this is a real state and not
    // missing data.
    return { endLabel: null, daysLeft: null, note: "No expiry", tone: "none" };
  }

  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) {
    return { endLabel: null, daysLeft: null, note: "Date not readable", tone: "none" };
  }

  const daysLeft = daysBetween(istDay(now), istDay(new Date(t)));

  if (daysLeft < 0) {
    const over = Math.abs(daysLeft);
    return {
      endLabel: formatDay(expiresAt),
      daysLeft,
      note: over === 1 ? "Ended yesterday" : `Ended ${over} days ago`,
      tone: "over",
    };
  }

  if (daysLeft === 0) {
    return { endLabel: formatDay(expiresAt), daysLeft, note: "Ends today", tone: "soon" };
  }

  return {
    endLabel: formatDay(expiresAt),
    daysLeft,
    // 15 days is the window the in-app renewal notice already uses, so the
    // list turns amber exactly when the customer starts being warned.
    note: daysLeft === 1 ? "1 day left" : `${daysLeft} days left`,
    tone: daysLeft <= 15 ? "soon" : "ok",
  };
}
