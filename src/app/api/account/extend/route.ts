// ============================================================
// EXTEND TEMPORARY — the button on the expired screen.
//
// The founder's design, 2026-12-23: a customer whose subscription has run out
// presses the button, confirms their company name, phone and admin email, and
// gets 7 more days. Once.
//
// ── Who may call it ──
//
// An ADMIN of a PAID account, and the account's own admin only. The caller is
// identified from their own session (requireRole), never from anything the
// request body claims — the body carries contact details, not an account id,
// so there is nothing in it to forge.
//
// Note the caller is, by definition, someone the app is currently refusing to
// let in. That is fine and is the point: the lockout is a UI decision made by
// dashboard-shell.tsx, while the session itself is perfectly valid. What this
// route must NOT do is let that fact widen into anything else, so it writes one
// column on one account and nothing more.
//
// ── Why the service-role key ──
//
// `accounts.extended_until` is a guarded commercial column: the trigger from
// 20261223120000 refuses it from `authenticated`, precisely so a tenant admin
// cannot PATCH their own row and extend themselves forever. The service key is
// how the grant is made, and the order of operations here is the whole
// protection — identify the caller on their OWN session first, decide, and only
// then reach for the key, scoped to the account that session proved.
// ============================================================

import { NextRequest, NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { serviceClient } from "@/lib/auth/superadmin";
import {
  SELF_EXTEND_DAYS,
  extensionEndsAt,
  canSelfExtend,
  isLockedOut,
  type AccountAccessState,
} from "@/lib/billing/access";
import { isUndefinedColumn } from "@/lib/auth/account-select";

/** Trim, cap, and refuse what is really blank. Returns null if unusable. */
function field(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (v.length === 0 || v.length > max) return null;
  return v;
}

export async function POST(req: NextRequest) {
  try {
    // Admin of the account. A salesman cannot commit the company to anything,
    // and this is a commercial request with the company's name on it.
    const ctx = await requireRole("admin");

    const body = await req.json().catch(() => ({}));
    const companyName = field(body.companyName, 200);
    const contactNumber = field(body.contactNumber, 40);
    const contactEmail = field(body.contactEmail, 200);

    if (!companyName || !contactNumber || !contactEmail) {
      return NextResponse.json(
        { error: "Please fill in your company name, contact number and email address." },
        { status: 400 },
      );
    }
    // Deliberately loose: the point of the field is that the founder can reach
    // them, and refusing an unusual-looking address would block a real customer
    // for no gain. A wrong address costs a phone call; a refused extension
    // costs the customer their working day.
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactEmail)) {
      return NextResponse.json({ error: "That email address does not look right." }, { status: 400 });
    }

    const admin = serviceClient();

    // Read through the service key, scoped to the account the SESSION proved.
    const { data: account, error: readErr } = await admin
      .from("accounts")
      .select("id, name, subscription_status, subscription_expires_at, extended_until, deleted_at")
      .eq("id", ctx.accountId)
      .maybeSingle();

    if (isUndefinedColumn(readErr)) {
      // The column arrives when the founder pastes migration 20261223120000,
      // which is after this deploy. Said plainly rather than as a 500: the
      // customer is locked out and needs to know a phone call is the way.
      return NextResponse.json(
        {
          error:
            "Temporary extension is not switched on yet. Please contact OZZO support and we will restore your access.",
        },
        { status: 503 },
      );
    }
    if (readErr) return NextResponse.json({ error: readErr.message }, { status: 400 });
    if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });

    const state = account as unknown as AccountAccessState & { id: string; name: string };
    const now = new Date();

    // PAID accounts only ("Paid accounts only", founder, 2026-12-24). Checked
    // here and not only on the screen: the screen hiding a button is a
    // suggestion, this is the rule. A trial, or an account OZZO deactivated,
    // gets the same answer — pointing at a person, which is the outcome the
    // founder wants from a trial anyway.
    if (!canSelfExtend(state)) {
      return NextResponse.json(
        {
          error:
            "This account cannot be extended from here. Please contact OZZO to renew your subscription.",
        },
        { status: 403 },
      );
    }

    // Nothing to extend. Not an error worth alarming anybody about — most
    // likely they pressed it in a stale tab after being renewed.
    if (!isLockedOut(state, now)) {
      return NextResponse.json(
        { ok: true, alreadyActive: true, message: "Your account is already active." },
        { status: 200 },
      );
    }

    const until = extensionEndsAt(state, now, SELF_EXTEND_DAYS);

    // The record goes in FIRST, because its unique index is what enforces
    // "once per subscription period". If the row is refused, no extension is
    // granted — the opposite order would hand out the time and then discover
    // it was not allowed.
    const { error: recordErr } = await admin.from("subscription_extensions").insert({
      account_id: state.id,
      company_name: companyName,
      contact_number: contactNumber,
      contact_email: contactEmail,
      requested_by: ctx.userId,
      expires_before: state.subscription_expires_at,
      status_before: state.subscription_status,
      extended_until: until.toISOString(),
      source: "self",
    });

    if (recordErr) {
      // 23505 is the one-per-period index. It is the expected answer to a
      // second press, not a fault, so it gets the sentence a person can act on.
      if (recordErr.code === "23505") {
        return NextResponse.json(
          {
            code: "already_extended",
            error:
              "You have already used your temporary extension for this period. Please contact OZZO to renew your subscription.",
          },
          { status: 409 },
        );
      }
      if (recordErr.code === "42P01") {
        return NextResponse.json(
          {
            error:
              "Temporary extension is not switched on yet. Please contact OZZO support and we will restore your access.",
          },
          { status: 503 },
        );
      }
      return NextResponse.json({ error: recordErr.message }, { status: 400 });
    }

    const { error: writeErr } = await admin
      .from("accounts")
      .update({ extended_until: until.toISOString() })
      .eq("id", state.id);

    if (writeErr) {
      return NextResponse.json({ error: writeErr.message }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      extendedUntil: until.toISOString(),
      days: SELF_EXTEND_DAYS,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
