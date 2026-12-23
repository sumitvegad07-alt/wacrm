import { NextRequest, NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireSuperadmin, serviceClient } from "@/lib/auth/superadmin";
import { tallySeats } from "@/lib/billing/seats";
import { pickMainAdmin } from "@/lib/admin/company-contact";
import { isUndefinedColumn } from "@/lib/auth/account-select";

/**
 * Cross-tenant company list for the superadmin panel.
 *
 * One account == one Customer ID. Team members (salesmen, agents) are profiles
 * under that account, never separate accounts, so they are surfaced here as a
 * user count and shown in full on the company detail screen — not as their own
 * rows.
 *
 * Goes through the service-role key (after the superadmin guard) so counts and
 * owner info are correct regardless of RLS, and soft-deleted accounts are
 * excluded.
 */
export async function GET(req: NextRequest) {
  try {
    await requireSuperadmin();
    const admin = serviceClient();

    // Billing needs the terms and the soft-deleted ones too; the company list
    // does not. One route, because both are "every company, service-role".
    const includeDeleted = req.nextUrl.searchParams.get("includeDeleted") === "1";

    let query = admin
      .from("accounts")
      .select(
        // `owner_user_id` and the profile's `user_id`/`phone`/`mobile` were added
        // 2026-12-21: the list named the main admin but gave no way to reach
        // them, and the owner was being guessed from row order.
        "id, customer_id, name, owner_user_id, industry, subscription_status, subscription_plan, subscription_expires_at, user_count, addons, deleted_at, created_at, profiles(user_id, full_name, email, phone, mobile, account_role, status)",
      );
    if (!includeDeleted) query = query.is("deleted_at", null);

    const { data, error } = await query.order("created_at", { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    // Grace allowances, in a SEPARATE query on purpose. Putting `grace_days`
    // in the select above would make this route — the whole company list —
    // fail on any database where migration 20261223120000 has not been pasted
    // yet, and the founder pastes it after the deploy. A missing column here
    // just means every account is on the standard policy, which is true.
    const { data: graceRows, error: graceErr } = await admin
      .from("accounts")
      .select("id, grace_days");
    const graceById = new Map<string, number | null>(
      isUndefinedColumn(graceErr)
        ? []
        : ((graceRows ?? []) as { id: string; grace_days: number | null }[]).map((g) => [
            g.id,
            g.grace_days,
          ]),
    );

    const companies = (data ?? []).map((c: any) => {
      const members = Array.isArray(c.profiles) ? c.profiles : [];
      // `accounts.owner_user_id` is the authority on who signed the company up;
      // the old `account_role === 'owner'` scan is only the fallback for rows
      // written before that column was populated. One shared rule with the
      // company detail screen, so the two can never name different people.
      const owner = pickMainAdmin(members, c.owner_user_id);
      return {
        id: c.id,
        customer_id: c.customer_id,
        name: c.name,
        industry: c.industry,
        subscription_status: c.subscription_status,
        subscription_plan: c.subscription_plan,
        created_at: c.created_at,
        subscription_expires_at: c.subscription_expires_at,
        // The grace OVERRIDE, not the effective allowance: undefined/null means
        // "the standard", and only lib/billing/access.ts gets to say what that
        // is. Sending a resolved number would put the policy in two places.
        grace_days: graceById.get(c.id) ?? null,
        addons: c.addons ?? [],
        deleted_at: c.deleted_at,
        owner_name: owner?.full_name ?? null,
        owner_email: owner?.email ?? null,
        // From the sign-up form. `mobile` is the separate HR column, used only
        // when no sign-up phone was captured.
        owner_phone: owner?.phone ?? owner?.mobile ?? null,
        // Three different numbers. `user_count` is how many people are on the
        // account at all; `billable_user_count` is how many of them hold a paid
        // seat (deactivated people do not — see src/lib/billing/seats.ts), and
        // that is the one the app's limit check compares; `seat_count` is how
        // many seats the company is billed for, which revenue is computed from.
        user_count: members.length,
        billable_user_count: tallySeats(members.map((m: any) => m.status)).used,
        seat_count: c.user_count ?? 0,
      };
    });

    return NextResponse.json({ companies });
  } catch (err) {
    return toErrorResponse(err);
  }
}
