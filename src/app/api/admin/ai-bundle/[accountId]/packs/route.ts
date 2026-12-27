import { NextRequest, NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireSuperadmin, serviceClient } from "@/lib/auth/superadmin";
import { recordAdminAccess } from "@/lib/admin/audit";
import { isUuid, validateBundlePack, type BundlePack } from "@/lib/admin/ai-bundle";
import { bundleDbError, DUPLICATE_KEY, findLiveAccount, invalid } from "../../shared";

type Context = { params: Promise<{ accountId: string }> };

const PACK_COLUMNS = "id, account_id, month, entries, note, created_at";

/**
 * Add extra entries for one company, for this month or the next.
 *
 * The browser makes the id. When a reply is lost and the person presses Add
 * again, the same id comes back and the pack is not added a second time.
 */
export async function POST(req: NextRequest, { params }: Context) {
  try {
    const ctx = await requireSuperadmin();
    const admin = serviceClient();
    const { accountId } = await params;

    const notFound = await findLiveAccount(admin, accountId);
    if (notFound) return notFound;

    const checked = validateBundlePack(await req.json().catch(() => null));
    if (!checked.ok) return invalid(checked.errors);

    const { data: pack, error } = await admin
      .from("ai_bundle_packs")
      .insert({ account_id: accountId, ...checked.value, created_by: ctx.userId })
      .select(PACK_COLUMNS)
      .single();
    if (error?.code === DUPLICATE_KEY) {
      const { data, error: readErr } = await admin
        .from("ai_bundle_packs")
        .select(PACK_COLUMNS)
        .eq("id", checked.value.id)
        .maybeSingle();
      if (readErr) return bundleDbError(readErr);
      const stored = data as BundlePack | null;
      if (
        stored?.account_id === accountId.toLowerCase() &&
        stored.month === checked.value.month &&
        stored.entries === checked.value.entries
      ) {
        // Already added, and already in the audit log.
        return NextResponse.json({ ok: true, pack: stored });
      }
      return NextResponse.json(
        { error: "This pack was not added. Check the list and add it again." },
        { status: 409 },
      );
    }
    if (error) return bundleDbError(error);

    await recordAdminAccess(admin, ctx, {
      action: "add_ai_bundle_pack",
      table: "ai_bundle_packs",
      targetAccountId: accountId,
      filters: { before: null, after: pack },
      rowCount: 1,
    });

    return NextResponse.json({ ok: true, pack }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/** Remove one pack: DELETE .../packs?packId=<id>. */
export async function DELETE(req: NextRequest, { params }: Context) {
  try {
    const ctx = await requireSuperadmin();
    const admin = serviceClient();
    const { accountId } = await params;

    const notFound = await findLiveAccount(admin, accountId);
    if (notFound) return notFound;

    const packId = req.nextUrl.searchParams.get("packId");
    const noPack = () => NextResponse.json({ error: "Pack not found" }, { status: 404 });
    if (!isUuid(packId)) return noPack();

    // Deleted and read back in one statement, so the log holds exactly the row
    // that went, and two clicks cannot both report a removal. Matching on the
    // company too means an id from another company removes nothing.
    const { data: removed, error } = await admin
      .from("ai_bundle_packs")
      .delete()
      .eq("id", packId)
      .eq("account_id", accountId)
      .select(PACK_COLUMNS)
      .maybeSingle();
    if (error) return bundleDbError(error);
    if (!removed) return noPack();

    await recordAdminAccess(admin, ctx, {
      action: "remove_ai_bundle_pack",
      table: "ai_bundle_packs",
      targetAccountId: accountId,
      filters: { before: removed, after: null },
      rowCount: 1,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
