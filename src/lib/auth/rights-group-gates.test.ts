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

// ── Per-right gates inside a shared section ───────────────────────────────────
//
// 2026-12-14, from the demo film: a WFA tenant's Reports rights group still
// listed "Sales & Order Reports", "Payment Reports", "Ageing / Outstanding
// Reports" and "Stock Reports" — rights over four screens its plan refuses to
// open. The section itself is correctly base (every column of the sheet sells
// "Reports"); only the rights INSIDE it are per-line, and only VIEW_CRM carried
// a gate. Each right now names the same gate as the report's own route, so the
// two can never say different things.

/** Every right in a group, keyed by id, for the assertions below. */
const rightsIn = (category: string) =>
  PERMISSION_GROUPS.find((g) => g.category === category)?.permissions ?? [];

const rightVisible = (category: string, id: string, ctx: GateContext) => {
  const right = rightsIn(category).find((p) => p.id === id);
  expect(right, `${id} is not a right in "${category}"`).toBeDefined();
  return gatePasses(right!.gate, ctx);
};

describe("Reports rights follow the report they unlock", () => {
  // Every report right, with the ROUTE_GATES key its gate must equal.
  const REPORT_RIGHTS: Record<string, string> = {
    view_sales_reports: "route:/reports/orders",
    view_payment_reports: "route:/reports/payments",
    view_ageing_reports: "route:/reports/ageing",
    view_crm_reports: "route:/reports/leads",
    view_field_reports: "route:/reports/visits",
    view_expense_reports: "route:/reports/expenses",
    view_stock_reports: "route:/reports/stock",
  };

  it("matches each report right to that report's own route gate", () => {
    for (const [id, gateKey] of Object.entries(REPORT_RIGHTS)) {
      const right = rightsIn("Reports").find((p) => p.id === id);
      expect(right, `no Reports right with id ${id}`).toBeDefined();
      expect(right!.gate, `${id} disagrees with ${gateKey}`).toEqual(ALL_GATES[gateKey]);
    }
  });

  it("offers a WFA-only tenant its field and expense reports and nothing else", () => {
    const ctx = ctxFor({ wfa: true });
    expect(rightVisible("Reports", "view_field_reports", ctx)).toBe(true);
    expect(rightVisible("Reports", "view_expense_reports", ctx)).toBe(true);
    for (const id of ["view_sales_reports", "view_payment_reports", "view_ageing_reports", "view_stock_reports", "view_crm_reports"]) {
      expect(rightVisible("Reports", id, ctx), id).toBe(false);
    }
  });

  it("offers a CRM-only tenant only its lead and deal reports", () => {
    const ctx = ctxFor({ crm: true });
    expect(rightVisible("Reports", "view_crm_reports", ctx)).toBe(true);
    for (const id of ["view_sales_reports", "view_payment_reports", "view_ageing_reports", "view_stock_reports", "view_field_reports", "view_expense_reports"]) {
      expect(rightVisible("Reports", id, ctx), id).toBe(false);
    }
  });

  it("drops a report right when its module is switched off", () => {
    const ctx = ctxFor({ wfa: true, sfa: true }, { payment: false, stock: false, expense: false });
    expect(rightVisible("Reports", "view_payment_reports", ctx)).toBe(false);
    expect(rightVisible("Reports", "view_stock_reports", ctx)).toBe(false);
    expect(rightVisible("Reports", "view_expense_reports", ctx)).toBe(false);
    // Order and Ageing have no module toggle, so they stay.
    expect(rightVisible("Reports", "view_sales_reports", ctx)).toBe(true);
    expect(rightVisible("Reports", "view_ageing_reports", ctx)).toBe(true);
  });

  it("keeps Task Reports, Export and Share on every plan", () => {
    for (const owns of [{ crm: true }, { wfa: true }, { sfa: true }]) {
      const ctx = ctxFor(owns);
      for (const id of ["view_task_reports", "export_reports", "share_reports"]) {
        expect(rightVisible("Reports", id, ctx), id).toBe(true);
      }
    }
  });

  // THE RATCHET: a new report right added without a gate is a new leak on every
  // plan, and nothing else in the build would notice.
  it("forces every Reports right to declare its gate", () => {
    const baseByDesign = new Set(["view_task_reports", "export_reports", "share_reports"]);
    const undeclared = rightsIn("Reports")
      .filter((p) => !p.gate && !baseByDesign.has(p.id))
      .map((p) => p.id);
    expect(
      undeclared,
      `Reports rights with no gate: ${undeclared.join(", ")}. Give each the same ` +
        `gate as its report's row in ROUTE_GATES, or add it to baseByDesign ` +
        `above with a reason.`,
    ).toEqual([]);
  });
});

describe("Shift rights appear only where shifts exist", () => {
  const SECTION = "Mobile App, Location & Attendance";

  // The 2026-12-14 bug in its other direction: a right the admin can never
  // grant. manage_shifts is referenced by eight RLS policies in
  // 20261218120000_shift_management.sql, so if it is not offered on the Roles
  // screen, only owner/admin (who bypass has_permission) can manage a shift
  // and no custom role ever can.
  it("offers both rights to a WFA tenant with Multiple Shifts on", () => {
    const ctx = ctxFor({ wfa: true }, { multi_shift: true });
    expect(rightVisible(SECTION, "manage_shifts", ctx)).toBe(true);
    expect(rightVisible(SECTION, "view_team_shifts", ctx)).toBe(true);
  });

  // The module is OFF for every account today, so this is the case that
  // actually ships: one company shift, nothing to manage, no tickbox.
  it("hides both while the module is off", () => {
    const ctx = ctxFor({ wfa: true }, { multi_shift: false });
    expect(rightVisible(SECTION, "manage_shifts", ctx)).toBe(false);
    expect(rightVisible(SECTION, "view_team_shifts", ctx)).toBe(false);
  });

  it("hides both from a CRM-only tenant even if the flag is somehow set", () => {
    const ctx = ctxFor({ crm: true }, { multi_shift: true });
    expect(rightVisible(SECTION, "manage_shifts", ctx)).toBe(false);
  });

  // View Attendance is sold in every column and must NOT acquire a shift gate:
  // turning Multiple Shifts off may never take away plain attendance.
  it("leaves plain attendance rights ungated by the shift module", () => {
    const ctx = ctxFor({ wfa: true }, { multi_shift: false });
    expect(rightVisible(SECTION, "view_attendance", ctx)).toBe(true);
    expect(rightVisible(SECTION, "export_attendance", ctx)).toBe(true);
  });
});

describe("Target rights appear only where targets exist", () => {
  const SECTION = "Mobile App, Location & Attendance";

  it("offers both rights to an SFA tenant with Targets on", () => {
    const ctx = ctxFor({ sfa: true, wfa: true }, { target: true });
    expect(rightVisible(SECTION, "manage_targets", ctx)).toBe(true);
    expect(rightVisible(SECTION, "view_targets", ctx)).toBe(true);
  });

  // The case that ships: off for every account today.
  it("hides both while the module is off", () => {
    const ctx = ctxFor({ sfa: true, wfa: true }, { target: false });
    expect(rightVisible(SECTION, "manage_targets", ctx)).toBe(false);
    expect(rightVisible(SECTION, "view_targets", ctx)).toBe(false);
  });

  // Targets measure order volume and value, so a WFA-only tenant has nothing
  // to set one against.
  it("hides both from a WFA-only tenant", () => {
    const ctx = ctxFor({ wfa: true }, { target: true });
    expect(rightVisible(SECTION, "manage_targets", ctx)).toBe(false);
  });
});
