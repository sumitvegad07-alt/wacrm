import { NextRequest, NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireSuperadmin, requireFounder, serviceClient } from "@/lib/auth/superadmin";

/**
 * Cross-tenant user list for the superadmin panel.
 *
 * Every superadmin screen that needs other tenants' profiles comes through
 * here, because the browser cannot read them any more: `profiles_select` is
 * account-scoped again (see migration 20261016120000). It used to carry an
 * `OR is_superadmin()` branch, which also fired inside the ordinary tenant
 * admin area and showed the founder every tenant's staff — in the Employees
 * list and in every owner / assignee picker.
 *
 * Query params:
 *   - `accountId` — only that company's profiles, for the company detail screen.
 *   - `count=1`   — return just `{ count }`, for the dashboard tile.
 */
export async function GET(req: NextRequest) {
  try {
    await requireSuperadmin();
    const admin = serviceClient();

    const accountId = req.nextUrl.searchParams.get("accountId");
    const countOnly = req.nextUrl.searchParams.get("count") === "1";

    if (countOnly) {
      let countQuery = admin
        .from("profiles")
        .select("id", { count: "exact", head: true });
      if (accountId) countQuery = countQuery.eq("account_id", accountId);

      const { count, error } = await countQuery;
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ count: count ?? 0 });
    }

    // `employee_roles(name)` is the role a human actually has — "Admin",
    // "Sales Executive", or whatever the account's admin named it. It is
    // the only role these screens may print; `account_role` rides along
    // purely as the full-access flag used for sorting and as a fallback
    // (see lib/auth/display-role.ts). `profiles.employee_role_id` is the
    // single FK between these two tables (migration 054), so this embed
    // is unambiguous to PostgREST.
    let query = admin
      .from("profiles")
      .select(
        // `user_id`, `phone`, `mobile`, `designation` and `status` were added
        // 2026-12-21 for the company detail screen: a new sign-up arrived and
        // there was no way to ring them from the panel. `user_id` is what
        // matches `accounts.owner_user_id`, so the person who signed the
        // company up can be identified rather than guessed from row order.
        "id, user_id, full_name, email, phone, mobile, designation, status, created_at, account_role, is_superadmin, account_id, accounts(name), employee_roles(name)",
      );

    if (accountId) query = query.eq("account_id", accountId);

    const { data, error } = await query.order("email");

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    // Flatten the embed so every consumer reads one plain `role_name`
    // field and nobody has to guess whether PostgREST handed back an
    // object or an array.
    const users = (data ?? []).map((row) => {
      const embedded = (row as { employee_roles?: unknown }).employee_roles;
      const roleRow = Array.isArray(embedded) ? embedded[0] : embedded;
      const roleName =
        roleRow && typeof roleRow === "object" && "name" in roleRow
          ? ((roleRow as { name: string | null }).name ?? null)
          : null;
      return { ...row, role_name: roleName };
    });

    return NextResponse.json({ users });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * Grant or revoke platform superadmin. The `is_superadmin` column is no longer
 * writable by `authenticated` (see migration 20260818200000), so this is the
 * only path that can change it — and now only the platform founder may call it.
 */
// The status vocabulary is fixed by profiles_status_check
// (20260823120000). Listed here so a wrong value is refused with a sentence
// instead of a Postgres constraint error.
const USER_STATUSES = ["active", "inactive", "suspended", "terminated"] as const;

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireFounder();
    const { id, is_superadmin, status } = await req.json();

    const changingFlag = typeof is_superadmin === "boolean";
    const changingStatus = status !== undefined;

    if (!id || (!changingFlag && !changingStatus)) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (changingStatus && !(USER_STATUSES as readonly string[]).includes(status)) {
      return NextResponse.json(
        { error: `Unknown status. Expected one of: ${USER_STATUSES.join(", ")}` },
        { status: 400 },
      );
    }

    const admin = serviceClient();

    // Refuse to strip your own flag — that would lock the last superadmin out
    // of the panel with no way back in short of a SQL console.
    const { data: target } = await admin
      .from("profiles")
      .select("user_id")
      .eq("id", id)
      .single();

    if (target?.user_id === ctx.userId && changingFlag && !is_superadmin) {
      return NextResponse.json(
        { error: "You cannot remove your own superadmin access" },
        { status: 400 },
      );
    }

    // The same reasoning for status: switching your own profile to anything
    // but active would end your access to the panel, and nothing in the UI
    // could put it back.
    if (target?.user_id === ctx.userId && changingStatus && status !== "active") {
      return NextResponse.json(
        { error: "You cannot switch your own account off" },
        { status: 400 },
      );
    }

    // Only what was actually sent. A status change must not quietly rewrite
    // the superadmin flag to `undefined`, and vice versa.
    //
    // SEATS: `inactive` and `terminated` FREE the seat; `suspended` does not,
    // because a suspension is temporary and the company is still billed.
    // See src/lib/billing/seats.ts -- this route is now a second way to
    // change that number, so the two must agree.
    const patch: Record<string, unknown> = {};
    if (changingFlag) patch.is_superadmin = is_superadmin;
    if (changingStatus) patch.status = status;

    const { error } = await admin
      .from("profiles")
      .update(patch)
      .eq("id", id);

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
