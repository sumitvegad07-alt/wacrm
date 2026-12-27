import { NextRequest, NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireSuperadmin, serviceClient } from "@/lib/auth/superadmin";
import { recordAdminAccess } from "@/lib/admin/audit";
import {
  changedSettings,
  readSettingsVersion,
  validateBundleSettings,
  type StoredBundleSettings,
} from "@/lib/admin/ai-bundle";
import { bundleDbError, DUPLICATE_KEY, findLiveAccount, invalid, settingsChanged } from "../shared";

/**
 * Switch the AI Bundle on or off for one company, and set its limits.
 *
 * The form sends every field, so a form opened before somebody else's save
 * would put all of the old values back. It therefore says which version it was
 * opened on, and a different one answers 409.
 */
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ accountId: string }> },
) {
  try {
    const ctx = await requireSuperadmin();
    const admin = serviceClient();
    const { accountId } = await params;

    const notFound = await findLiveAccount(admin, accountId);
    if (notFound) return notFound;

    const body: unknown = await req.json().catch(() => null);
    const checked = validateBundleSettings(body);
    if (!checked.ok) return invalid(checked.errors);
    const version = readSettingsVersion(body);
    if (version === undefined) return invalid({ form: "Send the version of the settings." });

    const { data, error: readErr } = await admin
      .from("ai_bundle_accounts")
      .select(
        "enabled, ends_on, seats, entries_per_user, max_voice_seconds, strong_percent, note, updated_at",
      )
      .eq("account_id", accountId)
      .maybeSingle();
    if (readErr) return bundleDbError(readErr);
    const current = data as StoredBundleSettings | null;
    if ((current?.updated_at ?? null) !== version) return settingsChanged();

    const change = changedSettings(current, checked.value);
    if (!change) return NextResponse.json({ ok: true, changed: {} });

    const values = {
      ...checked.value,
      updated_at: new Date().toISOString(),
      updated_by: ctx.userId,
    };
    // The same condition again on the write itself, for a save that lands
    // between the read above and here.
    if (version === null) {
      const { error } = await admin
        .from("ai_bundle_accounts")
        .insert({ account_id: accountId, ...values });
      if (error?.code === DUPLICATE_KEY) return settingsChanged();
      if (error) return bundleDbError(error);
    } else {
      const { data: written, error } = await admin
        .from("ai_bundle_accounts")
        .update(values)
        .eq("account_id", accountId)
        .eq("updated_at", version)
        .select("account_id");
      if (error) return bundleDbError(error);
      if (!written?.length) return settingsChanged();
    }

    await recordAdminAccess(admin, ctx, {
      action: "update_ai_bundle",
      table: "ai_bundle_accounts",
      targetAccountId: accountId,
      filters: change,
      rowCount: 1,
    });

    return NextResponse.json({ ok: true, changed: change.after });
  } catch (err) {
    return toErrorResponse(err);
  }
}
