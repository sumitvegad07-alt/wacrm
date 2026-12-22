// ============================================================
// Surface gates — ONE table of "which plan line / module toggle does this
// screen need", shared by every surface that has to answer that question.
//
// Why this file exists. The gating used to be written out three times: the
// sidebar tree (`line` / `configModule` per nav item), the command palette
// (use-nav-items, mirroring it), and the direct-URL guard in dashboard-shell
// (a hand-written list of `pathname.startsWith(...)` tests). The three drifted,
// and every drift was a plan leak you could reach by typing the URL: /inbox,
// /flows, /price-lists, /stock, /reports/quotations, /reports/payments,
// /reports/expenses and /reports/stock were all hidden in the menu and served
// in full to a plan that had not bought them. Screens with no nav entry at all
// (the import wizards, the custom-field editors, the settings tabs) were never
// gated anywhere.
//
// So the route guard now reads this table, and so do the three families of
// screens that are addressed by a path or query segment rather than a nav item.
// Adding a screen means adding one row here.
//
// This is still the UX/navigation layer. The database is the real ceiling
// (account_has_line in RLS); these gates stop a user wandering into a screen
// that cannot work for them, with a clear reason, instead of letting it load
// and fail.
// ============================================================

import type { ModuleKey, ProductLine } from "@/lib/plans/catalog";

/**
 * What a surface needs. `line` requires exactly that product line; `anyLine`
 * requires at least one of several (the product catalogue is sold with CRM and
 * with SFA, so it needs either). `configModule` additionally requires the
 * admin's module toggle — which the server already clamps to the plan, so a
 * `configModule` on a single-line module doubles as a line check.
 */
export interface SurfaceGate {
  line?: ProductLine;
  anyLine?: readonly ProductLine[];
  /** Requires EVERY line listed. Lead Visits, for instance, are visits (WFA)
   *  against leads (CRM) — neither line alone can produce one. */
  allLines?: readonly ProductLine[];
  configModule?: ModuleKey;
  /**
   * Requires a per-client switch from @/lib/plans/custom-features, granted only
   * from the superadmin company screen. This is how a screen built for ONE
   * client stays invisible to every other tenant while living in the same
   * build, the same deploy and the same app store listing.
   *
   * Deliberately a plain string rather than a union: the catalogue is empty
   * until a client is sold something, and `never` would make every gate that
   * names a feature a type error. custom-features.test.ts checks that each name
   * used here exists in the catalogue.
   */
  customFeature?: string;
}

export interface GateContext {
  /** Plan entitlement per line, from useAuth's hasCRM/hasWFA/hasSFA/hasFSM. */
  owns: Record<ProductLine, boolean>;
  /** Admin module toggle, already plan-clamped by /api/account/module-settings. */
  isModuleEnabled: (key: ModuleKey) => boolean;
  /**
   * Per-client switch, from useAuth's hasCustomFeature. OPTIONAL so a caller
   * that gates nothing custom keeps compiling — and absent means DENY, never
   * allow: a gate whose context forgot to pass this hides the screen from
   * everybody (visible to nobody) instead of showing one client's screen to
   * every tenant.
   */
  hasCustomFeature?: (key: string) => boolean;
}

/**
 * True if the account may open this surface. Deliberately has NO owner/admin
 * bypass: an owner on a CRM plan still must not reach the Order screens. Role
 * permissions are a separate, independent gate the callers apply themselves.
 */
export function gatePasses(gate: SurfaceGate | undefined, ctx: GateContext): boolean {
  if (!gate) return true;
  if (gate.line && !ctx.owns[gate.line]) return false;
  if (gate.anyLine && !gate.anyLine.some((l) => ctx.owns[l])) return false;
  if (gate.allLines && !gate.allLines.every((l) => ctx.owns[l])) return false;
  if (gate.configModule && !ctx.isModuleEnabled(gate.configModule)) return false;
  if (gate.customFeature && !ctx.hasCustomFeature?.(gate.customFeature)) return false;
  return true;
}

/** The catalogue (products, categories, units, catalogue settings) is sold in the
 *  CRM column ("Unlimited Products") and the SFA column, but NOT in WFA — a
 *  WFA-only tenant has no quotations and no orders to spend a catalogue on.
 *  Founder's Pricing, Packages & Plans sheet, 2026-09-26. */
export const CATALOG_LINES = ["crm", "sfa"] as const;

// ── Route gates ───────────────────────────────────────────────────────────────
//
// Matched longest-prefix-first so /reports/orders is tested before /reports and
// /location-tracking/attendance before /location-tracking. Paths absent from
// this table are base features available on every plan.
//
// Keep each entry in step with the matching nav item in sidebar.tsx. A screen
// that is gated in the menu and missing here is reachable by URL.
const ROUTE_GATES: readonly (SurfaceGate & { prefix: string })[] = [
  // ── CRM: WhatsApp suite ──
  { prefix: "/inbox", line: "crm", configModule: "whatsapp" },
  { prefix: "/whatsapp", line: "crm", configModule: "whatsapp" },
  { prefix: "/broadcasts", line: "crm", configModule: "whatsapp" },
  { prefix: "/automations", line: "crm", configModule: "whatsapp" },
  { prefix: "/flows", line: "crm", configModule: "whatsapp" },
  // ── CRM: leads & deals ──
  { prefix: "/leads", line: "crm" },
  { prefix: "/pipelines", line: "crm" },
  { prefix: "/deals", line: "crm" },
  { prefix: "/quotations", line: "crm", configModule: "quotation" },
  // ── Catalogue (CRM or SFA) ──
  { prefix: "/products", anyLine: CATALOG_LINES },
  { prefix: "/catalog", anyLine: CATALOG_LINES },
  // ── SFA ──
  { prefix: "/price-lists", line: "sfa" },
  { prefix: "/schemes", line: "sfa", configModule: "scheme" },
  { prefix: "/stock", line: "sfa", configModule: "stock" },
  { prefix: "/orders", line: "sfa" },
  { prefix: "/dispatches", line: "sfa", configModule: "dispatch" },
  { prefix: "/dispatch", line: "sfa", configModule: "dispatch" },
  { prefix: "/pending-dispatch", line: "sfa", configModule: "pending_dispatch" },
  { prefix: "/payments", line: "sfa", configModule: "payment" },
  { prefix: "/routes", line: "sfa", configModule: "route" },
  // Customer channel mapping (who supplies whom) exists only to split primary
  // from secondary sales, which the sheet sells in the SFA column
  // ("Primary / Secondary Sales Management"). The screen had no gate, and the
  // setting that reveals it was offered to every plan, so a WFA tenant could
  // switch secondary sales on and open it.
  { prefix: "/contacts/mapping", line: "sfa" },
  // ── FSM ──
  { prefix: "/service", line: "fsm" },
  // ── WFA ──
  { prefix: "/expenses", line: "wfa", configModule: "expense" },
  // User Attendance and Leaves live under /location-tracking but are base
  // features on every plan (the CRM column sells "Attendance, Leave & Holiday
  // Management"), so they carry no gate and must be listed FIRST.
  { prefix: "/location-tracking/attendance" },
  { prefix: "/location-tracking/leaves" },
  // Route Monitor shows route executions — Route Management is an SFA module.
  { prefix: "/location-tracking/executions", line: "sfa", configModule: "route" },
  { prefix: "/location-tracking", line: "wfa" },
  // ── Reports: each follows the module it reports on ──
  { prefix: "/reports/orders", line: "sfa" },
  { prefix: "/reports/sales", line: "sfa" },
  { prefix: "/reports/ageing", line: "sfa" },
  { prefix: "/reports/payments", line: "sfa", configModule: "payment" },
  { prefix: "/reports/stock", line: "sfa", configModule: "stock" },
  { prefix: "/reports/quotations", line: "crm", configModule: "quotation" },
  { prefix: "/reports/leads", line: "crm" },
  { prefix: "/reports/deals", line: "crm" },
  { prefix: "/reports/visits", line: "wfa" },
  { prefix: "/reports/dsr", line: "wfa" },
  { prefix: "/reports/expenses", line: "wfa", configModule: "expense" },
  // Targets are sold with SFA and are off until the account switches them on.
  // The sidebar link alone is NOT a gate: it hides the entry, it does not
  // refuse the URL. Reaching a report by typing its address is how the Targets
  // SETTINGS screen was found to be reachable-but-unlinked on 2026-12-22; the
  // same page needs the refusal from this table, not from the menu.
  { prefix: "/reports/targets", line: "sfa", configModule: "target" },
  // Summary Report section. Both reports read orders, so they follow the Order
  // and Ageing reports onto the SFA line. One prefix covers the whole section —
  // anything added under it inherits the gate rather than shipping ungated.
  { prefix: "/reports/summary", line: "sfa" },
];

// Longest prefix wins, so a specific page beats the section it sits in.
const ROUTE_GATES_BY_SPECIFICITY = [...ROUTE_GATES].sort(
  (a, b) => b.prefix.length - a.prefix.length,
);

/** The gate for a pathname, or undefined when the path is a base feature. */
export function gateForPath(pathname: string): SurfaceGate | undefined {
  const hit = ROUTE_GATES_BY_SPECIFICITY.find(
    (g) => pathname === g.prefix || pathname.startsWith(`${g.prefix}/`),
  );
  if (!hit) return undefined;
  const { prefix: _prefix, ...gate } = hit;
  return gate;
}

/** True if the account's plan does NOT allow this pathname. */
export function isRouteRestricted(pathname: string, ctx: GateContext): boolean {
  return !gatePasses(gateForPath(pathname), ctx);
}

// ── Import wizards (/import/<module>) ─────────────────────────────────────────
//
// The hub at /import filtered these; the wizard page itself did not, so
// /import/stock, /import/outstanding and /import/territories ran in full on a
// plan that owns none of them. Keyed by the same module keys as the hub.
export const IMPORT_GATES: Readonly<Record<string, SurfaceGate>> = {
  products: { anyLine: CATALOG_LINES },
  product_categories: { anyLine: CATALOG_LINES },
  product_units: { anyLine: CATALOG_LINES },
  leads: { line: "crm" },
  orders: { line: "sfa" },
  outstanding: { line: "sfa" },
  price_lists: { line: "sfa" },
  stock: { line: "sfa", configModule: "stock" },
  territories: { line: "wfa", configModule: "territory" },
  customer_assets: { line: "fsm" },
  // `contacts` and `tasks` are base imports on every plan.
};

// ── Custom-field editors (/custom-fields/<module>) ────────────────────────────
//
// Had no gating at all: a WFA-only tenant was offered the Sale Quotation, Lead,
// Deal, Order and Dispatch field builders; a CRM-only tenant the Order,
// Dispatch, Customer Visit, Lead Visit and Expense ones.
export const CUSTOM_FIELD_GATES: Readonly<Record<string, SurfaceGate>> = {
  product: { anyLine: CATALOG_LINES },
  quotation: { line: "crm", configModule: "quotation" },
  lead: { line: "crm" },
  deal: { line: "crm" },
  order: { line: "sfa" },
  dispatch: { line: "sfa", configModule: "dispatch" },
  customer_visit: { line: "wfa" },
  lead_visit: { allLines: ["crm", "wfa"] },
  expense: { line: "wfa", configModule: "expense" },
  // `user`, `contact` and `task` are base modules on every plan.
};

// ── Rights sections (Team → Roles) ────────────────────────────────────────────
//
// The role editor's rights matrix, section by section. It used to carry its own
// `GROUP_LINE` + `GROUP_MODULE` maps inside the page, and they drifted: Expenses
// was marked SFA while every other surface (route guard, sidebar, custom fields,
// mobile entitlements, provisioning) calls it WFA, so a WFA tenant with the
// Expense module ON could use Expenses everywhere EXCEPT grant anyone the right
// to — reported by tenant 001317 on 2026-12-14. Quotations (CRM) and the
// catalogue (CRM or SFA) were wrong the same way, and two keys named sections
// that had since been merged away, which left that section gated by nothing.
//
// EVERY section is listed, base features included, as an explicit `{}`. A
// section missing from this table — or a key here naming no section — fails
// rights-group-gates.test.ts rather than silently showing or hiding rights.
//
// Per-right gating still lives on the right itself (`line` in
// permission-groups.ts), for a single-line right inside a shared section.
export const RIGHTS_GROUP_GATES: Readonly<Record<string, SurfaceGate>> =
  Object.freeze({
    // Base — every plan.
    Dashboard: {},
    Customers: {},
    "Task Management": {},
    "Data Import": {},
    Reports: {},
    "Login Access": {},
    "Team & Roles": {},
    "Notifications & Alarms": {},
    Settings: {},
    // Attendance, Leave & Holiday management is sold in every column, so its
    // rights must be grantable on every plan — same reason
    // /location-tracking/leaves and /location-tracking/attendance carry no
    // route gate.
    Leave: {},
    "Mobile App, Location & Attendance": {},
    // Masters follow the modules they configure; these three are mixed bags
    // (payment types, task types, tax slabs, units) that every plan can need.
    "Masters — Sales": {},
    "Masters — HR": {},
    "Masters — Workspace": {},
    // ── CRM ──
    Leads: { line: "crm" },
    "Deals / Pipeline": { line: "crm" },
    "Masters — Leads & Deals": { line: "crm" },
    "WhatsApp Features": { line: "crm", configModule: "whatsapp" },
    Quotations: { line: "crm", configModule: "quotation" },
    // ── Catalogue: CRM or SFA ──
    "Catalogue (Products)": { anyLine: CATALOG_LINES },
    // ── SFA ──
    Orders: { line: "sfa" },
    Dispatch: { line: "sfa", configModule: "dispatch" },
    "Stock / Inventory": { line: "sfa", configModule: "stock" },
    "Payments & Finance": { line: "sfa", configModule: "payment" },
    "Customer Financials": { line: "sfa" },
    "Schemes & Pricing": { line: "sfa", configModule: "scheme" },
    "Route Management": { line: "sfa", configModule: "route" },
    // ── WFA ──
    Expenses: { line: "wfa", configModule: "expense" },
    Visits: { line: "wfa" },
    "Mobile Field Rules": { line: "wfa" },
    "Masters — Geography & Field": { configModule: "territory" },
    // ── FSM ──
    "Service Assets": { line: "fsm" },
    "Service Settings": { line: "fsm" },
    // Data Visibility (view_child/parent_data) means nothing without a
    // reporting tree, so it follows that toggle rather than a plan line.
    "Data Visibility": { configModule: "reporting_hierarchy" },
  });

// ── Every gate in one place, for audits ───────────────────────────────────────
//
// Keyed by a human label so a failing test names the surface it found. Exists
// so a check can run across ALL gates at once — custom-features.test.ts uses it
// to prove no gate names a per-client switch that does not exist, which would
// hide a screen from the one client it was built for and from everyone else,
// with nothing in the UI to say why.
export const ALL_GATES: Readonly<Record<string, SurfaceGate>> = Object.freeze({
  ...Object.fromEntries(
    ROUTE_GATES.map(({ prefix, ...gate }) => [`route:${prefix}`, gate]),
  ),
  ...Object.fromEntries(
    Object.entries(IMPORT_GATES).map(([k, g]) => [`import:${k}`, g]),
  ),
  ...Object.fromEntries(
    Object.entries(CUSTOM_FIELD_GATES).map(([k, g]) => [`custom-field:${k}`, g]),
  ),
  ...Object.fromEntries(
    Object.entries(RIGHTS_GROUP_GATES).map(([k, g]) => [`rights:${k}`, g]),
  ),
});
