import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// ============================================================
// The three AI Bundle admin routes, against a small in-memory database.
//
// requireSuperadmin() is the REAL one: only the two Supabase clients under it
// are faked, so "a non-superadmin is refused" is a test of the actual guard.
// The fake answers at most 1,000 rows per request, silently, like PostgREST. It
// also returns only the columns asked for, refuses a column that does not
// exist, a range without an order, and a second row with the same key.
// ============================================================

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  usage: [] as Record<string, unknown>[],
  rpcArgs: [] as unknown[],
  errors: {} as Record<string, { code?: string; message: string }>,
  writes: [] as { table: string; kind: string; row: unknown }[],
  serviceClients: 0,
  /** Runs once, just before the next write: somebody else getting in first. */
  beforeWrite: null as (() => void) | null,
}));
const session = vi.hoisted(() => ({ user: null as { id: string; email: string } | null, superadmin: false }));

vi.mock("@/lib/supabase/server", () => ({
  requestAuthMode: async () => ({ mode: "cookie" }),
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user } }) },
    from: () => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: { is_superadmin: session.superadmin } }) }),
      }),
    }),
  }),
}));

vi.mock("@supabase/supabase-js", () => {
  const COLUMNS: Record<string, string> = {
    accounts: "id customer_id name deleted_at",
    ai_bundle_accounts:
      "account_id enabled ends_on seats entries_per_user max_voice_seconds strong_percent note updated_at updated_by",
    ai_bundle_packs: "id account_id month entries note created_at created_by",
    ai_bundle_admin_usage:
      "account_id seats entry_limit used photo voice failed strong cost_paise last_used_at",
    superadmin_audit_log:
      "id actor_user_id actor_email action table_name target_account_id filters row_count",
  };
  const KEY: Record<string, string> = { ai_bundle_accounts: "account_id" };

  class Query {
    private filters: ((r: Record<string, unknown>) => boolean)[] = [];
    private span: [number, number] | null = null;
    private ordered = false;
    private kind = "select";
    private columns: string[] | null = null;
    private payload: Record<string, unknown> = {};
    constructor(private name: string, private source: () => Record<string, unknown>[]) {}
    private known() { return COLUMNS[this.name].split(" "); }
    select(columns: string) { this.columns = columns.split(",").map((c) => c.trim()); return this; }
    order() { this.ordered = true; return this; }
    eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v); return this; }
    is(k: string, v: unknown) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
    range(a: number, b: number) { this.span = [a, Math.min(b, a + 999)]; return this; }
    insert(row: Record<string, unknown>) { this.kind = "insert"; this.payload = row; return this; }
    update(row: Record<string, unknown>) { this.kind = "update"; this.payload = row; return this; }
    delete() { this.kind = "delete"; return this; }
    private run() {
      if (this.kind !== "select" && this.name !== "superadmin_audit_log") {
        const hook = db.beforeWrite;
        db.beforeWrite = null;
        hook?.();
      }
      const error = db.errors[this.name];
      if (error) return { data: null, error };
      const columns = this.columns ?? (this.kind === "select" ? this.known() : null);
      for (const c of [...(columns ?? []), ...Object.keys(this.payload)]) {
        if (!this.known().includes(c)) {
          return { data: null, error: { code: "42703", message: `column ${this.name}.${c} does not exist` } };
        }
      }
      if (this.span && !this.ordered) throw new Error(`${this.name}: range() without order()`);

      const rows = this.source();
      const key = KEY[this.name] ?? "id";
      const log = (row: unknown) => db.writes.push({ table: this.name, kind: this.kind, row });
      let hit = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.kind === "insert") {
        if (this.payload[key] !== undefined && rows.some((r) => r[key] === this.payload[key])) {
          return {
            data: null,
            error: { code: "23505", message: "duplicate key value violates unique constraint" },
          };
        }
        const row = { [key]: "99999999-9999-4999-8999-999999999999", ...this.payload };
        rows.push(row);
        log(this.payload);
        hit = [row];
      } else if (this.kind === "update") {
        for (const r of hit) {
          Object.assign(r, this.payload);
          log(this.payload);
        }
      } else if (this.kind === "delete") {
        for (const r of hit) {
          rows.splice(rows.indexOf(r), 1);
          log(r);
        }
      }
      const [from, to] = this.span ?? [0, 999];
      return {
        data: columns
          ? hit.slice(from, to + 1).map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])))
          : null,
        error: null,
      };
    }
    private one() {
      const r = this.run();
      return { data: r.data?.[0] ?? null, error: r.error };
    }
    async single() { return this.one(); }
    async maybeSingle() { return this.one(); }
    then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
      return Promise.resolve().then(() => this.run()).then(resolve, reject);
    }
  }
  return {
    createClient: () => {
      db.serviceClients += 1;
      return {
        from: (t: string) => new Query(t, () => (db.tables[t] ??= [])),
        rpc: (name: string, args: unknown) => {
          db.rpcArgs.push(args);
          return new Query(name, () => db.usage);
        },
      };
    },
  };
});

import { GET } from "./route";
import { PUT } from "./[accountId]/route";
import { DELETE, POST } from "./[accountId]/packs/route";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";
const PACK = "44444444-4444-4444-8444-444444444444";
const ADMIN = "55555555-5555-4555-8555-555555555555";

const NEW_PACK = "77777777-7777-4777-8777-777777777777";
// Microseconds, as PostgREST sends them. A JS Date would drop the last three.
const VERSION = "2026-12-20T05:00:00.123456+00:00";

/** Beta's settings as stored, sent back the way the form does. */
const settings = {
  enabled: true, entriesPerUser: 150, seats: 7, maxVoiceSeconds: 60,
  strongPercent: 30, endsOn: null, note: null, updatedAt: VERSION,
};
/** For Alpha, which has no row yet. */
const firstTime = { ...settings, seats: null, updatedAt: null };
const pack = { id: NEW_PACK, entries: 300, month: "2027-01", note: "Diwali" };

const req = (method: string, path = "", body?: unknown) =>
  new NextRequest(`http://localhost/api/admin/ai-bundle${path}`, {
    method,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
const ctx = (accountId: string) => ({ params: Promise.resolve({ accountId }) });
const put = (id: string, body: unknown) => PUT(req("PUT", `/${id}`, body), ctx(id));
const post = (id: string, body: unknown) => POST(req("POST", `/${id}/packs`, body), ctx(id));
const del = (id: string, pack: string) => DELETE(req("DELETE", `/${id}/packs?packId=${pack}`), ctx(id));

const auditRows = () =>
  db.writes.filter((w) => w.table === "superadmin_audit_log").map((w) => w.row as Row);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T06:00:00Z") });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("SARVAM_API_KEY", "");
  session.user = { id: ADMIN, email: "admin@example.com" };
  session.superadmin = true;
  db.tables = {
    accounts: [
      { id: A, customer_id: "C-1", name: "Alpha", deleted_at: null },
      { id: B, customer_id: "C-2", name: "Beta", deleted_at: null },
      { id: GONE, customer_id: "C-3", name: "Gone", deleted_at: "2026-01-01T00:00:00Z" },
    ],
    ai_bundle_accounts: [
      {
        account_id: B, enabled: true, ends_on: null, seats: 7, entries_per_user: 150,
        max_voice_seconds: 60, strong_percent: 30, note: null, updated_at: VERSION, updated_by: ADMIN,
      },
      { account_id: GONE, enabled: true, ends_on: null },
    ],
    ai_bundle_packs: [
      { id: PACK, account_id: B, month: "2026-12-01", entries: 500, note: null, created_at: "x" },
    ],
  };
  db.usage = [
    {
      account_id: B, seats: 4, entry_limit: 1100, used: 12, photo: 8, voice: 4,
      failed: 1, strong: 2, cost_paise: "345.5", last_used_at: "2026-12-26T10:00:00Z",
    },
  ];
  db.rpcArgs = [];
  db.errors = {};
  db.writes = [];
  db.serviceClients = 0;
  db.beforeWrite = null;
});

describe("who may use these routes", () => {
  const calls: [string, () => Promise<Response>][] = [
    ["GET list", () => GET(req("GET"))],
    ["PUT settings", () => put(B, { ...settings, enabled: false })],
    ["POST pack", () => post(B, pack)],
    ["DELETE pack", () => del(B, PACK)],
  ];

  it.each(calls)("%s refuses a person who is not a superadmin, and touches nothing", async (_n, call) => {
    session.superadmin = false;
    const res = await call();
    expect(res.status).toBe(403);
    expect(db.writes).toEqual([]);
    expect(db.serviceClients).toBe(0);
  });

  it.each(calls)("%s refuses a visitor who is not signed in, and touches nothing", async (_n, call) => {
    session.user = null;
    const res = await call();
    expect(res.status).toBe(401);
    expect(db.writes).toEqual([]);
    expect(db.serviceClients).toBe(0);
  });
});

describe("GET /api/admin/ai-bundle", () => {
  it("joins settings, usage and packs, bundle first, without deleted companies", async () => {
    const body = await (await GET(req("GET"))).json();
    expect(body.databaseMissing).toBe(false);
    expect(body.month).toBe("2026-12");
    expect(db.rpcArgs[0]).toEqual({ p_month: "2026-12-01" });
    expect(body.companies.map((c: Row) => c.name)).toEqual(["Beta", "Alpha"]);
    expect(body.companies[0].usage).toEqual({
      seats: 4, entry_limit: 1100, used: 12, photo: 8, voice: 4, failed: 1, strong: 2,
      cost_paise: 345.5, last_used_at: "2026-12-26T10:00:00Z",
    });
    expect(body.companies[0].packs).toHaveLength(1);
    expect(body.companies[1]).toMatchObject({ settings: null, usage: null, packs: [] });
  });

  it("asks for the chosen month only", async () => {
    const body = await (await GET(req("GET", "?month=2027-01"))).json();
    expect(db.rpcArgs[0]).toEqual({ p_month: "2027-01-01" });
    expect(body.companies[0].packs).toEqual([]);
  });

  it("refuses a month that is not a month", async () => {
    expect((await GET(req("GET", "?month=2026-13"))).status).toBe(400);
  });

  it("lists every company past the 1,000 row cap", async () => {
    db.tables.accounts = Array.from({ length: 2350 }, (_, i) => ({
      id: `id-${i}`, customer_id: null, name: `Co ${i}`, deleted_at: null,
    }));
    const body = await (await GET(req("GET"))).json();
    expect(body.companies).toHaveLength(2350);
  });

  it("lists usage past the 1,000 row cap", async () => {
    const ids = Array.from({ length: 2350 }, (_, i) => `id-${i}`);
    db.tables.accounts = ids.map((id) => ({ id, customer_id: null, name: id, deleted_at: null }));
    db.usage = ids.map((account_id) => ({ account_id, used: 1 }));
    const body = await (await GET(req("GET"))).json();
    expect(body.companies.filter((c: { usage: Row | null }) => c.usage?.used === 1)).toHaveLength(2350);
  });

  it("sends the stored settings with their exact version", async () => {
    const body = await (await GET(req("GET"))).json();
    expect(body.companies[0].settings).toEqual({
      enabled: true, ends_on: null, seats: 7, entries_per_user: 150, max_voice_seconds: 60,
      strong_percent: 30, note: null, updated_at: VERSION,
    });
  });

  it.each([
    ["photo-secret", "voice-secret", { photo: true, voice: true }],
    ["photo-secret", "   ", { photo: true, voice: false }],
    // A voice note is written out first and then read by the photo key's AI.
    ["", "voice-secret", { photo: false, voice: false }],
  ])("says what can be read with keys %j and %j, never the keys", async (photo, voice, ready) => {
    vi.stubEnv("ANTHROPIC_API_KEY", photo);
    vi.stubEnv("SARVAM_API_KEY", voice);
    const text = await (await GET(req("GET"))).text();
    expect(JSON.parse(text).ready).toEqual(ready);
    expect(text).not.toContain("secret");
  });

  it("says the database part is missing when the settings table is", async () => {
    db.errors.ai_bundle_accounts = {
      code: "PGRST205",
      message: "Could not find the table 'public.ai_bundle_accounts' in the schema cache",
    };
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.databaseMissing).toBe(true);
    expect(body.companies).toHaveLength(2);
  });

  it.each([
    ["ai_bundle_packs", "Could not find the table 'public.ai_bundle_packs' in the schema cache", "packs"],
    ["ai_bundle_packs", "column ai_bundle_packs.note does not exist", "packs"],
    ["ai_bundle_admin_usage", "Could not find the function public.ai_bundle_admin_usage(p_month) in the schema cache", "usage"],
  ])("keeps the settings and reports the error when %s fails: %s", async (name, message, part) => {
    db.errors[name] = { message };
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.databaseMissing).toBe(false);
    expect(body.problems).toHaveLength(1);
    expect(body.problems[0]).toContain(message);
    expect(body.companies[0].settings.enabled).toBe(true);
    // Not loaded is not the same as none.
    expect(body.companies[0][part]).toBeNull();
  });

  it.each([
    "permission denied for table ai_bundle_accounts",
    "column ai_bundle_accounts.seats does not exist",
  ])("fails when the settings cannot be read: %s", async (message) => {
    db.errors.ai_bundle_accounts = { message };
    const res = await GET(req("GET"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
  });
});

describe("PUT /api/admin/ai-bundle/[accountId]", () => {
  it("turns the bundle on for a new company and logs it", async () => {
    const res = await put(A, { ...firstTime, entriesPerUser: "200" });
    expect(res.status).toBe(200);
    expect(db.writes[0]).toMatchObject({
      table: "ai_bundle_accounts",
      kind: "insert",
      row: {
        account_id: A, enabled: true, entries_per_user: 200, seats: null,
        updated_by: ADMIN, updated_at: "2026-12-27T06:00:00.000Z",
      },
    });
    expect(auditRows()).toHaveLength(1);
    expect(auditRows()[0]).toMatchObject({
      actor_user_id: ADMIN,
      action: "update_ai_bundle",
      target_account_id: A,
      filters: { before: null, after: { enabled: true, entries_per_user: 200 } },
    });
  });

  it("logs only what changed, before and after", async () => {
    expect((await put(B, { ...settings, enabled: false })).status).toBe(200);
    expect(db.tables.ai_bundle_accounts[0]).toMatchObject({
      enabled: false, seats: 7, updated_by: ADMIN, updated_at: "2026-12-27T06:00:00.000Z",
    });
    expect(auditRows()[0].filters).toEqual({ before: { enabled: true }, after: { enabled: false } });
  });

  it("writes nothing when nothing changed", async () => {
    expect((await put(B, settings)).status).toBe(200);
    expect(db.writes).toEqual([]);
  });

  const CHANGED = "These settings changed. Open them again.";

  it.each([
    ["an older version", B, "2026-12-19T05:00:00.123456+00:00"],
    ["a version that differs only in microseconds", B, "2026-12-20T05:00:00.123+00:00"],
    ["no version, though there is a row", B, null],
    ["a version, though there is no row", A, VERSION],
  ])("answers 409 for %s and writes nothing", async (_n, id, updatedAt) => {
    const res = await put(id, { ...settings, enabled: false, updatedAt });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(CHANGED);
    expect(db.writes).toEqual([]);
  });

  it("answers 409 for an older version even when its values match what is stored", async () => {
    const res = await put(B, { ...settings, updatedAt: "2026-12-19T05:00:00.123456+00:00" });
    expect(res.status).toBe(409);
    expect(db.writes).toEqual([]);
  });

  it("needs the version to be sent", async () => {
    const { updatedAt: _v, ...without } = settings;
    expect((await put(B, { ...without, enabled: false })).status).toBe(400);
    expect(db.writes).toEqual([]);
  });

  it("does not overwrite a change that lands between its read and its write", async () => {
    db.beforeWrite = () => {
      Object.assign(db.tables.ai_bundle_accounts[0], { seats: 50, updated_at: "later" });
    };
    const res = await put(B, { ...settings, enabled: false });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(CHANGED);
    expect(db.tables.ai_bundle_accounts[0]).toMatchObject({ enabled: true, seats: 50 });
    expect(db.writes).toEqual([]);
  });

  it("does not overwrite a first setup that lands first", async () => {
    db.beforeWrite = () => {
      db.tables.ai_bundle_accounts.push({ account_id: A, seats: 50, updated_at: "later" });
    };
    const res = await put(A, firstTime);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(CHANGED);
    expect(db.writes).toEqual([]);
  });

  it("refuses a blank number and writes nothing", async () => {
    const res = await put(B, { ...settings, entriesPerUser: "" });
    expect(res.status).toBe(400);
    expect((await res.json()).fields).toHaveProperty("entriesPerUser");
    expect(db.writes).toEqual([]);
  });

  it("refuses a body that is not JSON", async () => {
    expect((await put(B, "{nope")).status).toBe(400);
    expect(db.writes).toEqual([]);
  });

  it.each([["unknown", "66666666-6666-4666-8666-666666666666"], ["deleted", GONE], ["junk", "abc"]])(
    "answers 404 for an %s company",
    async (_n, id) => {
      expect((await put(id, settings)).status).toBe(404);
      expect(db.writes).toEqual([]);
    },
  );

  it("says so when the database part is missing", async () => {
    db.errors.ai_bundle_accounts = { code: "42P01", message: 'relation "ai_bundle_accounts" does not exist' };
    const res = await put(B, settings);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not installed yet/);
    expect(db.writes).toEqual([]);
  });
});

describe("packs", () => {
  it("adds a pack for next month under the browser's id and logs it", async () => {
    const res = await post(B, { ...pack, entries: "300" });
    expect(res.status).toBe(201);
    expect(db.writes[0]).toEqual({
      table: "ai_bundle_packs",
      kind: "insert",
      row: {
        id: NEW_PACK, account_id: B, month: "2027-01-01", entries: 300, note: "Diwali",
        created_by: ADMIN,
      },
    });
    expect(auditRows()[0]).toMatchObject({
      action: "add_ai_bundle_pack",
      target_account_id: B,
      filters: { before: null, after: { id: NEW_PACK, entries: 300, month: "2027-01-01" } },
    });
  });

  it("answers a repeat of the same add with success, one pack and one log line", async () => {
    await post(B, pack);
    const again = await post(B, pack);
    expect(again.status).toBe(200);
    expect((await again.json()).pack).toMatchObject({ id: NEW_PACK, entries: 300 });
    expect(db.tables.ai_bundle_packs).toHaveLength(2);
    expect(auditRows()).toHaveLength(1);
  });

  it.each([
    ["other entries", B, { ...pack, entries: 301 }],
    ["another month", B, { ...pack, month: "2026-12" }],
    ["another company", A, pack],
  ])("answers 409 when the id is taken by a pack with %s", async (_n, id, body) => {
    await post(B, pack);
    expect((await post(id, body)).status).toBe(409);
    expect(db.tables.ai_bundle_packs).toHaveLength(2);
    expect(auditRows()).toHaveLength(1);
  });

  it("refuses a bad pack or an unknown company", async () => {
    expect((await post(B, { ...pack, entries: "" })).status).toBe(400);
    expect((await post(B, { ...pack, month: "2026-11" })).status).toBe(400);
    expect((await post(B, { ...pack, id: undefined })).status).toBe(400);
    expect((await post(GONE, pack)).status).toBe(404);
    expect(db.writes).toEqual([]);
  });

  it("removes a pack and logs what it was", async () => {
    expect((await del(B, PACK)).status).toBe(200);
    expect(db.tables.ai_bundle_packs).toEqual([]);
    expect(auditRows()[0]).toMatchObject({
      action: "remove_ai_bundle_pack",
      target_account_id: B,
      filters: { before: { id: PACK, entries: 500 }, after: null },
    });
  });

  it("does not remove another company's pack, or one that is not there", async () => {
    expect((await del(A, PACK)).status).toBe(404);
    expect((await del(B, "abc")).status).toBe(404);
    expect((await del(GONE, PACK)).status).toBe(404);
    expect(db.tables.ai_bundle_packs).toHaveLength(1);
    expect(db.writes).toEqual([]);
  });
});
