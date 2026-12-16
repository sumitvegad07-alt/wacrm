import { NextRequest, NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireSuperadmin, serviceClient } from "@/lib/auth/superadmin";
import { tallySeats } from "@/lib/billing/seats";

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
        "id, customer_id, name, industry, subscription_status, subscription_plan, subscription_expires_at, user_count, addons, deleted_at, created_at, profiles(full_name, email, account_role, status)",
      );
    if (!includeDeleted) query = query.is("deleted_at", null);

    const { data, error } = await query.order("created_at", { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    const companies = (data ?? []).map((c: any) => {
      const members = Array.isArray(c.profiles) ? c.profiles : [];
      const owner =
        members.find((m: any) => m.account_role === "owner") ?? members[0] ?? null;
      return {
        id: c.id,
        customer_id: c.customer_id,
        name: c.name,
        industry: c.industry,
        subscription_status: c.subscription_status,
        subscription_plan: c.subscription_plan,
        created_at: c.created_at,
        subscription_expires_at: c.subscription_expires_at,
        addons: c.addons ?? [],
        deleted_at: c.deleted_at,
        owner_name: owner?.full_name ?? null,
        owner_email: owner?.email ?? null,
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
