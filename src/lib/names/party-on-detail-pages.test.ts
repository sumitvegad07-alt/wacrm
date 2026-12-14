import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/**
 * A quotation, an order and a visit can each belong to a CUSTOMER or to a LEAD —
 * that is what lib/names/party-name.ts#partyName exists for. A detail page that
 * joins only `contact` and then asks for `customerName(record.contact, …)` prints
 * its fallback on every record that belongs to a lead. The quotation detail page
 * did exactly that: a quotation made by converting a deal on lead "Umiya Nagar LLP"
 * showed "Quotation for Unknown" in its header and "Unnamed" in its details card,
 * while the list page beside it, which joins the lead, had the name all along.
 *
 * The invariant these pages must keep: the query reaches the lead, and the name
 * shown falls back to it.
 */
const PAGES = [
  "src/app/(dashboard)/quotations/[id]/page.tsx",
  "src/app/(dashboard)/orders/[id]/page.tsx",
];

describe("detail pages for records that can belong to a lead", () => {
  for (const rel of PAGES) {
    const file = join(process.cwd(), rel);
    if (!existsSync(file)) continue;
    const src = readFileSync(file, "utf8");

    it(`${rel} joins the lead, not just the contact`, () => {
      // `leads(name)` and `lead:leads!…_lead_id_fkey(*)` both count.
      expect(src).toMatch(/\bleads\s*[(!]|lead:\s*leads/);
    });

    it(`${rel} lets the lead supply the name, so a lead-owned record is not "Unknown"`, () => {
      // Either through the shared helper, or by naming the lead in the fallback chain.
      const usesHelper = /partyName\(/.test(src);
      const namesLeadInline = /\.leads?\??\.(name|company)/.test(src);
      expect(usesHelper || namesLeadInline).toBe(true);
    });

    it(`${rel} does not name the party from the contact alone`, () => {
      expect(src.match(/customerName\(\s*\w+\.contact\b/g) ?? []).toEqual([]);
    });
  }
});
