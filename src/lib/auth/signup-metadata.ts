// ============================================================
// What a public sign-up is allowed to put into raw_user_meta_data.
//
// `handle_new_user()` reads this metadata and provisions a whole tenant from
// it — the account row, its Customer ID, its subscription_plan and module
// settings — and two of the keys it understands are instructions, not facts:
//
//   member_of_account     "this login belongs to account <uuid>" → the trigger
//                         skips provisioning and the profile lands inside
//                         somebody else's tenant.
//   skip_account_provision  "make no account at all".
//
// So the sign-up form must never be able to pass metadata through verbatim.
// This whitelist is the gate: five fields, each coerced, everything else
// dropped. See [[partner-portal-auth-trigger-trap]] for what the trigger does
// with the two keys above.
// ============================================================

import { isNewPlan, type PlanId } from "@/lib/plans/catalog";

export interface SignupInput {
  full_name?: unknown;
  company_name?: unknown;
  sales_users?: unknown;
  phone?: unknown;
  plan?: unknown;
}

export interface SignupMetadata {
  full_name: string;
  company_name: string;
  sales_users: number | null;
  phone: string;
  /** Present only for a recognised plan code; absent → the trigger uses CRM. */
  plan?: PlanId;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A positive whole number of seats, or null when nothing usable was sent. */
function seats(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n)) return null;
  const whole = Math.floor(n);
  return whole > 0 ? whole : null;
}

export function buildSignupMetadata(input: SignupInput): SignupMetadata {
  const plan = text(input.plan).toUpperCase();

  return {
    full_name: text(input.full_name),
    company_name: text(input.company_name),
    sales_users: seats(input.sales_users),
    phone: text(input.phone),
    ...(isNewPlan(plan) ? { plan } : {}),
  };
}
