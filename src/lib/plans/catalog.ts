// ============================================================
// OZZO Plan Catalog — canonical plan → product-line → module map.
//
// Single source of truth for what each commercial plan unlocks. Pure data and
// pure functions only: no DB, no React, no Supabase. The super-admin write
// path, the tenant module-settings guard, and the client-side gating in
// use-auth all derive from here so the three can never drift.
//
// Commercial model (see OZZO Pricing & Feature Catalogue v1.0):
//   Four product lines — CRM, WFA (Workforce Automation), SFA, FSM (Field
//   Service Management).
//   SFA and FSM both always include WFA. A plan is a combination of lines.
// ============================================================

// "dms" is an ADD-ON line. It is never produced by planLines(): see ADDON_LINES
// below and §3 of ozzo-dms-product-v1.md. Keeping it inside ProductLine means
// surface-gates.ts and the RLS ceiling speak one vocabulary.
export type ProductLine = "crm" | "wfa" | "sfa" | "fsm" | "dms";

/**
 * Lines that are sold separately and granted per account, never implied by a
 * plan code. Stored in `accounts.addon_lines`.
 *
 * Why this exists rather than a ninth plan code: `account_has_line` ends with
 * `else (p_line is distinct from 'fsm')`, so a legacy or unknown plan is
 * granted every line but FSM — and account 001001 is a legacy Enterprise plan.
 * An ordinary `dms` line would have switched the DMS on, free, for every
 * existing tenant the day its migration ran.
 */
export type AddonLine = "dms";

export const ADDON_LINES: readonly AddonLine[] = ["dms"] as const;

export const ADDON_LABEL: Record<AddonLine, string> = {
  dms: "DMS (distributor portal)",
};

/** True only when the account has been explicitly granted the add-on. */
export function accountHasAddonLine(
  addonLines: string[] | null | undefined,
  line: AddonLine
): boolean {
  return Array.isArray(addonLines) && addonLines.includes(line);
}

// The eight sellable plans. There is no separate "Trial" plan: a paid trial is
// just a real plan (e.g. SFA) with a subscription_expires_at set to the trial
// end date. New signups default to CRM.
export type PlanId =
  | "CRM"
  | "WFA"
  | "CRM_WFA"
  | "SFA"
  | "CRM_SFA"
  | "FSM"
  | "CRM_FSM"
  | "SFA_FSM";

export const PLAN_IDS: readonly PlanId[] = [
  "CRM",
  "WFA",
  "CRM_WFA",
  "SFA",
  "CRM_SFA",
  "FSM",
  "CRM_FSM",
  "SFA_FSM",
] as const;

/** Human label as shown in super-admin and on invoices. */
export const PLAN_LABEL: Record<PlanId, string> = {
  CRM: "CRM",
  WFA: "WFA",
  CRM_WFA: "CRM + WFA",
  SFA: "SFA",
  CRM_SFA: "CRM + SFA",
  FSM: "FSM",
  CRM_FSM: "CRM + FSM",
  SFA_FSM: "SFA + FSM",
};

/** What each line gives a new customer, in the words of the sign-up page. */
export const LINE_HIGHLIGHTS: Record<Exclude<ProductLine, AddonLine>, string> = {
  crm: "CRM: leads, deals, customers, tasks and quotations",
  wfa: "Field team: attendance, leave, live tracking, expenses and territory",
  sfa: "Sales: orders, dispatch, payments and outstanding",
  fsm: "Service: service jobs for your field team",
};

/** One line per product in the plan, so CRM + WFA never reads as CRM alone. */
export function planHighlights(plan: PlanId): string[] {
  return (["crm", "wfa", "sfa", "fsm"] as const)
    .filter((line) => PLAN_LINES[plan][line])
    .map((line) => LINE_HIGHLIGHTS[line]);
}

/** Per-user monthly price in INR (annual base). */
export const PLAN_PRICE: Record<PlanId, number> = {
  CRM: 100,
  WFA: 150,
  CRM_WFA: 200,
  SFA: 300,
  CRM_SFA: 400,
  // PLACEHOLDERS — not founder-approved (FSM spec section 10 ruling 1).
  // Do not publish these prices until they are confirmed.
  FSM: 500,
  CRM_FSM: 600,
  SFA_FSM: 800,
};

/**
 * Which product lines each plan turns on. SFA includes WFA, so the SFA plan
 * has wfa:true.
 */
export const PLAN_LINES: Record<PlanId, Partial<Record<ProductLine, boolean>>> = {
  CRM: { crm: true, wfa: false, sfa: false, fsm: false },
  WFA: { crm: false, wfa: true, sfa: false, fsm: false },
  CRM_WFA: { crm: true, wfa: true, sfa: false, fsm: false },
  SFA: { crm: false, wfa: true, sfa: true, fsm: false },
  CRM_SFA: { crm: true, wfa: true, sfa: true, fsm: false },
  // FSM includes WFA, exactly as SFA does.
  FSM: { crm: false, wfa: true, sfa: false, fsm: true },
  CRM_FSM: { crm: true, wfa: true, sfa: false, fsm: true },
  SFA_FSM: { crm: false, wfa: true, sfa: true, fsm: true },
};

// ── The 9 admin-configurable module keys (existing module_settings shape) ──
export type ModuleKey =
  | "whatsapp"
  | "quotation"
  | "expense"
  | "dispatch"
  | "pending_dispatch"
  | "territory"
  | "reporting_hierarchy"
  | "route"
  | "payment"
  | "scheme"
  | "stock"
  | "service"
  | "multi_shift"
  | "target";

export const MODULE_KEYS: readonly ModuleKey[] = [
  "whatsapp",
  "quotation",
  "expense",
  "dispatch",
  "pending_dispatch",
  "territory",
  "reporting_hierarchy",
  "route",
  "payment",
  "scheme",
  "stock",
  "service",
  "multi_shift",
  "target",
] as const;

/** Which product line owns each configurable module. */
export const MODULE_LINE: Record<ModuleKey, ProductLine> = {
  // CRM line
  whatsapp: "crm",
  quotation: "crm",
  // WFA line
  expense: "wfa",
  territory: "wfa",
  reporting_hierarchy: "wfa",
  // Punching in and out is sold in every column of the pricing sheet and is
  // deliberately ungated (see the note in mobile home.tsx). Running SEVERAL
  // shifts is a different thing: it is workforce management, so it sits on the
  // WFA line rather than being free with attendance.
  multi_shift: "wfa",
  // Targets measure SALES work -- order volume, order value, product
  // categories -- so they ride the SFA line, not WFA. A WFA-only tenant has no
  // orders to set a target against.
  target: "sfa",
  // SFA line
  // Route Management (RTM) is sold with SFA, not WFA — see the founder's
  // Pricing, Packages & Plans sheet (2026-09-26). Moved here from the WFA
  // line; no WFA or CRM+WFA account had it enabled when this changed.
  route: "sfa",
  dispatch: "sfa",
  pending_dispatch: "sfa",
  payment: "sfa",
  scheme: "sfa",
  stock: "sfa",
  // FSM line
  service: "fsm",
};

/**
 * Modules that stay OFF when a plan is first applied even though their line is
 * on, because they are optional or Available-Soon. They remain *allowable* —
 * the tenant admin may switch them on — but are not defaulted on.
 */
const DEFAULT_OFF: ReadonlySet<ModuleKey> = new Set([
  "route", // Beat Planning: optional, free-visit mode is the default
  "reporting_hierarchy", // User Hierarchy: Available Soon, ships off
  "scheme", // Scheme Management: opt-in from Catalogue Settings, ships off
  "stock", // Stock Management: opt-in from Catalogue Settings, ships off
  // Multiple Shifts: opt-in, ships off. One company-wide shift stays the
  // default behaviour for every existing tenant, which is the whole reason the
  // feature can be deployed without re-judging anybody's attendance history.
  "multi_shift",
  // Targets ship OFF: an account with no targets set should see no half-empty
  // Target vs Achievement card on every rep's home screen.
  "target",
]);

// ── Legacy plan names still present in the DB (pre-migration) ──
// Free / Basic / Pro / Enterprise / Premium predate the line model. Until a
// super-admin assigns a real new plan, `planLines` treats any non-new value as
// FULL access so no live tenant loses features on deploy. `isNewPlan`
// distinguishes the new sellable plans from those legacy values.
export function isNewPlan(raw: unknown): raw is PlanId {
  return typeof raw === "string" && (PLAN_IDS as readonly string[]).includes(raw);
}

/**
 * The plan a sign-up link names, however the link was typed.
 *
 * The plan code is `CRM_WFA`, but people write what they see: "CRM+WFA". In a
 * web address `+` means a space, so that link arrived as "CRM WFA", matched no
 * plan, and the new customer was silently created as CRM only — no attendance,
 * expenses or territory. So the separator and the order are ignored, and only
 * the product names count. SFA and FSM already contain WFA, so naming it beside
 * them changes nothing. Null for anything we do not sell.
 */
export function parsePlanParam(raw: unknown): PlanId | null {
  if (typeof raw !== "string") return null;
  const joined = raw.toUpperCase().replace(/[^A-Z0-9]+/g, "");
  if (!/^(CRM|WFA|SFA|FSM)+$/.test(joined)) return null;
  const named = new Set(joined.match(/.{3}/g));
  if (named.has("SFA") || named.has("FSM")) named.delete("WFA");
  return (
    PLAN_IDS.find((id) => {
      const parts = id.split("_");
      return parts.length === named.size && parts.every((p) => named.has(p));
    }) ?? null
  );
}

/**
 * Product lines granted by a stored subscription_plan value.
 * - A known new PlanId → its line map.
 * - A legacy/unknown value → full access to crm/wfa/sfa (safe default; nothing
 *   locks out until the account is explicitly re-planned). NOT fsm: that line
 *   was invented after those tenants signed up, so it was never part of their
 *   "full access", and granting it would switch the unfinished `service` module
 *   on for every legacy tenant.
 */
export function planLines(rawPlan: unknown): Record<ProductLine, boolean> {
  if (isNewPlan(rawPlan)) {
    const p = PLAN_LINES[rawPlan];
    // A plan never grants an add-on line: a missing key is false.
    return {
      crm: p.crm ?? false,
      wfa: p.wfa ?? false,
      sfa: p.sfa ?? false,
      fsm: p.fsm ?? false,
      dms: false,
    };
  }
  // Legacy/unknown plans: dms MUST stay false, or the add-on is given away free.
  return { crm: true, wfa: true, sfa: true, fsm: false, dms: false };
}

/**
 * Lines an ACCOUNT has: its plan's lines plus every explicitly granted add-on.
 * planLines stays plan-only; use this where the question is "does this account
 * have line X". An undefined/null addon list (column not present yet) means no
 * add-ons, i.e. exactly planLines.
 */
export function accountLines(
  rawPlan: unknown,
  addonLines: string[] | null | undefined
): Record<ProductLine, boolean> {
  const lines = planLines(rawPlan);
  for (const a of ADDON_LINES) {
    if (accountHasAddonLine(addonLines, a)) lines[a] = true;
  }
  return lines;
}

/**
 * True if the plan grants the given product line.
 *
 * Add-on lines are excluded on purpose: a plan code can never grant an add-on,
 * so a function that takes only a plan cannot answer for one. Ask
 * accountLines(plan, addonLines) instead.
 */
export function planHasLine(
  rawPlan: unknown,
  line: Exclude<ProductLine, AddonLine>
): boolean {
  return planLines(rawPlan)[line];
}

/** The module keys a plan is *allowed* to enable (its line is on). */
export function allowedModules(rawPlan: unknown): Set<ModuleKey> {
  const lines = planLines(rawPlan);
  return new Set(MODULE_KEYS.filter((k) => lines[MODULE_LINE[k]]));
}

/**
 * The module_settings a plan starts with when it is first applied:
 * every allowed module ON, except the DEFAULT_OFF ones.
 */
export function defaultModuleSettings(
  rawPlan: unknown,
): Record<ModuleKey, boolean> {
  const allowed = allowedModules(rawPlan);
  const out = {} as Record<ModuleKey, boolean>;
  for (const k of MODULE_KEYS) {
    out[k] = allowed.has(k) && !DEFAULT_OFF.has(k);
  }
  return out;
}

/**
 * Hard-lock: clamp a *desired* module_settings map to what the plan allows.
 * The tenant admin may turn allowed modules on or off, but any module outside
 * the plan is forced false regardless of what was requested or previously
 * stored. This is the server-side ceiling that makes plans enforceable.
 */
export function clampModuleSettings(
  rawPlan: unknown,
  desired: Partial<Record<ModuleKey, boolean>> | null | undefined,
): Record<ModuleKey, boolean> {
  const allowed = allowedModules(rawPlan);
  const out = {} as Record<ModuleKey, boolean>;
  for (const k of MODULE_KEYS) {
    out[k] = allowed.has(k) ? desired?.[k] === true : false;
  }
  return out;
}
