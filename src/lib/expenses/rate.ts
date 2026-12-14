// ============================================================
// Is this expense type charged per kilometre?
//
// One question, asked in six places, and every one of them asked it as
// `is_per_km !== 'NO'` — which is TRUE for null. The column is nullable
// (migration 058 gives it `DEFAULT 'NO'`, not NOT NULL), and PostgREST fills
// a missing key with NULL rather than the column default when several rows go
// in as one array: the demo seed lists Food, Hotel and Mobile Recharge without
// `is_per_km` beside two travel rows that set it, so all three landed with
// is_per_km NULL, rate_per_km NULL.
//
// What the founder saw on 2026-12-14, in the middle of the demo film, was
// "Rate: ₹null/km (null)" under Food — at the exact moment the voice-over said
// "Regular Expense, like food or a hotel". Clicking Edit on that row threw, as
// well: `et.rate_per_km.toString()` on null.
//
// `types/index.ts` declared the three columns non-nullable, so tsc had nothing
// to say about any of it. They are nullable now, which is why this file exists:
// one place that answers the question, so `!== 'NO'` is never written again.
// ============================================================

import type { IsPerKm } from "@/types";

/** The shape this module needs: anything carrying the per-km columns. */
export interface PerKmFields {
  is_per_km?: IsPerKm | null;
  rate_per_km?: number | null;
  default_amount?: number | null;
  allowance_type?: string | null;
}

/**
 * True only when the type really is charged by distance.
 *
 * NULL means "never configured", which is the same answer as 'NO' — not the
 * opposite of it.
 */
export function isPerKmRate(type: PerKmFields | null | undefined): boolean {
  const v = type?.is_per_km;
  return v === "SYSTEM" || v === "USER";
}

/** Who sets the rate, or null when the type is not per-km at all. */
export function perKmSource(type: PerKmFields | null | undefined): IsPerKm | null {
  return isPerKmRate(type) ? (type?.is_per_km as IsPerKm) : null;
}

/** The ₹/km to apply, 0 when unset. Never NaN, never null. */
export function ratePerKm(type: PerKmFields | null | undefined): number {
  return Number(type?.rate_per_km ?? 0) || 0;
}

/** The flat amount to apply, 0 when unset. Never NaN, never null. */
export function defaultAmount(type: PerKmFields | null | undefined): number {
  return Number(type?.default_amount ?? 0) || 0;
}

/**
 * The one-line rate summary under an expense type's name in Expense Settings.
 *
 * A pure function so the exact string the founder read on screen is under
 * test: "Rate: ₹null/km (null)" is a failing assertion here, not something
 * only a human can notice.
 */
export function expenseRateLabel(type: PerKmFields | null | undefined): string {
  return isPerKmRate(type)
    ? `Rate: ₹${ratePerKm(type)}/km (${perKmSource(type)})`
    : `Default: ₹${defaultAmount(type)}`;
}
