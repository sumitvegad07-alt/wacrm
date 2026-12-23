import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A scheduled route that writes to EVERY tenant's accounts row with the
 * service-role key. Three faults it must never have, none of them visible in
 * review and none catchable by the type checker:
 *
 *  1. Building the service client before checking the Bearer secret.
 *  2. Defaulting to open when CRON_SECRET is unset. The retention route was
 *     found answering 503 for its whole life because the secret was missing
 *     (2026-10-10) — refusing is right; running unguarded would not be.
 *  3. Writing by repeating the date filter instead of by the ids it just
 *     decided on, which is how a job comes to touch rows it never reported.
 */
// CRLF normalised: a Windows checkout gives \r\n, and the assertions below
// match across line breaks, so without this they fail on the developer's own
// machine and pass in CI.
const src = readFileSync(
  join(process.cwd(), "src", "app", "api", "cron", "expire-subscriptions", "route.ts"),
  "utf8",
).replace(/\r\n/g, "\n");

describe("the expire-subscriptions cron route", () => {
  it("refuses to run at all when CRON_SECRET is not configured", () => {
    expect(src).toContain("CRON_SECRET is not configured");
    expect(src).toContain("status: 503");
  });

  it("checks the Bearer secret before it builds a service client", () => {
    const guard = src.indexOf("authorization");
    const service = src.indexOf("serviceClient(");
    expect(guard).toBeGreaterThan(-1);
    expect(service).toBeGreaterThan(-1);
    expect(guard, "the service client is built before the secret is checked").toBeLessThan(
      service,
    );
  });

  it("writes by the ids it decided on, not by re-running the filter", () => {
    const update = src.indexOf(".update(");
    expect(update).toBeGreaterThan(-1);

    const afterUpdate = src.slice(update);
    expect(afterUpdate).toContain('.in(\n      "id",');
    // A second date comparison after the update would mean the write and the
    // report can disagree about which accounts were touched.
    expect(afterUpdate).not.toContain("subscription_expires_at");
  });

  it("only ever writes the one status, and never a plan or a date", () => {
    expect(src).toContain("subscription_status: EXPIRED_STATUS");
    for (const column of ["subscription_plan", "user_count", "addon_lines", "deleted_at"]) {
      expect(src, `this job must not write ${column}`).not.toContain(`${column}:`);
    }
  });

  it("is actually scheduled, or it would never run", () => {
    const vercel = JSON.parse(
      readFileSync(join(process.cwd(), "vercel.json"), "utf8"),
    ) as { crons: { path: string; schedule: string }[] };

    const entry = vercel.crons.find((c) => c.path === "/api/cron/expire-subscriptions");
    expect(entry, "the route exists but nothing calls it").toBeDefined();
    expect(entry!.schedule).toMatch(/^\S+ \S+ \S+ \S+ \S+$/);
  });

  it("does not collide with another job's minute", () => {
    const vercel = JSON.parse(
      readFileSync(join(process.cwd(), "vercel.json"), "utf8"),
    ) as { crons: { path: string; schedule: string }[] };

    const schedules = vercel.crons.map((c) => c.schedule);
    expect(new Set(schedules).size, "two crons share a schedule").toBe(schedules.length);
  });
});
