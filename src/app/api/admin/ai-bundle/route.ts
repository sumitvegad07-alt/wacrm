import { NextRequest, NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/auth/account";
import { requireSuperadmin, serviceClient } from "@/lib/auth/superadmin";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import {
  currentMonth,
  isAiBundleMissing,
  parseMonth,
  sortBundleCompanies,
  type BundleCompany,
  type BundleOverview,
  type BundlePack,
  type BundleUsage,
  type StoredBundleSettings,
} from "@/lib/admin/ai-bundle";

/**
 * Every live company with its AI Bundle settings, one month of use, and that
 * month's extra packs.
 *
 * Four separate reads joined here, not a PostgREST embed: the bundle tables
 * must not become one more relationship that a select on `accounts` can trip
 * over. Each is walked past the 1,000 row cap, including the usage function,
 * which PostgREST caps like any table.
 */
export async function GET(req: NextRequest) {
  try {
    await requireSuperadmin();

    const asked = req.nextUrl.searchParams.get("month");
    const month = asked === null ? currentMonth() : parseMonth(asked);
    if (!month) {
      return NextResponse.json({ error: "Month must look like 2026-12." }, { status: 400 });
    }

    const admin = serviceClient();
    const accounts = await fetchAllRows<AccountRow>((from, to) =>
      admin
        .from("accounts")
        .select("id, customer_id, name")
        .is("deleted_at", null)
        .order("id", { ascending: true })
        .range(from, to),
    );
    if (accounts.error) return NextResponse.json({ error: accounts.error }, { status: 400 });

    const { settings, packs, usage } = await readBundle(admin, `${month}-01`);
    const databaseMissing = isAiBundleMissing({ message: settings.error });
    if (settings.error && !databaseMissing) {
      return NextResponse.json({ error: settings.error }, { status: 400 });
    }

    // Without packs or usage the page still works: a company can be switched
    // off. So those failures travel beside the settings, not in place of them.
    const problems: string[] = [];
    if (!databaseMissing && packs.error) {
      problems.push(`The extra packs could not be loaded: ${packs.error}`);
    }
    if (!databaseMissing && usage.error) {
      problems.push(`The month's use could not be loaded: ${usage.error}`);
    }

    const settingsById = new Map(
      (settings.error ? [] : settings.rows).map(({ account_id, ...rest }) => [account_id, rest]),
    );
    const usageById = new Map(
      (usage.error ? [] : usage.rows).map((u) => [u.account_id, toUsage(u)]),
    );
    const packsById = new Map<string, BundlePack[]>();
    for (const p of packs.rows) {
      const list = packsById.get(p.account_id);
      if (list) list.push(p);
      else packsById.set(p.account_id, [p]);
    }

    const companies: BundleCompany[] = accounts.rows.map((a) => ({
      id: a.id,
      customer_id: a.customer_id,
      name: a.name,
      settings: settingsById.get(a.id) ?? null,
      usage: usageById.get(a.id) ?? null,
      packs: packs.error ? null : (packsById.get(a.id) ?? []),
    }));

    // Yes or no only. The values never leave the server. A voice note is turned
    // into text with one key and then read with the other, so it needs both.
    const photo = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
    const body: BundleOverview = {
      month,
      databaseMissing,
      problems,
      ready: { photo, voice: photo && Boolean(process.env.SARVAM_API_KEY?.trim()) },
      companies: sortBundleCompanies(companies),
    };
    return NextResponse.json(body);
  } catch (err) {
    return toErrorResponse(err);
  }
}

interface AccountRow {
  id: string;
  customer_id: string | null;
  name: string | null;
}
type SettingsRow = StoredBundleSettings & { account_id: string };
/** bigint and numeric columns can arrive as text. */
type UsageRow = { account_id: string; last_used_at: string | null } & Record<
  Exclude<keyof BundleUsage, "last_used_at">,
  number | string | null
>;

async function readBundle(admin: ReturnType<typeof serviceClient>, monthStart: string) {
  const [settings, packs, usage] = await Promise.all([
    fetchAllRows<SettingsRow>((from, to) =>
      admin
        .from("ai_bundle_accounts")
        .select(
          "account_id, enabled, ends_on, seats, entries_per_user, max_voice_seconds, strong_percent, note, updated_at",
        )
        .order("account_id", { ascending: true })
        .range(from, to),
    ),
    fetchAllRows<BundlePack>((from, to) =>
      admin
        .from("ai_bundle_packs")
        .select("id, account_id, month, entries, note, created_at")
        .eq("month", monthStart)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    fetchAllRows<UsageRow>((from, to) =>
      admin
        .rpc("ai_bundle_admin_usage", { p_month: monthStart })
        .order("account_id", { ascending: true })
        .range(from, to),
    ),
  ]);
  return { settings, packs, usage };
}

function toUsage(u: UsageRow): BundleUsage {
  const n = (v: number | string | null) => Number(v ?? 0);
  return {
    seats: n(u.seats),
    entry_limit: n(u.entry_limit),
    used: n(u.used),
    photo: n(u.photo),
    voice: n(u.voice),
    failed: n(u.failed),
    strong: n(u.strong),
    cost_paise: n(u.cost_paise),
    last_used_at: u.last_used_at,
  };
}
