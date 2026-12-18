import { ROUTE_PERMISSION_GROUPS } from "@/lib/route/permissions";
import { PERMISSIONS } from "@/lib/auth/permissions-registry";
import type { SurfaceGate } from "@/lib/plans/surface-gates";

/**
 * Single source of truth for the role-editor "Rights" catalogue.
 *
 * Moved out of the roles page so the command palette can index the same rows
 * (and deep-link to them) without maintaining a second copy that drifts. The
 * roles page re-imports `PERMISSION_GROUPS` and `PermGroup` from here; the
 * palette uses the derived `PERMISSION_INDEX`. There used to be a `PermLine`
 * union here as well, for a per-right plan gate; rights carry a full
 * `SurfaceGate` now, so there is one gate vocabulary in the app rather than two.
 */
export type PermGroup = {
  category: string;
  // A permission may carry its OWN `gate` when it sits inside an otherwise
  // always-shown group but belongs to a single product line or module — the
  // Reports group is the case that matters: it is shown on every plan (every
  // column of the sheet sells "Reports"), but "Sales & Order Reports",
  // "Payment Reports", "Ageing / Outstanding Reports" and "Stock Reports" are
  // all SFA, and "Expense Reports" is WFA with the Expense module on. A WFA
  // tenant was offered all four Sales rights, and a CRM tenant every one of
  // them — rights over screens its plan refuses to open. Reported 2026-12-14.
  //
  // Section-level gating is RIGHTS_GROUP_GATES in lib/plans/surface-gates.ts;
  // this is the per-right gate inside a shared section, read by the same
  // `gatePasses`. Both are asserted by rights-group-gates.test.ts.
  //
  // `hint` is one line of plain English under the label, for rights whose
  // scope is wider than the label can say — e.g. "Edit routes" also covering
  // the customers on the route. Optional; most rights do not need one.
  permissions: { id: string; label: string; gate?: SurfaceGate; hint?: string }[];
  danger?: boolean;
  note?: string;
};

// Shown on sections whose features live only in the Web admin portal (masters, settings, imports,
// WhatsApp, team & roles). The mobile app has no screens for these, so ticking them changes nothing
// on a phone. The banner stops admins expecting a mobile effect.
export const WEB_ONLY_NOTE =
  "🖥️ These rights apply to the Web admin portal only — they have no effect on the mobile app.";

export const PERMISSION_GROUPS: PermGroup[] = [
  {
    // Base right — the home dashboard exists on every plan (its sections adapt to
    // the plan), so this must NOT be line-gated. Kept out of GROUP_LINE so a
    // WFA/SFA-only account can still grant it on web + mobile.
    category: "Dashboard",
    permissions: [
      { id: PERMISSIONS.CRM.VIEW_DASHBOARD, label: "View Dashboard" },
    ],
  },
  {
    category: "Leads",
    permissions: [
      { id: PERMISSIONS.CRM.VIEW_LEADS, label: "View Leads" },
      { id: PERMISSIONS.CRM.CREATE_LEADS, label: "Create Leads" },
      { id: PERMISSIONS.CRM.EDIT_LEADS, label: "Edit Leads" },
      { id: PERMISSIONS.CRM.DELETE_LEADS, label: "Delete Leads" },
      { id: PERMISSIONS.CRM.CONVERT_LEADS, label: "Convert Lead to Customer" },
      { id: PERMISSIONS.CRM.ASSIGN_LEADS, label: "Assign Leads to Others" },
      { id: PERMISSIONS.CRM.CHANGE_LEAD_OWNER, label: "Change Lead Owner" },
      { id: PERMISSIONS.CRM.MANAGE_LEAD_COLLABORATORS, label: "Add / Remove Lead Collaborators" },
      { id: PERMISSIONS.CRM.IMPORT_LEADS, label: "Import Leads" },
      { id: PERMISSIONS.CRM.EXPORT_LEADS, label: "Export Leads" },
    ]
  },
  {
    category: "Deals / Pipeline",
    permissions: [
      { id: PERMISSIONS.DEALS.VIEW, label: "View Deals" },
      { id: PERMISSIONS.DEALS.CREATE, label: "Create Deals" },
      { id: PERMISSIONS.DEALS.EDIT, label: "Edit Deals" },
      { id: PERMISSIONS.DEALS.DELETE, label: "Delete Deals" },
      { id: PERMISSIONS.DEALS.MOVE_STAGE, label: "Move Deal Between Stages" },
      { id: PERMISSIONS.DEALS.CONVERT_TO_QUOTATION, label: "Convert Deal to Quotation" },
      { id: PERMISSIONS.DEALS.CHANGE_OWNER, label: "Change Deal Owner" },
      { id: PERMISSIONS.DEALS.MANAGE_COLLABORATORS, label: "Add / Remove Deal Collaborators" },
      { id: PERMISSIONS.DEALS.EXPORT, label: "Export Deals" },
    ]
  },
  {
    category: "Quotations",
    permissions: [
      { id: PERMISSIONS.QUOTATIONS.VIEW, label: "View Quotations" },
      { id: PERMISSIONS.QUOTATIONS.CREATE, label: "Create Quotations" },
      { id: PERMISSIONS.QUOTATIONS.EDIT, label: "Edit Quotations" },
      { id: PERMISSIONS.QUOTATIONS.DELETE, label: "Delete Quotations" },
      { id: PERMISSIONS.QUOTATIONS.PRINT, label: "Print / Export Quotation PDF" },
      { id: PERMISSIONS.QUOTATIONS.SHARE, label: "Share Quotation (PDF / Link)" },
    ]
  },
  {
    category: "Customers",
    permissions: [
      { id: PERMISSIONS.CRM.VIEW_CONTACTS, label: "View Customers" },
      { id: PERMISSIONS.CRM.CREATE_CONTACTS, label: "Create Customers" },
      { id: PERMISSIONS.CRM.EDIT_CONTACTS, label: "Edit Customers" },
      { id: PERMISSIONS.CRM.DELETE_CONTACTS, label: "Delete Customers" },
      { id: PERMISSIONS.CRM.IMPORT_CONTACTS, label: "Import Customers" },
      { id: PERMISSIONS.CRM.EXPORT_CONTACTS, label: "Export Customers" },
    ]
  },
  {
    category: "Catalogue (Products)",
    permissions: [
      { id: PERMISSIONS.CATALOGUE.VIEW_PRODUCTS, label: "View Products" },
      { id: PERMISSIONS.CATALOGUE.CREATE_PRODUCTS, label: "Create Products" },
      { id: PERMISSIONS.CATALOGUE.EDIT_PRODUCTS, label: "Edit Products" },
      { id: PERMISSIONS.CATALOGUE.DELETE_PRODUCTS, label: "Delete Products" },
      { id: PERMISSIONS.CATALOGUE.IMPORT_PRODUCTS, label: "Import Products" },
      { id: PERMISSIONS.CATALOGUE.EXPORT_PRODUCTS, label: "Export Products" },
      { id: PERMISSIONS.CATALOGUE.MANAGE_UNITS, label: "Manage Product Units" },
      { id: PERMISSIONS.CATALOGUE.MANAGE_CATEGORIES, label: "Manage Product Categories / Sub-categories" },
    ]
  },
  {
    category: "Orders",
    permissions: [
      { id: PERMISSIONS.CRM.VIEW_ORDERS, label: "View Orders" },
      { id: PERMISSIONS.CRM.CREATE_ORDERS, label: "Create Orders" },
      { id: PERMISSIONS.CRM.EDIT_ORDERS, label: "Edit Orders" },
      { id: PERMISSIONS.CRM.DELETE_ORDERS, label: "Delete Orders" },
      { id: PERMISSIONS.CRM.APPLY_ORDER_DISCOUNT, label: "Apply Discounts on Orders" },
      { id: PERMISSIONS.CRM.OVERRIDE_ORDER_PRICE, label: "Change Product Price on a Line" },
      { id: PERMISSIONS.CRM.EDIT_ORDER_TAX, label: "Edit Tax on an Order" },
      { id: PERMISSIONS.CRM.MANAGE_ORDER_STATUS, label: "Manage Order Status (approve / reject / cancel)" },
      { id: PERMISSIONS.CRM.IMPORT_ORDERS, label: "Import Orders" },
      { id: PERMISSIONS.CRM.EXPORT_ORDERS, label: "Export Orders" },
      { id: PERMISSIONS.CRM.SHARE_ORDERS, label: "Share Order (PDF / Link)" },
    ]
  },
  {
    category: "Dispatch",
    permissions: [
      { id: PERMISSIONS.DISPATCH.VIEW, label: "View Dispatches" },
      { id: PERMISSIONS.DISPATCH.CREATE, label: "Create Dispatch" },
      { id: PERMISSIONS.DISPATCH.EDIT, label: "Edit Dispatch" },
      { id: PERMISSIONS.DISPATCH.DELETE, label: "Delete Dispatch" },
      { id: PERMISSIONS.DISPATCH.IMPORT, label: "Import Dispatch" },
      { id: PERMISSIONS.DISPATCH.EXPORT, label: "Export Dispatch" },
      { id: PERMISSIONS.DISPATCH.SHARE, label: "Share Dispatch Details" },
      { id: PERMISSIONS.DISPATCH.TRANSPORT_COMPULSORY, label: "Transport Details Compulsory" },
      { id: PERMISSIONS.DISPATCH.MARK_IN_TRANSIT, label: "Mark Dispatch In Transit" },
      { id: PERMISSIONS.DISPATCH.MARK_DELIVERED, label: "Mark Dispatch Delivered",
        hint: "A delivery boy needs this and View Dispatches, nothing more." },
    ]
  },
  {
    category: "Stock / Inventory",
    note: "On mobile, stock is view-only (gated by View Stock, shown while placing an order). Manage Stock and Import Opening Stock apply to the web app only.",
    permissions: [
      { id: PERMISSIONS.STOCK.VIEW, label: "View Stock (closing stock, ledger, report)" },
      { id: PERMISSIONS.STOCK.MANAGE, label: "Manage Stock — set opening, Stock In / Out adjustments (Web only)" },
      { id: PERMISSIONS.STOCK.IMPORT, label: "Import Opening Stock (Web only)" },
    ]
  },
  {
    category: "Data Import",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.IMPORT.DATA, label: "Import Data (upload files to bulk-add records)" },
      { id: PERMISSIONS.IMPORT.MANAGE, label: "Manage Imports (undo an import, save mapping templates, create missing values)" },
    ]
  },
  {
    category: "Payments & Finance",
    permissions: [
      { id: PERMISSIONS.PAYMENTS.VIEW, label: "View Payments" },
      { id: PERMISSIONS.PAYMENTS.CREATE, label: "Create / Collect Payments" },
      { id: PERMISSIONS.PAYMENTS.EDIT, label: "Edit Pending Payments" },
      { id: PERMISSIONS.PAYMENTS.CANCEL, label: "Cancel Payments" },
      { id: PERMISSIONS.PAYMENTS.APPROVE, label: "Approve Payments" },
      { id: PERMISSIONS.PAYMENTS.REJECT, label: "Reject Payments" },
      { id: PERMISSIONS.PAYMENTS.VIEW_ATTACHMENTS, label: "View Payment Attachments (Cheques, Receipts)" },
      { id: PERMISSIONS.PAYMENTS.VIEW_REPORTS, label: "View Payment Reports" },
      { id: PERMISSIONS.PAYMENTS.EXPORT_REPORTS, label: "Export Payment Reports" },
      { id: PERMISSIONS.PAYMENTS.BACKDATE, label: "Backdate Payments (beyond the allowed window)" },
    ]
  },
  {
    category: "Customer Financials",
    permissions: [
      { id: PERMISSIONS.CUSTOMERS.VIEW_OUTSTANDING, label: "View Customer Outstanding" },
      { id: PERMISSIONS.CUSTOMERS.VIEW_FINANCIALS, label: "View Customer Financial Details" },
      { id: PERMISSIONS.CUSTOMERS.VIEW_CUSTOMER_CREDIT_LIMIT, label: "View Credit Limit & Available Credit" },
      { id: PERMISSIONS.CUSTOMERS.VIEW_CUSTOMER_PAYMENT_HISTORY, label: "View Customer Payment History" },
      { id: PERMISSIONS.CUSTOMERS.MANAGE_CREDIT, label: "Manage Credit Limits & Terms" },
      { id: PERMISSIONS.CUSTOMERS.VIEW_OPENING_BALANCE, label: "View Opening Balance" },
      { id: PERMISSIONS.CUSTOMERS.EDIT_OPENING_BALANCE, label: "Edit Opening Balance" },
    ]
  },
  {
    category: "Task Management",
    permissions: [
      { id: PERMISSIONS.TASKS.VIEW, label: "View Tasks" },
      { id: PERMISSIONS.TASKS.CREATE, label: "Create Task" },
      { id: PERMISSIONS.TASKS.EDIT, label: "Edit Task" },
      { id: PERMISSIONS.TASKS.DELETE, label: "Delete Task" },
      { id: PERMISSIONS.TASKS.ASSIGN_PARENT, label: "Assign Tasks to Parent User" },
      { id: PERMISSIONS.TASKS.ASSIGN_CHILD, label: "Assign Tasks to Child User" },
      { id: PERMISSIONS.TASKS.ASSIGN_ALL, label: "Assign Tasks to All Users" },
    ]
  },
  {
    category: "WhatsApp Features",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.WHATSAPP.VIEW, label: "Access WhatsApp Dashboard" },
      { id: PERMISSIONS.WHATSAPP.SEND, label: "Send Message / Reply" },
      { id: PERMISSIONS.WHATSAPP.VIEW_BROADCASTS, label: "Manage Broadcasts" },
      { id: PERMISSIONS.WHATSAPP.VIEW_AUTOMATIONS, label: "Manage Automations" },
      { id: PERMISSIONS.WHATSAPP.VIEW_FLOWS, label: "Manage Workflows" },
      { id: PERMISSIONS.WHATSAPP.VIEW_TEMPLATES, label: "Manage Message Templates" },
      { id: PERMISSIONS.WHATSAPP.VIEW_AI_ASSISTANT, label: "Manage AI Knowledge Base" },
    ]
  },
  {
    category: "Route Management",
    // Sourced from the Route SDK's permission definitions so keys/labels stay in one place.
    //
    // Nine rights, flat. This used to render twenty checkboxes under four
    // sub-headings prefixed into the label ("Route customers · Reorder
    // customers"), which read like four separate modules and was the founder's
    // "too much confusing". The sub-grouping is gone; see lib/route/permissions.ts
    // for which old keys each surviving right now covers.
    note: "Each right covers the whole job — \"Edit routes\" includes adding, removing and reordering the customers on a route and changing its schedule.",
    permissions: ROUTE_PERMISSION_GROUPS.flatMap((g) =>
      g.keys.map((k) => ({ id: k.key as string, label: k.label, hint: k.hint }))
    ),
  },
  {
    category: "Expenses",
    permissions: [
      { id: PERMISSIONS.EXPENSES.VIEW, label: "View Expenses" },
      { id: PERMISSIONS.EXPENSES.CREATE, label: "Create Expense" },
      { id: PERMISSIONS.EXPENSES.EDIT, label: "Edit Expense" },
      { id: PERMISSIONS.EXPENSES.DELETE, label: "Delete Expense" },
      { id: PERMISSIONS.EXPENSES.APPROVE, label: "Approve Expense" },
      { id: PERMISSIONS.EXPENSES.REJECT, label: "Reject Expense" },
      { id: PERMISSIONS.EXPENSES.EXPORT, label: "Export Expenses" },
    ]
  },
  {
    category: "Schemes & Pricing",
    permissions: [
      { id: PERMISSIONS.SCHEMES.VIEW, label: "View Schemes" },
      { id: PERMISSIONS.SCHEMES.CREATE, label: "Create Scheme" },
      { id: PERMISSIONS.SCHEMES.EDIT, label: "Edit Scheme" },
      { id: PERMISSIONS.SCHEMES.TOGGLE, label: "Activate / Deactivate Scheme" },
      { id: PERMISSIONS.SCHEMES.DELETE, label: "Delete Scheme" },
    ]
  },
  {
    category: "Visits",
    permissions: [
      { id: PERMISSIONS.VISITS.VIEW, label: "View Customer Visits" },
      { id: PERMISSIONS.MOBILE.VISIT_CHECKIN, label: "Check-in / Record Visit (Mobile)" },
      { id: PERMISSIONS.MOBILE.EDIT_GEOTAG, label: "Edit Visit / Customer Geo-tag" },
      { id: PERMISSIONS.VISITS.EXPORT, label: "Export Visits" },
    ]
  },
  {
    category: "Leave",
    permissions: [
      { id: PERMISSIONS.LEAVE.VIEW, label: "View Leaves" },
      { id: PERMISSIONS.LEAVE.MANAGE, label: "Apply / Manage Leave (on behalf)" },
      { id: PERMISSIONS.LEAVE.APPROVE, label: "Approve Leave" },
    ]
  },
  {
    // Merged from the old "Mobile App & Field Force" + "Location & Attendance" sections, which
    // overlapped on View Location Dashboard, Location Map Screen and Allow Mobile Logout. One home
    // for every location / attendance / mobile-device right. The view rights here gate BOTH the web
    // /location-tracking pages and the matching mobile Field Team screens.
    category: "Mobile App, Location & Attendance",
    note: "Location, attendance and mobile-device rights. View Location Dashboard / Live Feed / Tracking Health / Attendance gate the matching pages on BOTH web and the mobile Field Team module.",
    // The section itself is a BASE feature — Attendance, Leave & Holiday
    // Management is sold in every column — so the four live-location rights
    // carry their own `line` instead. Until 2026-12-14 the whole section was
    // gated by two keys that named sections merged away years earlier
    // ("Location & Attendance", "Mobile App & Field Force"), so it was gated by
    // nothing and a CRM-only tenant was offered tracking rights that no screen
    // of theirs can use. See RIGHTS_GROUP_GATES.
    permissions: [
      { id: PERMISSIONS.MOBILE.VIEW_LOCATION_TRACKING, label: "View Location Dashboard", gate: { line: "wfa" } },
      { id: PERMISSIONS.FIELD.VIEW_LIVE_FEED, label: "View Live Feed / All Locations", gate: { line: "wfa" } },
      { id: PERMISSIONS.FIELD.VIEW_LIVE_FEED_MAP, label: "View Map in Live Feed (mobile)", gate: { line: "wfa" } },
      { id: PERMISSIONS.FIELD.VIEW_TRACKING_HEALTH, label: "View Tracking Health", gate: { line: "wfa" } },
      { id: PERMISSIONS.FIELD.VIEW_ATTENDANCE, label: "View Attendance" },
      { id: PERMISSIONS.FIELD.EXPORT_ATTENDANCE, label: "Export Attendance" },
      // Gated on the MODULE, not just the line: with Multiple Shifts off there
      // is one company shift and nothing to manage, so offering the right
      // would be a tickbox that changes nothing -- the 2026-12-14 Reports bug.
      {
        id: PERMISSIONS.FIELD.MANAGE_SHIFTS,
        label: "Manage Shifts",
        gate: { line: "wfa", configModule: "multi_shift" },
        hint: "Create, edit and archive shifts, and assign them to employees.",
      },
      {
        id: PERMISSIONS.FIELD.VIEW_TEAM_SHIFTS,
        label: "View Team Shifts",
        gate: { line: "wfa", configModule: "multi_shift" },
        hint: "See which shift other employees are on. Everyone can always see their own.",
      },
      {
        id: PERMISSIONS.FIELD.MANAGE_TARGETS,
        label: "Manage Targets",
        gate: { line: "sfa", configModule: "target" },
        hint: "Create targets and assign them to employees.",
      },
      {
        id: PERMISSIONS.FIELD.VIEW_TARGETS,
        label: "View Team Targets",
        gate: { line: "sfa", configModule: "target" },
        hint: "See other employees' targets and progress. Everyone can always see their own.",
      },
      { id: PERMISSIONS.MOBILE.ALLOW_LOGOUT, label: "Allow Mobile Logout" },
    ]
  },
  {
    category: "Mobile Field Rules",
    // The old note here said "Leave a box UNticked to require the check (e.g.
    // require a selfie)", which was true of the three "Allow …" rights and
    // the exact opposite of the truth for "Require Selfie on Punch In / Out":
    // mobile reads hasPermission('punch_selfie_required'), so TICKED means
    // required. An admin following the note would have switched the selfie
    // off believing they were switching it on. Both styles are now spelled out.
    note: "Enforced inside the mobile app. Read each label literally: tick an \"Allow …\" box to let the rep skip the check, and tick a \"Require …\" box to make the step compulsory. The two visit check-out rules are ON by default.",
    permissions: [
      { id: PERMISSIONS.FIELD_RULES.ORDER_WITHOUT_CHECKIN, label: "Allow Order without Visit Check-in" },
      { id: PERMISSIONS.FIELD_RULES.PAYMENT_WITHOUT_CHECKIN, label: "Allow Payment without Visit Check-in" },
      { id: PERMISSIONS.FIELD_RULES.VISIT_WITHOUT_PUNCHIN, label: "Allow Visit without Punch-in (Attendance)" },
      { id: PERMISSIONS.FIELD_RULES.PUNCH_SELFIE_REQUIRED, label: "Require Selfie on Punch In / Out",
        hint: "The attendance selfie. This is its only home — it is not a setting anywhere else." },
      { id: PERMISSIONS.FIELD_RULES.CHECKOUT_SELFIE_REQUIRED, label: "Require Selfie on Visit Check-out",
        hint: "The rep must take a photo before they can close a customer visit." },
      { id: PERMISSIONS.FIELD_RULES.VISIT_FEEDBACK_REQUIRED, label: "Require Feedback on Visit Check-out",
        hint: "The rep must choose a visit outcome before they can close a customer visit." },
      { id: PERMISSIONS.FIELD_RULES.ODOMETER_PHOTO_REQUIRED, label: "Require Odometer Photo" },
    ]
  },
  {
    category: "Reports",
    permissions: [
      // Each right follows the report it unlocks, matching that report's row in
      // ROUTE_GATES exactly — granting a right to a screen the plan will not
      // open is a promise the product breaks. Only VIEW_CRM was gated, so a WFA
      // tenant was offered Sales & Order, Payment, Ageing and Stock, and a CRM
      // tenant those four plus Visit / DSR and Expense. 2026-12-14.
      // /reports/orders, /reports/sales
      { id: PERMISSIONS.REPORTS.VIEW_SALES, label: "Sales & Order Reports", gate: { line: "sfa" } },
      // /reports/payments
      { id: PERMISSIONS.REPORTS.VIEW_PAYMENTS, label: "Payment Reports", gate: { line: "sfa", configModule: "payment" } },
      // /reports/ageing
      { id: PERMISSIONS.REPORTS.VIEW_AGEING, label: "Ageing / Outstanding Reports", gate: { line: "sfa" } },
      // /reports/leads, /reports/deals
      { id: PERMISSIONS.REPORTS.VIEW_CRM, label: "Lead & Deal Reports", gate: { line: "crm" } },
      // /reports/visits, /reports/dsr
      { id: PERMISSIONS.REPORTS.VIEW_FIELD, label: "Visit / DSR Reports", gate: { line: "wfa" } },
      // /reports/expenses
      { id: PERMISSIONS.REPORTS.VIEW_EXPENSE, label: "Expense Reports", gate: { line: "wfa", configModule: "expense" } },
      // /reports/stock
      { id: PERMISSIONS.REPORTS.VIEW_STOCK, label: "Stock Reports", gate: { line: "sfa", configModule: "stock" } },
      // Tasks are a base module on every plan, and so are these three.
      { id: PERMISSIONS.REPORTS.VIEW_TASK, label: "Task Reports" },
      { id: PERMISSIONS.REPORTS.EXPORT, label: "Export any Report" },
      { id: PERMISSIONS.REPORTS.SHARE, label: "Share a Report as PDF" },
    ]
  },
  {
    category: "Masters — Sales",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.MASTERS.CREATE_PAYMENT_TYPES, label: "Create Payment Types" },
      { id: PERMISSIONS.MASTERS.EDIT_PAYMENT_TYPES, label: "Edit Payment Types" },
      { id: PERMISSIONS.MASTERS.DELETE_PAYMENT_TYPES, label: "Delete Payment Types" },
      { id: PERMISSIONS.MASTERS.CREATE_EXPENSE_TYPES, label: "Create Expense Types" },
      { id: PERMISSIONS.MASTERS.EDIT_EXPENSE_TYPES, label: "Edit Expense Types" },
      { id: PERMISSIONS.MASTERS.DELETE_EXPENSE_TYPES, label: "Delete Expense Types" },
      { id: PERMISSIONS.MASTERS.CREATE_TASK_TYPES, label: "Create Task / Activity Types" },
      { id: PERMISSIONS.MASTERS.EDIT_TASK_TYPES, label: "Edit Task / Activity Types" },
      { id: PERMISSIONS.MASTERS.DELETE_TASK_TYPES, label: "Delete Task / Activity Types" },
      { id: PERMISSIONS.MASTERS.CREATE_TAX_SLABS, label: "Create Tax Slabs" },
      { id: PERMISSIONS.MASTERS.EDIT_TAX_SLABS, label: "Edit Tax Slabs" },
      { id: PERMISSIONS.MASTERS.DELETE_TAX_SLABS, label: "Delete Tax Slabs" },
      { id: PERMISSIONS.MASTERS.CREATE_PRODUCT_UNITS, label: "Create Product Units" },
      { id: PERMISSIONS.MASTERS.EDIT_PRODUCT_UNITS, label: "Edit Product Units" },
      { id: PERMISSIONS.MASTERS.DELETE_PRODUCT_UNITS, label: "Delete Product Units" },
      { id: PERMISSIONS.MASTERS.CREATE_PRODUCT_CATEGORIES, label: "Create Product Categories" },
      { id: PERMISSIONS.MASTERS.EDIT_PRODUCT_CATEGORIES, label: "Edit Product Categories" },
      { id: PERMISSIONS.MASTERS.DELETE_PRODUCT_CATEGORIES, label: "Delete Product Categories" },
      { id: PERMISSIONS.MASTERS.CREATE_PRICE_LISTS, label: "Create Price Lists" },
      { id: PERMISSIONS.MASTERS.EDIT_PRICE_LISTS, label: "Edit Price Lists" },
      { id: PERMISSIONS.MASTERS.DELETE_PRICE_LISTS, label: "Delete Price Lists" },
    ]
  },
  {
    category: "Masters — Leads & Deals",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.MASTERS.CREATE_LEAD_SOURCES, label: "Create Lead Sources" },
      { id: PERMISSIONS.MASTERS.EDIT_LEAD_SOURCES, label: "Edit Lead Sources" },
      { id: PERMISSIONS.MASTERS.DELETE_LEAD_SOURCES, label: "Delete Lead Sources" },
      { id: PERMISSIONS.MASTERS.CREATE_LEAD_STATUSES, label: "Create Lead Statuses" },
      { id: PERMISSIONS.MASTERS.EDIT_LEAD_STATUSES, label: "Edit Lead Statuses" },
      { id: PERMISSIONS.MASTERS.DELETE_LEAD_STATUSES, label: "Delete Lead Statuses" },
      { id: PERMISSIONS.MASTERS.CREATE_LEAD_INDUSTRIES, label: "Create Lead Industries" },
      { id: PERMISSIONS.MASTERS.EDIT_LEAD_INDUSTRIES, label: "Edit Lead Industries" },
      { id: PERMISSIONS.MASTERS.DELETE_LEAD_INDUSTRIES, label: "Delete Lead Industries" },
      { id: PERMISSIONS.MASTERS.CREATE_PIPELINES, label: "Create Deal Pipelines & Stages" },
      { id: PERMISSIONS.MASTERS.EDIT_PIPELINES, label: "Edit Deal Pipelines & Stages" },
      { id: PERMISSIONS.MASTERS.DELETE_PIPELINES, label: "Delete Deal Pipelines & Stages" },
    ]
  },
  {
    category: "Masters — Geography & Field",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.MASTERS.CREATE_TERRITORIES, label: "Create Territories" },
      { id: PERMISSIONS.MASTERS.EDIT_TERRITORIES, label: "Edit Territories" },
      { id: PERMISSIONS.MASTERS.DELETE_TERRITORIES, label: "Delete Territories" },
      { id: PERMISSIONS.MASTERS.CREATE_GEOFENCES, label: "Create Geofences" },
      { id: PERMISSIONS.MASTERS.EDIT_GEOFENCES, label: "Edit Geofences" },
      { id: PERMISSIONS.MASTERS.DELETE_GEOFENCES, label: "Delete Geofences" },
      // Attendance Locations fence punch-in / punch-out, which only exists on the
      // WFA line — hidden on a CRM-only plan.
      { id: PERMISSIONS.MASTERS.CREATE_ATTENDANCE_LOCATIONS, label: "Create Attendance Locations", gate: { line: "wfa" } },
      { id: PERMISSIONS.MASTERS.EDIT_ATTENDANCE_LOCATIONS, label: "Edit Attendance Locations", gate: { line: "wfa" } },
      { id: PERMISSIONS.MASTERS.DELETE_ATTENDANCE_LOCATIONS, label: "Delete Attendance Locations", gate: { line: "wfa" } },
    ]
  },
  {
    category: "Masters — HR",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.MASTERS.CREATE_LEAVE_TYPES, label: "Create Leave Types" },
      { id: PERMISSIONS.MASTERS.EDIT_LEAVE_TYPES, label: "Edit Leave Types" },
      { id: PERMISSIONS.MASTERS.DELETE_LEAVE_TYPES, label: "Delete Leave Types" },
      { id: PERMISSIONS.MASTERS.CREATE_HOLIDAYS, label: "Create Holidays" },
      { id: PERMISSIONS.MASTERS.EDIT_HOLIDAYS, label: "Edit Holidays" },
      { id: PERMISSIONS.MASTERS.DELETE_HOLIDAYS, label: "Delete Holidays" },
    ]
  },
  {
    category: "Masters — Workspace",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.MASTERS.CREATE_DOCUMENT_TEMPLATES, label: "Create Templates" },
      { id: PERMISSIONS.MASTERS.EDIT_DOCUMENT_TEMPLATES, label: "Edit Templates" },
      { id: PERMISSIONS.MASTERS.DELETE_DOCUMENT_TEMPLATES, label: "Delete Templates" },
      { id: PERMISSIONS.MASTERS.CREATE_CUSTOM_FIELDS, label: "Create Custom Fields" },
      { id: PERMISSIONS.MASTERS.EDIT_CUSTOM_FIELDS, label: "Edit Custom Fields" },
      { id: PERMISSIONS.MASTERS.DELETE_CUSTOM_FIELDS, label: "Delete Custom Fields" },
      { id: PERMISSIONS.MASTERS.CREATE_QUOTATION_TERMS, label: "Create Quotation Terms" },
      { id: PERMISSIONS.MASTERS.EDIT_QUOTATION_TERMS, label: "Edit Quotation Terms" },
      { id: PERMISSIONS.MASTERS.DELETE_QUOTATION_TERMS, label: "Delete Quotation Terms" },
    ]
  },
  {
    category: "Settings",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.SETTINGS.MANAGE_ORG, label: "Manage Organization Settings (module toggles, working days)" },
      { id: PERMISSIONS.SETTINGS.MANAGE_ORDER_SETTINGS, label: "Manage Order Settings" },
      { id: PERMISSIONS.SETTINGS.MANAGE_ROUTE_SETTINGS, label: "Manage Route Settings" },
      { id: PERMISSIONS.SETTINGS.MANAGE_COMPANY_PROFILE, label: "Manage Company Profile" },
      { id: PERMISSIONS.SETTINGS.MANAGE_API_KEYS, label: "Manage API Keys & Webhooks" },
      { id: PERMISSIONS.SETTINGS.MANAGE_WHATSAPP_SETTINGS, label: "Manage WhatsApp Settings" },
      { id: PERMISSIONS.SETTINGS.MANAGE_TAGS, label: "Manage Tags" },
      { id: PERMISSIONS.ADMIN.BILLING, label: "Manage Subscription & Billing" },
    ]
  },
  {
    // FSM line — the roles page gates this on the account owning the FSM line
    // (GROUP_LINE), so WFA / SFA / CRM tenants never see it.
    category: "Service Assets",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.SERVICE_ASSETS.VIEW, label: "View Service Assets" },
      { id: PERMISSIONS.SERVICE_ASSETS.CREATE, label: "Create Service Assets" },
      { id: PERMISSIONS.SERVICE_ASSETS.EDIT, label: "Edit Service Assets" },
      { id: PERMISSIONS.SERVICE_ASSETS.DELETE, label: "Delete / Archive Service Assets" },
      { id: PERMISSIONS.SERVICE_ASSETS.IMPORT, label: "Import Service Assets" },
      { id: PERMISSIONS.SERVICE_ASSETS.EXPORT, label: "Export Service Assets" },
    ]
  },
  {
    category: "Service Settings",
    note: WEB_ONLY_NOTE,
    permissions: [
      { id: PERMISSIONS.SERVICE_SETTINGS.MANAGE, label: "Manage Service Settings (asset types, asset codes)" },
    ]
  },
  {
    category: "Login Access",
    note: "Controls sign-in per surface. Web Access → can log into the web portal. Mobile Access → can log into the Android app. Missing one blocks that surface.",
    permissions: [
      { id: PERMISSIONS.ACCESS.WEB, label: "Web Portal Access" },
      { id: PERMISSIONS.ACCESS.MOBILE, label: "Mobile App Access" },
    ]
  },
  {
    category: "Data Visibility",
    note: "By default a user sees only their OWN records (Leads, Customers, Orders, etc.). These widen that through the reporting hierarchy. Owner/Admin always see everything.",
    permissions: [
      { id: PERMISSIONS.DATA_ACCESS.VIEW_CHILD_DATA, label: "View Subordinate (Child) Data — everyone reporting under this user" },
      { id: PERMISSIONS.DATA_ACCESS.VIEW_PARENT_DATA, label: "View Manager (Parent) Data — this user's reporting chain upward" },
    ]
  },
  {
    category: "Team & Roles",
    danger: true,
    note: `DANGER: a role that can manage roles can grant itself ANY permission. Give this only to trusted admins. ${WEB_ONLY_NOTE}`,
    permissions: [
      { id: PERMISSIONS.ADMIN.VIEW_TEAM_MANAGEMENT, label: "View Team / Employees" },
      { id: PERMISSIONS.TEAM.MANAGE_EMPLOYEES, label: "Create / Edit / Deactivate Employees" },
      { id: PERMISSIONS.TEAM.MANAGE_ROLES, label: "Create / Edit Roles & Permissions" },
      { id: PERMISSIONS.TEAM.APPROVE_DEVICES, label: "Approve Mobile Devices" },
    ]
  },
  {
    category: "Notifications & Alarms",
    note: "Controls which notifications a role RECEIVES (web + mobile). Without a right, that notification is never sent to the user. Each user can additionally mute categories in their own settings.",
    permissions: [
      { id: PERMISSIONS.NOTIFICATIONS.RECEIVE_TASK, label: "Task reminders & task-assigned alerts" },
      { id: PERMISSIONS.NOTIFICATIONS.RECEIVE_ASSIGNMENT, label: "Lead / Deal / Customer assigned to me" },
      { id: PERMISSIONS.NOTIFICATIONS.RECEIVE_ANNOUNCEMENT, label: "Announcements" },
      { id: PERMISSIONS.NOTIFICATIONS.RECEIVE_TEAM_ACTIVITY, label: "Team activity (rep created order / expense / payment / lead / etc.)" },
      { id: PERMISSIONS.NOTIFICATIONS.RECEIVE_PUNCH_ALARM, label: "Punch-in / Punch-out shift alarm (mobile)" },
      { id: PERMISSIONS.NOTIFICATIONS.RECEIVE_ATTENDANCE, label: "Team punch-in / punch-out alerts" },
    ]
  }
];

/**
 * Rights a NEW role starts with ticked.
 *
 * These are the compulsory-by-default field checks. They are modelled as
 * "granted = required" keys, so a role created at `{}` would read as "selfie
 * not required" — the opposite of the intended default. The roles editor
 * spreads this over a new role, and migration 20261105130000 backfilled the
 * same keys onto every role that already existed, so the two paths agree.
 *
 * Only add a key here if its ABSENCE would be the unsafe reading.
 *
 * Deliberately NOT here: punch_selfie_required and odometer_photo_required.
 * They are the same "granted = required" shape, but they have shipped as
 * off-unless-ticked for months. Flipping them would quietly start demanding
 * an odometer photo from every role created after this deploy, on every
 * tenant — a behaviour change nobody asked for. They stay as they are.
 */
export const DEFAULT_ON_PERMISSIONS: Record<string, boolean> = {
  [PERMISSIONS.FIELD_RULES.CHECKOUT_SELFIE_REQUIRED]: true,
  [PERMISSIONS.FIELD_RULES.VISIT_FEEDBACK_REQUIRED]: true,
};

/**
 * Flat index of every right (category + label) for the command palette.
 * Selecting one deep-links to `/team/roles?find=<label>`.
 */
export const PERMISSION_INDEX: { category: string; label: string }[] =
  PERMISSION_GROUPS.flatMap((g) =>
    g.permissions.map((p) => ({ category: g.category, label: p.label })),
  );
