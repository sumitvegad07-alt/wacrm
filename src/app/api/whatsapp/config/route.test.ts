import { beforeEach, describe, expect, it, vi } from "vitest";
import { decrypt } from "@/lib/whatsapp/encryption";

const h = vi.hoisted(() => ({ existing: null as object | null, saved: [] as Array<Record<string, unknown>> }));

function query(table: string) {
  const q = {
    select: () => q,
    eq: () => q,
    neq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    update: (row: Record<string, unknown>) => (h.saved.push(row), q),
    insert: async (row: Record<string, unknown>) => (h.saved.push(row), { error: null }),
    maybeSingle: async () => ({
      data: table === "profiles" ? { account_id: "acct-a" } : h.existing,
      error: null,
    }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok),
  };
  return q;
}
const client = {
  from: query,
  auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => client }));
vi.mock("@/lib/whatsapp/meta-api", () => ({
  verifyPhoneNumber: vi.fn(async () => ({ id: "phone-a" })),
  registerPhoneNumber: vi.fn(),
  subscribeWabaToApp: vi.fn(),
}));

import { POST } from "./route";

const save = (extra: object) =>
  POST(
    new Request("http://localhost/api/whatsapp/config", {
      method: "POST",
      body: JSON.stringify({ phone_number_id: "phone-a", access_token: "token", ...extra }),
    }),
  );

describe("POST /api/whatsapp/config — app secret", () => {
  beforeEach(() => {
    h.existing = null;
    h.saved.length = 0;
  });

  it("stores the secret encrypted", async () => {
    const secret = "0123456789abcdef0123456789abcdef";
    expect((await save({ app_secret: secret })).status).toBe(200);
    expect(h.saved[0].app_secret).not.toContain(secret);
    expect(decrypt(h.saved[0].app_secret as string)).toBe(secret);
  });

  it("marks a typed-in connection as manual and forgets the signup PIN", async () => {
    expect((await save({})).status).toBe(200);
    expect(h.saved[0]).toMatchObject({ connect_method: "manual", registration_pin: null });
  });

  it("keeps the saved secret when the box is left blank", async () => {
    h.existing = { id: "c1", registered_at: null, phone_number_id: "phone-a" };
    expect((await save({ app_secret: null })).status).toBe(200);
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0]).not.toHaveProperty("app_secret");
  });

  it("refuses something that is not an app secret, and saves nothing", async () => {
    expect((await save({ app_secret: "EAAG-an-access-token" })).status).toBe(400);
    expect(h.saved).toHaveLength(0);
  });
});
