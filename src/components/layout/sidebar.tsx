"use client";

import { Link } from "@/components/ui/link";
import { useLinkStatus } from "next/link";
import { useRouter } from "@/lib/navigation";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, useMemo } from "react";
import { cn } from "@/lib/utils";
import { useAuth, type ModuleSettings } from "@/hooks/use-auth";
import { useExtraSettings, type AssignmentMode } from "@/hooks/use-extra-settings";
import { attendanceFencingOn, readGeoFencing } from "@/lib/location/geofence-config";
import { PERMISSIONS } from "@/lib/auth/permissions-registry";
import { InlineLoader } from "@/components/shared";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useImplementationComplete } from "@/hooks/use-implementation-complete";
import {
  GitBranch,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Radio,
  SlidersHorizontal,
  Settings,
  Shield,
  User,
  Users,
  UsersRound,
  CalendarOff,
  Workflow,
  X,
  Zap,
  CheckSquare,
  ClipboardList,
  Building2,
  Plus,
  Package,
  ShoppingCart,
  Truck,
  PackageCheck,
  Boxes,
  Upload,
  FileText,
  MapPin,
  Bot,
  Map,
  LineChart,
  ChevronDown,
  Briefcase,
  UserPlus,
  Coins,
  PlugZap,
  Tags,
  Percent,
  KeyRound,
  Wallet,
  Palette,
  Bell,
  LayoutGrid,
  Layers,
  Ruler,
  ListChecks,
  Route as RouteIcon,
  CalendarRange,
  Activity,
  Inbox,
  Filter,
  ArrowUpRight,
  PieChart,
  Target,
  Megaphone,
  HeartPulse,
  Banknote,
  AlertTriangle,
  Clock,
  TrendingUp,
  Rocket,
  Wrench,
  PanelLeftClose,
} from "lucide-react";

function isNavItemActive(
  itemHref: string,
  pathname: string,
  searchParams: ReturnType<typeof useSearchParams> | null
): boolean {
  if (itemHref.startsWith("/settings")) {
    if (!pathname.startsWith("/settings")) return false;
    const itemTab =
      new URLSearchParams(itemHref.split("?")[1] || "").get("tab") ||
      new URLSearchParams(itemHref.split("?")[1] || "").get("section") ||
      itemHref.split("/settings/")[1];
    if (!itemTab) {
      return pathname.startsWith("/settings");
    }
    const currentTab =
      searchParams?.get("tab") ||
      searchParams?.get("section") ||
      pathname.split("/settings/")[1] ||
      "overview";
    return itemTab === currentTab;
  }
  return (
    pathname === itemHref ||
    (itemHref !== "/dashboard" && pathname.startsWith(itemHref))
  );
}

const WhatsAppIcon = ({ className }: { className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
  >
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
  </svg>
);
import type { ModuleKey, ProductLine } from "@/lib/plans/catalog";
import { CATALOG_LINES } from "@/lib/plans/surface-gates";
import { BrandWordmark } from "@/components/shared/brand";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational — doesn't affect routing or access.
   */
  beta?: boolean;
  /** Renders a small "Soon" chip — for planned entries not yet functional. */
  soon?: boolean;
  /** RBAC module key for permission checking */
  module?: string;
  /**
   * Explicit RBAC permission key. When set, the item is shown only if
   * `hasPermission(permission)` is true (owner/admin always pass). Used for
   * cross-cutting entries like Import that aren't tied to a `view_<module>` key.
   */
  permission?: string;
  /**
   * Admin-configurable module key. When set, this item is only shown if
   * the admin has enabled the corresponding module in Module Settings.
   */
  configModule?: ModuleKey;
  /**
   * Product-line entitlement. When set, this item is only shown if the account's
   * plan includes that line (CRM / WFA / SFA). Used for features that aren't
   * gated by an admin module toggle — Leads, Deals, Orders and per-line reports.
   */
  line?: ProductLine;
  /** Shown if the plan includes ANY of these lines. The product catalogue is sold
   *  with CRM and with SFA, but not with WFA. */
  anyLine?: readonly ProductLine[];
  /** Shown only if the plan includes EVERY line listed (e.g. Lead Visits need
   *  leads from CRM and visits from WFA). */
  allLines?: readonly ProductLine[];
  /**
   * A per-client switch from @/lib/plans/custom-features. When set, the entry
   * is shown only to an account OZZO granted that switch — this is how a screen
   * built for one client stays out of every other tenant's menu while living in
   * the same build. Fails closed: not granted, not listed.
   */
  customFeature?: string;
}

export type MenuNode =
  | ({
      type: "link";
    } & NavItem)
  | {
      type: "group";
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      items: NavItem[];
      configModule?: ModuleKey;
      line?: ProductLine;
      anyLine?: readonly ProductLine[];
      customFeature?: string;
    }
  | {
      type: "spacer";
    };

/**
 * The navigation tree, exported so the superadmin View-As screen can render
 * exactly what a given user would see rather than maintaining a second copy of
 * this structure that silently drifts out of sync.
 */
export function getMenuStructure(
  moduleSettings: ModuleSettings | undefined,
  assignmentMode: AssignmentMode,
  /** True when accounts.settings.geo_fencing has attendance fencing switched on.
   *  Optional so callers that don't know (and can't show the master anyway)
   *  compile unchanged; it only adds the Attendance Locations link. */
  attendanceFencing = false
): MenuNode[] {
  return [
    // ── My Activity, Dashboard, WhatsApp ──
    {
      type: "link",
      href: "/follow-ups",
      label: "My Activity",
      icon: FileText,
      module: "activities",
    },
    {
      type: "link",
      href: "/dashboard",
      label: "Dashboard",
      icon: LayoutDashboard,
      module: "dashboard",
    },
    {
      // Implementation Center — customer-facing "Getting Started". Line-composed:
      // every plan gets a journey (core steps + its lines), so no line gate here.
      // Gated to admins/owners (owner/admin bypass the permission; a restricted
      // role needs the right).
      type: "link",
      href: "/getting-started",
      label: "Getting Started",
      icon: Rocket,
      permission: "view_implementation",
    },
    {
      type: "link",
      href: "/announcements",
      label: "Announcement",
      icon: Megaphone,
      // No specific module needed or use "announcements" if defined in RBAC. For now, leave it without module to show for all members, or use a new key.
    },
    {
      type: "group",
      label: "WhatsApp",
      icon: WhatsAppIcon,
      configModule: "whatsapp" as const,
      line: "crm" as const,
      items: [
        { href: "/inbox", label: "Inbox", icon: MessageSquare, module: "whatsapp" },
        { href: "/whatsapp/dashboard", label: "Dashboard", icon: LayoutDashboard, module: "whatsapp" },
        { href: "/broadcasts", label: "Broadcasts", icon: Radio, module: "whatsapp_broadcasts" },
        { href: "/automations", label: "Automations", icon: Zap, module: "whatsapp_automations" },
        { href: "/flows", label: "Flows", icon: Workflow, beta: true, module: "whatsapp_flows" },
        { href: "/settings?tab=templates", label: "Templates", icon: FileText, module: "whatsapp_templates" },
        { href: "/settings?tab=ai", label: "Knowledge base", icon: Bot, module: "ai_assistant" },
      ],
    },

    { type: "spacer" },

    // ── CRM: Customer, Lead, Deal ──
    { type: "link", href: "/contacts", label: "Customer", icon: Users, module: "contacts" },
    { type: "link", href: "/leads", label: "Lead", icon: UserPlus, module: "leads", line: "crm" },
    { type: "link", href: "/pipelines", label: "Deal", icon: GitBranch, module: "deals", line: "crm" },

    { type: "spacer" },

    // ── Location Tracking (collapsed) — its own cluster between CRM and Sales ──
    // NOTE: Route Management deliberately has NO top-level sidebar entry (see commit 9e9e213
    // "remove routes from main menu"). Route creation/assignment/approval lives inside the
    // employee panel (Team → Employees → an employee → Routes tab). Execution monitoring
    // stays under Location Tracking → Route Monitor.
    {
      type: "group",
      label: "Location Tracking",
      icon: MapPin,
      items: [
        { href: "/location-tracking/overview", label: "Overview", icon: LayoutDashboard, module: "location_tracking" },
        { href: "/location-tracking/health", label: "Tracking Health", icon: HeartPulse, module: "location_tracking", permission: "view_tracking_health" },
        { href: "/location-tracking/dashboard", label: "Live Feed", icon: MapPin, module: "location_tracking", permission: "view_live_feed" },
        { href: "/location-tracking/all-locations", label: "All Locations", icon: Map, module: "location_tracking", permission: "view_live_feed" },
        { href: "/location-tracking/visits", label: "Visit Management", icon: Building2, module: "location_tracking" },
        { href: "/location-tracking/attendance", label: "User Attendance", icon: UsersRound, module: "location_tracking", permission: "view_attendance" },
        { href: "/location-tracking/leaves", label: "Leaves", icon: CalendarOff, module: "location_tracking" },
        // Route Monitor lists route executions, and Route Management is an SFA
        // module — it has no place on a WFA-only plan or when `route` is off.
        { href: "/location-tracking/executions", label: "Route Monitor", icon: Activity, module: "location_tracking", configModule: "route" as const, line: "sfa" as const },
      ],
    },

    { type: "spacer" },

    // ── Catalog (collapsed) — the single home for products and everything that
    // prices/organises them: categories, units, price lists, schemes, and the
    // catalogue settings (tax slabs, discounts, price floor, tax mode). ──
    {
      type: "group",
      label: "Catalog",
      icon: LayoutGrid,
      // The catalogue is sold in the CRM column ("Unlimited Products", which
      // Quotations need) and the SFA column, but NOT in WFA: a WFA-only tenant
      // has neither quotations nor orders to spend a product catalogue on.
      // Founder's Pricing, Packages & Plans sheet, 2026-09-26.
      anyLine: CATALOG_LINES,
      items: [
        { href: "/products", label: "Product", icon: Package, module: "products", anyLine: CATALOG_LINES },
        { href: "/catalog/categories", label: "Category", icon: Layers, module: "products", anyLine: CATALOG_LINES },
        { href: "/catalog/units", label: "Unit", icon: Ruler, module: "products", anyLine: CATALOG_LINES },
        { href: "/price-lists", label: "Price List", icon: ListChecks, module: "products", line: "sfa" },
        // Scheme is an opt-in module (Catalogue Settings toggle).
        { href: "/schemes", label: "Scheme", icon: Percent, module: "orders", configModule: "scheme" as const, line: "sfa" },
        { href: "/settings?tab=pricing", label: "Catalogue Settings", icon: SlidersHorizontal, permission: "edit_tax_slabs", anyLine: CATALOG_LINES },
      ],
    },

    // ── Sales: Quotation, Stock, Order, Dispatch, Pending Dispatch, Payment ──
    { type: "link", href: "/quotations", label: "Quotation", icon: FileText, module: "orders", configModule: "quotation" as const, line: "crm" as const },
    // Opt-in module (Stock): hidden until enabled in Catalogue Settings.
    { type: "link", href: "/stock", label: "Stock", icon: Boxes, module: "products", configModule: "stock" as const, line: "sfa" },
    { type: "link", href: "/orders", label: "Order", icon: ShoppingCart, module: "orders", line: "sfa" },
    { type: "link", href: "/dispatches", label: "Dispatch", icon: Truck, module: "orders", configModule: "dispatch" as const, line: "sfa" as const },
    { type: "link", href: "/pending-dispatch", label: "Pending Dispatch", icon: PackageCheck, module: "orders", configModule: "pending_dispatch" as const, line: "sfa" as const },
    { type: "link", href: "/payments", label: "Payment", icon: Banknote, module: "payments", configModule: "payment" as const, line: "sfa" as const },

    // ── Service (FSM line): customer assets today, jobs later ──
    // Gated by `line` + `permission` only. NOT `module` (it would check a `view_service` right
    // that does not exist, so the entry would never render) and NOT `configModule` (ModuleSettings
    // has no `service` key until the settings task adds one, so it would not type-check).
    {
      type: "group",
      label: "Service",
      icon: Wrench,
      line: "fsm" as const,
      items: [
        {
          href: "/service/assets",
          label: "Assets",
          icon: Package,
          permission: PERMISSIONS.SERVICE_ASSETS.VIEW,
          line: "fsm" as const,
        },
      ],
    },

    { type: "spacer" },

    // ── Field cluster: Expense, Report, Import, Employees (one tight group of rows) ──
    { type: "link", href: "/expenses", label: "Expense", icon: Coins, module: "expenses", configModule: "expense" as const, line: "wfa" as const },

    // ── Report (collapsed) ──
    {
      type: "group",
      label: "Report",
      icon: LineChart,
      items: [
        { href: "/reports/orders", label: "Order Reports", icon: ShoppingCart, module: "orders", line: "sfa" },
        // Sales = the same report over fully-dispatched (Closed) orders only.
        { href: "/reports/sales", label: "Sales Reports", icon: TrendingUp, module: "orders", line: "sfa" },
        // Gated like the Quotation module itself (see the Quotation nav entry above).
        { href: "/reports/quotations", label: "Quotation Reports", icon: FileText, module: "orders", configModule: "quotation" as const, line: "crm" },
        { href: "/reports/payments", label: "Payment Reports", icon: Banknote, module: "payment_reports", configModule: "payment" as const, line: "sfa" },
        { href: "/reports/leads", label: "Lead Reports", icon: UserPlus, module: "leads", line: "crm" },
        { href: "/reports/deals", label: "Deal Reports", icon: GitBranch, module: "deals", line: "crm" },
        { href: "/reports/visits", label: "Visit Reports", icon: MapPin, module: "location_tracking", line: "wfa" },
        // Dormancy: customers/products with NO orders in the chosen window.
        { href: "/reports/ageing", label: "Ageing Reports", icon: Clock, module: "orders", line: "sfa" },
        // configModule, not module: `module` resolves as the permission
        // view_<module> and there is no view_target right.
        { href: "/reports/targets", label: "Target Reports", icon: Target, module: "orders", configModule: "target" as const, line: "sfa" },
        // Claims by approval status. Distinct from the "/expenses" entry below,
        // which is the expense LIST, not a report.
        { href: "/reports/expenses", label: "Expense Reports", icon: Coins, module: "expenses", configModule: "expense" as const, line: "wfa" },
        { href: "/reports/tasks", label: "Task Reports", icon: CheckSquare, module: "activities" },
        // One line per rep across every module. Opens on Today, not This Month.
        { href: "/reports/dsr", label: "DSR", icon: ClipboardList, module: "location_tracking", line: "wfa" },
        // Stock is the one PURPOSE-BUILT report here (closing = a live ledger SUM,
        // which the generic document-pivot engine can't express). Opt-in module.
        { href: "/reports/stock", label: "Stock Reports", icon: Boxes, module: "products", configModule: "stock" as const, line: "sfa" },
        // This group (aside from Stock, noted above) holds ONLY reports built on the generic report engine.
        //
        // Four entries were removed on 2026-08-18: "Activity Report"
        // (/follow-ups), "Sales & Deals" (/pipelines), "Expenses Report"
        // (/expenses) and "Location Reports" (/location-tracking/health). None
        // was a report — each was a second link to a module's own list page, and
        // "Expenses Report" sat next to the real "Expense Reports", which is the
        // kind of pairing nobody can tell apart.
        //
        // Every one of those pages is still reachable from its own section:
        // /follow-ups and /pipelines have top-level entries, /expenses is
        // "Expense", and /location-tracking/health is "Tracking Health" under
        // Location Tracking. Nothing was orphaned and no page was deleted.
      ],
    },

    // ── Summary Report (collapsed) ──
    // Flat, operational lists rather than the pivot-style reports above: one row
    // per real-world thing, columns a person reads straight off the screen. Kept
    // as its own group because the "Report" group is already 12 rows, and the
    // founder asked for a home this kind of report can keep growing in.
    {
      type: "group",
      label: "Summary Report",
      icon: ListChecks,
      items: [
        // Customer + product in one row, which no pivot tab above can produce.
        { href: "/reports/summary/products", label: "Product Summary", icon: Package, module: "orders", line: "sfa" },
        // Per-order balance, allocated oldest-first. Phone number included so
        // the list is directly callable.
        { href: "/reports/summary/outstanding", label: "Customer Outstanding", icon: Banknote, module: "orders", line: "sfa" },
      ],
    },

    // ── Import (collapsed) — Universal Import Framework hub ──
    // One central place for admins to bulk-import any master data. Each item
    // opens that module's import wizard via /import/<key>. Only `product_units`
    // is live in Wave 0; the rest carry a "Soon" chip and their page shows a
    // coming-soon state until their descriptor + commit branch ship. Gated by
    // the `import_data` permission (owner/admin always pass).
    {
      type: "group",
      label: "Import",
      icon: Upload,
      items: [
        // Each wizard carries the line that owns the data it writes, so a
        // CRM-only plan is no longer offered Opening Stock or Outstanding.
        // Mirrors IMPORT_GATES in @/lib/plans/surface-gates, which also guards
        // the wizard pages themselves.
        { href: "/import", label: "All imports", icon: Upload, permission: "import_data" },
        { href: "/import/contacts", label: "Customers", icon: Users, permission: "import_data" },
        { href: "/import/products", label: "Products", icon: Package, permission: "import_data", anyLine: CATALOG_LINES },
        { href: "/import/product_categories", label: "Product Categories", icon: Boxes, permission: "import_data", anyLine: CATALOG_LINES },
        { href: "/import/product_units", label: "Product Units", icon: Boxes, permission: "import_data", anyLine: CATALOG_LINES },
        { href: "/import/leads", label: "Leads", icon: UserPlus, permission: "import_data", line: "crm" as const },
        { href: "/import/territories", label: "Territories", icon: MapPin, permission: "import_data", line: "wfa" as const, configModule: "territory" as const },
        { href: "/import/tasks", label: "Tasks", icon: CheckSquare, permission: "import_data" },
        { href: "/import/outstanding", label: "Outstanding", icon: Banknote, permission: "import_data", line: "sfa" as const },
        { href: "/import/stock", label: "Opening Stock", icon: Boxes, permission: "import_data", line: "sfa" as const, configModule: "stock" as const },
        { href: "/import/price_lists", label: "Price Lists", icon: ListChecks, permission: "import_data", line: "sfa" as const },
        { href: "/import/orders", label: "Orders", icon: ShoppingCart, permission: "import_data", soon: true, line: "sfa" as const },
      ],
    },

    // ── Employees (collapsed) ──
    {
      type: "group",
      label: "Employees",
      icon: User,
      items: [
        { href: "/team/employees", label: "Employees", icon: User, module: "team_management" },
        { href: "/team/roles", label: "Employee Roles", icon: Shield, module: "team_management" },
      ],
    },

    { type: "spacer" },

    // ── Custom Fields (collapsed) ──
    {
      type: "group",
      label: "Custom Fields",
      icon: SlidersHorizontal,
      items: [
        // A field builder for a module the plan does not include is dead
        // configuration, so each entry carries its module's line. Mirrors
        // CUSTOM_FIELD_GATES in @/lib/plans/surface-gates, which guards
        // /custom-fields/<module> itself. User, Customer and Task are base.
        { href: "/custom-fields/user", label: "User", icon: User, permission: "edit_custom_fields" },
        { href: "/custom-fields/contact", label: "Customer", icon: Users, permission: "edit_custom_fields" },
        { href: "/custom-fields/product", label: "Product", icon: Package, permission: "edit_custom_fields", anyLine: CATALOG_LINES },
        { href: "/custom-fields/quotation", label: "Sale Quotation", icon: FileText, permission: "edit_custom_fields", line: "crm" as const, configModule: "quotation" as const },
        { href: "/custom-fields/lead", label: "Lead", icon: UserPlus, permission: "edit_custom_fields", line: "crm" as const },
        { href: "/custom-fields/deal", label: "Deal", icon: GitBranch, permission: "edit_custom_fields", line: "crm" as const },
        { href: "/custom-fields/task", label: "Task", icon: CheckSquare, permission: "edit_custom_fields" },
        { href: "/custom-fields/customer_visit", label: "Customer Visit", icon: Building2, permission: "edit_custom_fields", line: "wfa" as const },
        // A lead visit needs leads (CRM) and visits (WFA) - neither line alone can produce one.
        { href: "/custom-fields/lead_visit", label: "Lead Visit", icon: MapPin, permission: "edit_custom_fields", allLines: ["crm", "wfa"] as const },
        { href: "/custom-fields/order", label: "Order", icon: ShoppingCart, permission: "edit_custom_fields", line: "sfa" as const },
        { href: "/custom-fields/dispatch", label: "Dispatch", icon: Truck, permission: "edit_custom_fields", line: "sfa" as const, configModule: "dispatch" as const },
        { href: "/custom-fields/expense", label: "Expense", icon: Coins, permission: "edit_custom_fields", line: "wfa" as const, configModule: "expense" as const },
      ],
    },

    // ── Company Profile ──
    {
      type: "link",
      href: "/company-profile",
      label: "Company Profile",
      icon: Building2,
      permission: "manage_company_profile",
    },

    // ── Subscription ──
    {
      type: "link",
      href: "/subscription",
      label: "Subscription",
      icon: Shield,
      permission: "billing",
    },

    { type: "spacer" },

    // ── Settings (collapsed) ──
    {
      type: "group",
      label: "Settings",
      icon: Settings,
      items: [
        { href: "/settings?tab=module_settings", label: "Organization Settings", icon: Settings, permission: "manage_org_settings" },
        // Appearance is a personal theme preference — available to everyone.
        { href: "/settings?tab=appearance", label: "Appearance", icon: Palette },
        // Notifications: personal mute preferences — available to everyone.
        { href: "/settings?tab=notifications", label: "Notifications", icon: Bell },
        ...(!moduleSettings || moduleSettings.whatsapp !== false
          ? [{ href: "/settings?tab=whatsapp", label: "Whatsapp", icon: MessageSquare, permission: "manage_whatsapp_settings" }]
          : []),
        { href: "/settings?tab=fields", label: "Tags", icon: Tags, permission: "manage_tags" },
        { href: "/settings?tab=document_templates", label: "Template", icon: FileText, permission: "edit_document_templates" },
        // Deals & Leads settings belong to the CRM line — hidden on SFA/WFA-only plans.
        { href: "/settings?tab=deal_pipelines", label: "Deals", icon: Briefcase, permission: "edit_pipelines", line: "crm" },
        { href: "/settings?tab=leads", label: "Leads Settings", icon: Filter, permission: "edit_lead_sources", line: "crm" },
        { href: "/settings?tab=tasks", label: "Task Settings", icon: CheckSquare, permission: "edit_task_types" },
        // Catalogue Settings now lives under the Catalog group (see above).
        ...(!moduleSettings || moduleSettings.expense === true
          ? [{ href: "/settings?tab=expense_types", label: "Expense Settings", icon: Wallet, permission: "edit_expense_types" }]
          : []),
        { href: "/settings?tab=leave_types", label: "Leave Settings", icon: CalendarOff, permission: "edit_leave_types" },
        // configModule, NOT module: `module` is resolved as the PERMISSION
        // `view_<module>` (line 632), so module: "multi_shift" would look for a
        // view_multi_shift right that does not exist and hide this from
        // everyone but owner/admin. configModule is the module_settings gate.
        // Hidden until Multiple Shifts is on, since otherwise the one company
        // shift is set from Location & Tracking and there is nothing to manage.
        { href: "/settings?tab=shifts", label: "Shift Management", icon: Clock, permission: "manage_shifts", line: "wfa", configModule: "multi_shift" },
        // configModule for the same reason as Shift Management above: `module`
        // resolves as the PERMISSION view_<module>, and there is no
        // view_target right. Without this entry the only way to reach Targets
        // was to already know the ?tab=targets URL -- the screen shipped and
        // was invisible, which is exactly what the founder hit on 2026-12-22.
        { href: "/settings?tab=targets", label: "Target Management", icon: Target, permission: "manage_targets", line: "sfa", configModule: "target" },
        ...(!moduleSettings || moduleSettings.payment === true
          ? [{ href: "/settings?tab=payments", label: "Payment Settings", icon: Banknote, permission: "edit_payment_types" }]
          : []),
        ...(assignmentMode === 'area' && (!moduleSettings || moduleSettings.territory !== false)
          ? [{ href: "/settings?tab=territories", label: "Territory Master", icon: Map, permission: "edit_territories" }]
          : []),
        // Attendance Locations only makes sense once attendance geo-fencing is on —
        // otherwise the master fences nobody and the link is noise.
        ...(attendanceFencing
          ? [{ href: "/settings?tab=attendance_locations", label: "Attendance Locations", icon: MapPin, permission: "edit_attendance_locations", line: "wfa" as const }]
          : []),
        { href: "/settings?tab=api", label: "API Keys & Webhooks", icon: KeyRound, permission: "manage_api_keys" },
      ],
    },
  ];
}

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
  /** Desktop only: put the whole menu away so the workspace is the screen. */
  onCollapse?: () => void;
}

function SidebarInner({ open = false, onClose, onCollapse }: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const {
    profile,
    account,
    isSuperadmin,
    signOut,
    hasAutomations,
    hasBroadcasts,
    hasLocationTracking,
    hasCRM,
    hasWFA,
    hasSFA,
    hasFSM,
    hasDMS,
    hasPermission,
    isModuleEnabled,
    hasCustomFeature,
    moduleSettings,
  } = useAuth();
  const { assignmentMode } = useExtraSettings();
  // Whether the Attendance Locations master is worth offering at all.
  const attendanceFencing = attendanceFencingOn(readGeoFencing(account?.settings));
  const totalUnread = useTotalUnread();
  // Once the account finishes onboarding, the "Getting Started" link leaves the
  // main menu entirely (founder decision).
  const implementationComplete = useImplementationComplete();

  const menuStructure = useMemo(
    () => getMenuStructure(moduleSettings, assignmentMode, attendanceFencing),
    [moduleSettings, assignmentMode, attendanceFencing]
  );

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    WhatsApp: false,
    Catalog: false,
    "Location Tracking": false,
    Report: false,
    User: false,
    "Custom Fields": false,
    Settings: false,
  });

  useEffect(() => {
    menuStructure.forEach((node) => {
      if (node.type === "group") {
        const hasActive = node.items.some((item) =>
          isNavItemActive(item.href, pathname, searchParams)
        );
        if (hasActive) {
          setOpenGroups((prev) => (prev[node.label] ? prev : { ...prev, [node.label]: true }));
        }
      }
    });
  }, [pathname, searchParams, menuStructure]);

  const toggleGroup = (label: string) => {
    setOpenGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  };

  // Keyed by ProductLine: a new line is a compile error here until it is given
  // an entitlement, so an unrecognised line can never fall through to another.
  const owns: Record<ProductLine, boolean> = {
    crm: hasCRM,
    wfa: hasWFA,
    sfa: hasSFA,
    fsm: hasFSM,
    dms: hasDMS, // granted per account via accounts.addon_lines, never by a plan code
  };
  const lineEnabled = (line: ProductLine) => owns[line];

  const canViewItem = (item: NavItem): boolean => {
    // Getting Started disappears from the menu once implementation is complete.
    if (item.href === "/getting-started" && implementationComplete) return false;
    if (item.permission && !hasPermission(item.permission)) return false;
    if (item.module && !hasPermission(`view_${item.module}`)) return false;
    if (item.href === "/broadcasts" && !hasBroadcasts) return false;
    if (item.href === "/automations" && !hasAutomations) return false;
    if (item.href === "/flows" && !hasAutomations) return false;
    // Location Tracking rides the WFA line — EXCEPT User Attendance and Leaves,
    // which are base features on every plan (they just live under this menu
    // group). Keep those two visible even when WFA is off.
    if (item.href.startsWith("/location-tracking") && !hasLocationTracking) {
      const alwaysOn =
        item.href === "/location-tracking/attendance" ||
        item.href === "/location-tracking/leaves";
      if (!alwaysOn) return false;
    }
    // Product-line entitlement (Leads/Deals → CRM, Orders → SFA, per-line reports).
    if (item.line && !lineEnabled(item.line)) return false;
    if (item.anyLine && !item.anyLine.some(lineEnabled)) return false;
    if (item.allLines && !item.allLines.every(lineEnabled)) return false;
    // Admin-configurable module toggle check
    if (item.configModule && !isModuleEnabled(item.configModule)) return false;
    // Per-client switch, granted only by OZZO from the superadmin screen.
    if (item.customFeature && !hasCustomFeature(item.customFeature)) return false;
    return true;
  };

  const filteredMenu: MenuNode[] = menuStructure
    .map((node) => {
      if (node.type === "spacer") return node;
      if (node.type === "link") {
        return canViewItem(node) ? node : null;
      }
      // For group nodes, check the group-level line + configModule first
      if (node.line && !lineEnabled(node.line)) return null;
      if (node.anyLine && !node.anyLine.some(lineEnabled)) return null;
      if (node.configModule && !isModuleEnabled(node.configModule)) return null;
      if (node.customFeature && !hasCustomFeature(node.customFeature)) return null;
      const items = node.items.filter(canViewItem);
      return items.length > 0 ? { ...node, items } : null;
    })
    .filter((node): node is MenuNode => node !== null);

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  /**
   * A spinner on the nav item itself, for the window between the click and the
   * destination's loading boundary taking over.
   *
   * The route-level `loading.tsx` is the main fix for the dead-feeling sidebar,
   * but it can only paint once the router has started rendering the new segment.
   * Until then — while a cold route chunk is still downloading — the only thing
   * on screen is the page being left behind, which is what had people clicking
   * Customers or Orders four times and then opening it in a new tab instead.
   * `useLinkStatus` is Next's own hook for exactly this gap and must be called
   * from inside the <Link>, hence a child component rather than a flag here.
   */
  const NavPending = () => {
    const { pending } = useLinkStatus();
    // The top-of-app progress bar is fed by `@/components/ui/link`, which every Link in
    // this app now goes through, so nothing to report here — this is only the spinner on
    // the nav item itself, which says WHICH item you opened, not merely that something
    // is opening.
    if (!pending) return null;
    return <InlineLoader className="shrink-0 text-current" aria-label="Opening…" />;
  };

  const renderNavLink = (item: NavItem, isTopLevel: boolean) => {
    const isActive = isNavItemActive(item.href, pathname, searchParams);
    const showUnreadDot =
      item.href === "/inbox" && totalUnread > 0 && !isActive;

    return (
      <Link
        key={`${item.href}-${item.label}`}
        href={item.href}
        onClick={onClose}
        className={cn(
          "flex items-center rounded-lg transition-all duration-150 group relative",
          isTopLevel
            ? "gap-2.5 px-2.5 py-1.5 min-h-11 md:min-h-0 md:py-1 text-sm font-medium"
            : "gap-2 px-2 py-1.5 min-h-11 md:min-h-0 md:py-1 text-[13px] font-medium",
          isActive
            ? isTopLevel
              ? "bg-primary text-primary-foreground font-semibold shadow-sm"
              : "bg-primary/15 text-primary font-semibold"
            : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        )}
      >
        <item.icon
          className={cn(
            "h-4 w-4 shrink-0 transition-colors",
            isActive
              ? isTopLevel
                ? "text-primary-foreground"
                : "text-primary"
              : "text-muted-foreground group-hover:text-foreground"
          )}
        />
        <span className="flex-1 truncate">{item.label}</span>
        <NavPending />
        {item.beta && (
          <span
            aria-label="Beta feature"
            className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-300"
          >
            Beta
          </span>
        )}
        {item.soon && (
          <span
            aria-label="Coming soon"
            className="rounded-full border border-border bg-muted px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground"
          >
            Soon
          </span>
        )}
        {showUnreadDot && (
          <span
            aria-label={`${totalUnread} unread conversation${totalUnread === 1 ? "" : "s"}`}
            className="relative flex h-2 w-2"
          >
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
          </span>
        )}
        {[
          "/leads",
          "/contacts",
          "/pipelines",
          "/products",
          "/quotations",
          "/orders",
          "/tasks",
          "/expenses",
          "/payments",
          "/dispatches",
          "/catalog/categories",
          "/catalog/units",
          "/price-lists",
          "/schemes",
        ].includes(item.href.split("?")[0]) && (
          <button
            type="button"
            onMouseEnter={() => {
              const basePath = item.href.split("?")[0];
              // Categories/Units/Price Lists create via an in-page dialog (no /new route);
              // open the page with ?new=1 to trigger it.
              const dialogNew = ["/catalog/categories", "/catalog/units", "/price-lists"].includes(basePath);
              const targetPath = basePath === "/pipelines" ? "/deals/new" : dialogNew ? `${basePath}?new=1` : `${basePath}/new`;
              router.prefetch(targetPath);
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const basePath = item.href.split("?")[0];
              const dialogNew = ["/catalog/categories", "/catalog/units", "/price-lists"].includes(basePath);
              const targetPath = basePath === "/pipelines" ? "/deals/new" : dialogNew ? `${basePath}?new=1` : `${basePath}/new`;
              router.push(targetPath);
              if (onClose) onClose();
            }}
            className={cn(
              "ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors",
              isActive && isTopLevel
                ? "text-primary-foreground/80 hover:bg-primary-foreground/20 hover:text-primary-foreground"
                : "text-muted-foreground/70 hover:bg-background hover:text-foreground"
            )}
            title={`New ${item.label}`}
          >
            <Plus className="h-4 w-4" />
          </button>
        )}
      </Link>
    );
  };

  return (
    <>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label="Close menu"
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          "app-sidebar fixed inset-y-0 left-0 z-40 flex h-full w-60 flex-col border-r border-border bg-card",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          // Desktop: static, always visible — reset all the mobile framing.
          "lg:static lg:z-0 lg:w-52 lg:translate-x-0 lg:transition-none",
        )}
        aria-label="Primary"
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        <div className="flex h-14 shrink-0 items-center px-4 lg:h-11 lg:px-3">
          <Link href="/follow-ups" className="flex min-h-11 md:min-h-0 items-center" aria-label="OZZO home">
            <BrandWordmark />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="flex h-11 w-11 md:h-9 md:w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
          {/* Desktop: put the menu away. The header grows a button to bring it
              back, so this is never a one-way door. */}
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Hide menu"
            title="Hide menu"
            className="ml-auto hidden h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:flex"
          >
            <PanelLeftClose className="size-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-1.5 lg:px-1.5">
          <div className="flex flex-col gap-0.5">
            {filteredMenu.map((node, idx) => {
              if (node.type === "spacer") {
                // One line of space between clusters — a light "grouping" cue
                // without any dropdown/collapsible wrapper.
                return <div key={`spacer-${idx}`} className="h-2" />;
              }

              if (node.type === "link") {
                return (
                  <div key={`${node.href}-${node.label}`}>
                    {renderNavLink(node, true)}
                  </div>
                );
              }

              const isOpen = openGroups[node.label];
              const isGroupActive = node.items.some((item) =>
                isNavItemActive(item.href, pathname, searchParams)
              );

              return (
                <div key={node.label} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => toggleGroup(node.label)}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 min-h-11 md:min-h-0 md:py-1 text-sm font-medium transition-colors group",
                      isGroupActive
                        ? "text-foreground font-semibold bg-muted/50"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <node.icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition-colors",
                          isGroupActive
                            ? "text-primary"
                            : "text-muted-foreground group-hover:text-foreground"
                        )}
                      />
                      <span className="truncate">{node.label}</span>
                    </div>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                        isOpen && "rotate-180 text-foreground"
                      )}
                    />
                  </button>

                  {isOpen && (
                    <ul className="flex flex-col gap-0.5 ml-1.5 my-0.5 max-h-[340px] overflow-y-auto border-l border-border/60 pl-1.5 scrollbar-thin">
                      {node.items.map((item) => (
                        <li key={`${item.href}-${item.label}`}>
                          {renderNavLink(item, false)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </nav>

        {/* User section. The footer identity shows the COMPANY name (the user's
            own name already lives in the top-right bar). Role chips
            (Owner/Admin/…) were removed here per founder request. */}
        <div className="shrink-0 border-t border-border p-2">
          <DropdownMenu>
            <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/60 focus:bg-muted/60 focus:outline-none data-popup-open:bg-muted/60">
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? "Avatar"}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                  {account?.name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "C"}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                {/* Company name, not the user's — the user's name is in the
                    top-right bar, so repeating it here was redundant. */}
                <p className="truncate text-sm font-medium text-foreground">
                  {account?.name ?? "Company"}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <User className="size-4" />
                Profile
              </DropdownMenuItem>
              {isSuperadmin && (
                <>
                  <DropdownMenuItem
                    render={
                      <Link
                        href="/admin"
                        onClick={onClose}
                        className="text-primary font-semibold focus:bg-primary/10 focus:text-primary"
                      />
                    }
                  >
                    <Shield className="size-4 text-primary" />
                    Super Admin Portal
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-border" />
                </>
              )}
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem
                onClick={signOut}
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              >
                <LogOut className="size-4" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}

export function Sidebar(props: SidebarProps) {
  return (
    <Suspense fallback={null}>
      <SidebarInner {...props} />
    </Suspense>
  );
}
