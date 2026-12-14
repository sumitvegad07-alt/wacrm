// ============================================================
// The ratchet for Team → Roles section gating.
//
// 2026-12-14, tenant 001317 (CRM_WFA, Expense module ON): the Expenses rights
// section was missing from the Roles screen, so the admin could not grant
// view_expenses / create_expenses to anybody and the module they had just
// configured was unusable. Cause: the roles page kept its OWN copy of the
// plan-line map (`GROUP_LINE`) and that copy said Expenses was an SFA feature,
// while the route guard, the sidebar, the custom-field editors, the mobile app
// and provisioning all agree Expenses is WFA. Quotations (CRM) and the
// catalogue (CRM or SFA) were wrong the same way, and two keys in the map
// ("Location & Attendance", "Mobile App & Field Force") no longer matched any
// section at all, so that section was gated by nothing.
//
// `custom-features.test.ts` audits ALL_GATES — routes, imports, custom fields —
// and never looked at the rights matrix, which is why nothing caught it.
//
// These tests fail if:
//   * a rights section ships with no gate (or a gate for a section that does
//     not exist — the dead-key case), or
//   * a section's gate disagrees with the canonical gate for the same feature.
// ============================================================

import { describe, it, expect } from "vitest";
import { PERMISSION_GROUPS } from "./permission-groups";
import {
  RIGHTS_GROUP_GATES,
  ALL_GATES,
  gatePasses,
  type GateContext,
} from "@/lib/plans/surface-gates";
import type { ProductLine } from "@/lib/plans/catalog";

const CATEGORIES = PERMISSION_GROUPS.map((g) => g.category);

/** The canonical gate for a section that also owns a route. Same feature,
 *  same answer — the Roles screen must not invent a second opinion. */
const CANONICAL: Record<string, string> = {
  Quotations: "route:/quotations",
  "Catalogue (Products)": "route:/products",
  Orders: "route:/orders",
  Dispatch: "route:/dispatches",
  "Stock / Inventory": "route:/stock",
  "Payments & Finance": "route:/payments",
  "Schemes & Pricing": "route:/schemes",
  "Route Management": "route:/routes",
  Expenses: "route:/expenses",
  "Service Assets": "route:/service",
};

describe("rights-section gates", () => {
  it("gives every rights section a gate", () => {
    const ungated = CATEGORIES.filter((c) => !(c in RIGHTS_GROUP_GATES));
    expect(ungated).toEqual([]);
  });

  it("has no gate for a section that does not exist", () => {
    const dead = Object.keys(RIGHTS_GROUP_GATES).filter(
      (k) => !CATEGORIES.includes(k),
    );
    expect(dead).toEqual([]);
  });

  it("agrees with the canonical gate for the same feature", () => {
    for (const [category, gateKey] of Object.entries(CANONICAL)) {
      expect(CATEGORIES, `${category} is not a rights section`).toContain(
        category,
      );
      expect(
        RIGHTS_GROUP_GATES[category],
        `rights section "${category}" disagrees with ${gateKey}`,
      ).toEqual(ALL_GATES[gateKey]);
    }
  });
});

// ── The tenant that reported it ───────────────────────────────────────────────

const ctxFor = (
  owns: Partial<Record<ProductLine, boolean>>,
  modules: Record<string, boolean> = {},
): GateContext => ({
  owns: {
    crm: false,
    wfa: false,
    sfa: false,
    fsm: false,
    dms: false,
    ...owns,
  } as Record<ProductLine, boolean>,
  isModuleEnabled: (key) => modules[key] ?? true,
  hasCustomFeature: () => false,
});

const sees = (category: string, ctx: GateContext) =>
  gatePasses(RIGHTS_GROUP_GATES[category], ctx);

describe("tenant 001317 — CRM_WFA with the Expense module on", () => {
  const ctx = ctxFor(
    { crm: true, wfa: true },
    { expense: true, quotation: true, payment: false, stock: false, route: false },
  );

  it("can grant Expense rights", () => {
    expect(sees("Expenses", ctx)).toBe(true);
  });

  it("can grant Quotation rights", () => {
    expect(sees("Quotations", ctx)).toBe(true);
  });

  it("can grant Catalogue rights", () => {
    expect(sees("Catalogue (Products)", ctx)).toBe(true);
  });

  it("still cannot grant rights it has not bought", () => {
    expect(sees("Orders", ctx)).toBe(false);
    expect(sees("Payments & Finance", ctx)).toBe(false);
    expect(sees("Stock / Inventory", ctx)).toBe(false);
    expect(sees("Service Assets", ctx)).toBe(false);
  });
});

describe("the other plans keep their answers", () => {
  it("hides Expenses from a CRM-only plan", () => {
    expect(sees("Expenses", ctxFor({ crm: true }))).toBe(false);
  });

  it("hides Expenses when the module is switched off", () => {
    expect(
      sees("Expenses", ctxFor({ crm: true, wfa: true }, { expense: false })),
    ).toBe(false);
  });

  it("hides Quotations from a WFA-only plan", () => {
    expect(sees("Quotations", ctxFor({ wfa: true }))).toBe(false);
  });

  it("shows the catalogue on CRM and on SFA, never on WFA alone", () => {
    expect(sees("Catalogue (Products)", ctxFor({ crm: true }))).toBe(true);
    expect(sees("Catalogue (Products)", ctxFor({ sfa: true }))).toBe(true);
    expect(sees("Catalogue (Products)", ctxFor({ wfa: true }))).toBe(false);
  });

  it("shows the base sections on every plan", () => {
    for (const base of ["Dashboard", "Customers", "Login Access", "Leave"]) {
      expect(sees(base, ctxFor({ crm: true })), base).toBe(true);
      expect(sees(base, ctxFor({ wfa: true })), base).toBe(true);
    }
  });
});
