import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/whatsapp/encryption";

type Row = Record<string, unknown>;

// In-memory stand-in for the service-role client: filters really filter, so a
// missing account filter shows up as the wrong row being changed.
const h = vi.hoisted(() => ({
  db: {} as Record<string, Row[]>,
  failLookup: false,
  jobs: [] as Array<() => Promise<void>>,
}));

const read = (row: Row, path: string): unknown =>
  path.split(".").reduce<unknown>((v, k) => (v as Row | undefined)?.[k], row);

function query(table: string) {
  const tests: Array<(r: Row) => boolean> = [];
  let patch: Row | null = null;
  const run = () => {
    if (h.failLookup && table === "whatsapp_config") {
      return { data: null, error: { message: "db down" } };
    }
    const rows = (h.db[table] ?? []).filter((r) => tests.every((t) => t(r)));
    if (patch) rows.forEach((r) => Object.assign(r, patch));
    return { data: rows, error: null };
  };
  const q = {
    select: () => q,
    update: (p: Row) => ((patch = p), q),
    eq: (c: string, v: unknown) => (tests.push((r) => read(r, c) === v), q),
    in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(read(r, c))), q),
    not: (c: string) => (tests.push((r) => read(r, c) != null), q),
    maybeSingle: async () => {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    },
    then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
  };
  return q;
}

vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: query }) }));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (job: () => Promise<void>) => h.jobs.push(job),
}));
vi.mock("@/lib/automations/engine", () => ({ runAutomationsForTrigger: vi.fn() }));
vi.mock("@/lib/flows/engine", () => ({ dispatchInboundToFlows: vi.fn() }));
vi.mock("@/lib/ai/engine", () => ({ dispatchInboundToAI: vi.fn() }));

import { GET, POST } from "./route";

const SECRET = "a".repeat(32);

async function send(body: unknown, secret: string) {
  const raw = JSON.stringify(body);
  const hex = crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const res = await POST(
    new Request("http://localhost/api/whatsapp/webhook", {
      method: "POST",
      body: raw,
      headers: { "x-hub-signature-256": `sha256=${hex}` },
    }),
  );
  for (const job of h.jobs.splice(0)) await job();
  return res.status;
}

const status = (id: string) => ({
  entry: [
    {
      id: "waba-a",
      changes: [
        {
          field: "messages",
          value: {
            metadata: { phone_number_id: "phone-a" },
            statuses: [{ id, status: "read", timestamp: "1700000000", recipient_id: "1" }],
          },
        },
      ],
    },
  ],
});

beforeEach(() => {
  h.failLookup = false;
  h.db = {
    whatsapp_config: [
      { account_id: "acct-a", phone_number_id: "phone-a", waba_id: "waba-a", app_secret: encrypt(SECRET) },
    ],
    messages: [
      { id: "m1", message_id: "wamid.a", status: "sent", conversations: { account_id: "acct-a" } },
      { id: "m2", message_id: "wamid.b", status: "sent", conversations: { account_id: "acct-b" } },
    ],
    broadcast_recipients: [
      { id: "r1", whatsapp_message_id: "wamid.a", status: "sent", broadcasts: { account_id: "acct-a" } },
      { id: "r2", whatsapp_message_id: "wamid.b", status: "sent", broadcasts: { account_id: "acct-b" } },
    ],
  };
});

describe("POST /api/whatsapp/webhook", () => {
  it("applies a client-signed status to that client's own message", async () => {
    expect(await send(status("wamid.a"), SECRET)).toBe(200);
    expect(h.db.messages[0].status).toBe("read");
    expect(h.db.broadcast_recipients[0].status).toBe("read");
  });

  it("never lets a client-signed status touch another client's message", async () => {
    expect(await send(status("wamid.b"), SECRET)).toBe(200);
    expect(h.db.messages[1].status).toBe("sent");
    expect(h.db.broadcast_recipients[1].status).toBe("sent");
  });

  it("keeps platform-signed statuses working as before", async () => {
    expect(await send(status("wamid.b"), process.env.META_APP_SECRET!)).toBe(200);
    expect(h.db.messages[1].status).toBe("read");
    expect(h.db.broadcast_recipients[1].status).toBe("read");
  });

  it("rejects an unknown signer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await send(status("wamid.a"), "nope")).toBe(401);
    expect(h.db.messages[0].status).toBe("sent");
  });

  it("answers 500 when the lookup fails, so Meta sends the event again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.failLookup = true;
    expect(await send(status("wamid.a"), SECRET)).toBe(500);
  });
});

describe("GET /api/whatsapp/webhook: the OZZO app", () => {
  const check = (token: string) =>
    GET(new Request(`http://localhost/api/whatsapp/webhook?hub.mode=subscribe&hub.challenge=42&hub.verify_token=${token}`));

  it("accepts the platform verify token", async () => {
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "ozzo-private-word");
    const res = await check("ozzo-private-word");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("42");
    vi.unstubAllEnvs();
  });
});
