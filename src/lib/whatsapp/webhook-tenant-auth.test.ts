import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { encrypt } from "./encryption";
import {
  isValidAppSecret,
  verifyWebhook,
  type SecretConfigRow,
} from "./webhook-tenant-auth";

const PLATFORM = process.env.META_APP_SECRET!;
const SECRET_A = "a".repeat(32);
const SECRET_B = "b".repeat(32);

const sign = (body: string, secret: string) =>
  `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;

const row = (
  account: string,
  phone: string,
  waba: string | null,
  secret: string | null,
): SecretConfigRow => ({
  account_id: account,
  phone_number_id: phone,
  waba_id: waba,
  app_secret: secret ? encrypt(secret) : null,
});

const A = row("acct-a", "phone-a", "waba-a", SECRET_A);
const B = row("acct-b", "phone-b", "waba-b", SECRET_B);

const message = (phone: string) => ({
  field: "messages",
  value: { metadata: { phone_number_id: phone }, messages: [] },
});
const template = () => ({
  field: "message_template_status_update",
  value: { event: "APPROVED", message_template_id: 1 },
});
const payload = (...entry: Array<{ id: string; changes: unknown[] }>) =>
  JSON.stringify({ object: "whatsapp_business_account", entry });

const lookup = (...rows: SecretConfigRow[]) =>
  vi.fn(async (ids: { phoneNumberIds: string[]; wabaIds: string[] }) =>
    rows.filter(
      (r) =>
        ids.phoneNumberIds.includes(r.phone_number_id) ||
        (r.waba_id !== null && ids.wabaIds.includes(r.waba_id)),
    ),
  );

describe("verifyWebhook", () => {
  it("accepts the platform secret without any lookup, unscoped", async () => {
    const body = payload({ id: "waba-a", changes: [message("phone-a")] });
    const find = lookup(A);
    const res = await verifyWebhook(body, sign(body, PLATFORM), find);
    expect(res).toMatchObject({
      ok: true,
      changes: [{ accountId: null, change: { field: "messages" } }],
    });
    expect(find).not.toHaveBeenCalled();
  });

  it("accepts a client's own secret and ties the event to that client", async () => {
    const body = payload({ id: "waba-a", changes: [message("phone-a")] });
    const res = await verifyWebhook(body, sign(body, SECRET_A), lookup(A, B));
    expect(res).toMatchObject({ ok: true, changes: [{ accountId: "acct-a" }] });
  });

  it("still accepts a client's secret when no platform secret is set", async () => {
    vi.stubEnv("META_APP_SECRET", "");
    try {
      const body = payload({ id: "waba-a", changes: [message("phone-a")] });
      const res = await verifyWebhook(body, sign(body, SECRET_A), lookup(A));
      expect(res.ok).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects one client's secret used on another client's number", async () => {
    const body = payload({ id: "waba-b", changes: [message("phone-b")] });
    const res = await verifyWebhook(body, sign(body, SECRET_A), lookup(A, B));
    expect(res).toEqual({ ok: false, status: 401 });
  });

  it("drops another client's events smuggled in beside the signer's own", async () => {
    const body = payload(
      { id: "waba-a", changes: [message("phone-a"), message("phone-b")] },
      { id: "waba-b", changes: [template()] },
    );
    const res = await verifyWebhook(body, sign(body, SECRET_A), lookup(A, B));
    expect(res.ok && res.changes.map((c) => c.accountId)).toEqual(["acct-a"]);
    expect(res.ok && res.changes[0].change).toEqual(message("phone-a"));
  });

  it("does not let a signer's WhatsApp account id vouch for a foreign number", async () => {
    const body = payload({ id: "waba-a", changes: [message("phone-b")] });
    const res = await verifyWebhook(body, sign(body, SECRET_A), lookup(A, B));
    expect(res).toEqual({ ok: true, changes: [] });
  });

  it("matches template events on the WhatsApp account id", async () => {
    const body = payload({ id: "waba-a", changes: [template()] });
    const res = await verifyWebhook(body, sign(body, SECRET_A), lookup(A, B));
    expect(res).toMatchObject({ ok: true, changes: [{ accountId: "acct-a" }] });
  });

  it("rejects a wrong signature, a missing one, and a client with no secret", async () => {
    const body = payload({ id: "waba-a", changes: [message("phone-a")] });
    const denied = { ok: false, status: 401 };
    expect(await verifyWebhook(body, sign(body, "x"), lookup(A))).toEqual(denied);
    expect(await verifyWebhook(body, null, lookup(A))).toEqual(denied);
    const none = row("acct-a", "phone-a", "waba-a", null);
    expect(await verifyWebhook(body, sign(body, SECRET_A), lookup(none))).toEqual(denied);
  });

  it("skips an unreadable stored secret instead of failing everyone", async () => {
    const broken = { ...A, account_id: "acct-x", app_secret: "garbage" };
    const body = payload({ id: "waba-a", changes: [message("phone-a")] });
    const res = await verifyWebhook(body, sign(body, SECRET_A), lookup(broken, A));
    expect(res).toMatchObject({ ok: true, changes: [{ accountId: "acct-a" }] });
  });

  it("answers 401 to unsigned junk and 400 to signed junk", async () => {
    for (const junk of ["not json", "null", '{"entry":5}', '{"entry":[null,{"changes":[null]}]}']) {
      expect(await verifyWebhook(junk, "sha256=00", lookup(A))).toEqual({ ok: false, status: 401 });
    }
    expect(await verifyWebhook("not json", sign("not json", PLATFORM), lookup())).toEqual({
      ok: false,
      status: 400,
    });
  });
});

describe("isValidAppSecret", () => {
  it("accepts Meta's 32-character hex secret only", () => {
    expect(isValidAppSecret("0123456789abcdef0123456789abcdef")).toBe(true);
    expect(isValidAppSecret("0123")).toBe(false);
    expect(isValidAppSecret("EAAG" + "z".repeat(28))).toBe(false);
    expect(isValidAppSecret(42)).toBe(false);
  });
});
