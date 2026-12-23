// ============================================================
// Mark lapsed subscriptions expired. Runs nightly via Vercel Cron.
//
// Guarded exactly like /api/cron/retention: Vercel sends
// `Authorization: Bearer $CRON_SECRET`, and with no secret set the route
// refuses rather than defaulting to open. CRON_SECRET is already configured on
// the production project, so this needs no new environment variable.
//
// ── No preview mode, unlike retention, and that is deliberate ──
//
// Retention DELETES rows, so it previews for weeks before it is trusted. This
// writes one reversible column on accounts the app is already locking out, and
// the founder can set any of them back from the superadmin screen in a click.
// A preview switch here would only mean the status column kept lying while
// somebody remembered to flip it.
//
// `?preview=1` still answers with the list and writes nothing, so the founder
// (or a session) can see what tonight would do without waiting for tonight.
// ============================================================

import { NextRequest, NextResponse } from "next/server";

import { serviceClient } from "@/lib/auth/superadmin";
import { isUndefinedColumn } from "@/lib/auth/account-select";
import { accountsToExpire, EXPIRED_STATUS, type ExpiryCandidate } from "@/lib/billing/expiry";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const preview = req.nextUrl.searchParams.get("preview") === "1";
  const admin = serviceClient();

  // Only the accounts that could possibly qualify: a date set, and a status
  // the job moves out of. The real decision still happens in
  // accountsToExpire(), which is the tested one — this filter exists so a
  // tenant book of any size costs one small query, not a full table read.
  //
  // NOTE the date filter is deliberately LOOSER than the decision. It asks for
  // everything already past its expiry, including the customers still inside a
  // temporary extension; accountsToExpire() then leaves those alone. The filter
  // cannot narrow further, because the cut-off differs per account, and SQL
  // here has no business knowing the rule — there is one, in
  // lib/billing/access.ts.
  //
  // `extended_until` is selected through a ladder, like every additive column
  // in this codebase: it arrives when the founder pastes migration
  // 20261223120000, which is AFTER this deploy. Without the retry, the first
  // night would fail with 42703 and nothing would be expired at all.
  const selectRow = (cols: string) =>
    admin
      .from("accounts")
      .select(cols)
      // Trials only, matching EXPIRABLE in lib/billing/expiry.ts. A lapsed
      // PAID account deliberately keeps `active` so it keeps the EXTEND
      // TEMPORARY button — see the comment there, which explains why that is
      // the only thing distinguishing a paid account from a trial afterwards.
      .in("subscription_status", ["trialing"])
      .not("subscription_expires_at", "is", null)
      .is("deleted_at", null)
      .lt("subscription_expires_at", new Date().toISOString())
      // 5,000 rather than PostgREST's default 1,000, which truncates in silence.
      .range(0, 4999);

  const BASE = "id, name, subscription_status, subscription_expires_at, deleted_at";
  let { data, error } = await selectRow(`${BASE}, extended_until`);
  if (isUndefinedColumn(error)) {
    // No extension column yet, so nobody has an extension — which is true, and
    // leaves this job behaving exactly as it did before the feature existed.
    ({ data, error } = await selectRow(BASE));
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const lapsed = accountsToExpire(
    // `as unknown` because the select list is a variable (the grace ladder
    // above), so PostgREST cannot infer the row shape from a literal.
    ((data ?? []) as unknown) as ExpiryCandidate[],
    new Date(),
  );

  const expired = lapsed.map((a) => ({ id: a.id, name: a.name ?? "" }));

  if (preview || expired.length === 0) {
    return NextResponse.json({ ok: true, preview, count: expired.length, expired });
  }

  // One statement for the whole batch. The ids come from the decision above,
  // never from a repeat of the date filter, so what is written is exactly what
  // was reported — the same rule the retention job follows about deleting by
  // id rather than by timestamp.
  const { error: writeError } = await admin
    .from("accounts")
    .update({ subscription_status: EXPIRED_STATUS })
    .in(
      "id",
      expired.map((a) => a.id),
    );

  if (writeError) {
    return NextResponse.json({ error: writeError.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, preview: false, count: expired.length, expired });
}
