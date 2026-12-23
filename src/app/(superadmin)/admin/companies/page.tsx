"use client";

// ============================================================
// Registered Companies.
//
// Rebuilt on the shared DataTable (2026-12-23) at the founder's request: he
// wanted the subscription period on this screen, and searchable filters for
// company name, period, admin name, contact number and plan.
//
// It was a hand-written <table> with no filters at all, so every lookup was a
// Ctrl-F on a page that grows by one row per customer. Moving it onto
// DataTable brings the filter row, Manage Columns, saved views, page size and
// export that every other table in the app already has — and, because
// `matchesColumnFilters` is driven by the column definitions, a filter here
// cannot be offered without working. See lib/table/match-filters.ts.
//
// The rows still come from /api/admin/companies, unchanged: it was already
// returning created_at and subscription_expires_at, and this screen simply
// never showed them.
// ============================================================

import { useEffect, useMemo, useState } from "react";
import { Link } from "@/components/ui/link";
import { Users } from "lucide-react";

import { DataTable } from "@/components/ui/data-table/data-table";
import { useTableView } from "@/hooks/use-table-view";
import type { ColumnDef } from "@/components/ui/data-table/data-table-types";
import { matchesColumnFilters } from "@/lib/table/match-filters";
import { PLAN_IDS, PLAN_LABEL } from "@/lib/plans/catalog";
import { SUBSCRIPTION_STATUSES, SUBSCRIPTION_STATUS_LABEL } from "@/lib/admin/billing";
import { describePeriod, formatDay } from "@/lib/admin/subscription-period";
import { extensionState } from "@/lib/billing/access";

interface CompanyRow {
  id: string;
  customer_id: string | null;
  name: string;
  industry: string | null;
  subscription_status: string | null;
  subscription_plan: string | null;
  /** When they signed up. The start of the relationship. */
  created_at: string | null;
  /** When the current period ends. What the lockout and the job both read. */
  subscription_expires_at: string | null;
  /** Temporary extension past the expiry, if one is running. */
  extended_until: string | null;
  owner_name: string | null;
  owner_email: string | null;
  /** Sign-up phone of the main admin. Was in the database but on no screen. */
  owner_phone: string | null;
  user_count: number;
  /** Users holding a paid seat; deactivated people are not counted. */
  billable_user_count: number;
  /** Seats the company is billed for (accounts.user_count). */
  seat_count: number;
}

const TONE_CLASS: Record<string, string> = {
  ok: "text-muted-foreground",
  soon: "text-amber-600 dark:text-amber-400",
  over: "text-red-600 dark:text-red-400",
  none: "text-muted-foreground",
};

export default function CompaniesListPage() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [loading, setLoading] = useState(true);
  /**
   * The instant every row's "days left" is measured from, stamped when the
   * rows arrive.
   *
   * Held in state rather than read during render so that one table is never
   * judged against two different clocks: a `new Date()` inside the cell would
   * be re-read on every re-render, and two rows with the same expiry could
   * then straddle midnight and disagree.
   */
  const [now, setNow] = useState<Date>(() => new Date());

  const tableView = useTableView("wacrm_admin_companies_table_columns");
  const { filterState } = tableView;

  useEffect(() => {
    async function loadCompanies() {
      // Goes through the service-role superadmin route so counts and owner are
      // correct across every tenant, and soft-deleted accounts are excluded.
      // One account == one Customer ID; team members show as the user count,
      // not as their own rows.
      const res = await fetch("/api/admin/companies");
      const payload = await res.json().catch(() => ({}));
      if (res.ok) {
        setCompanies(payload.companies || []);
        setNow(new Date());
      }
      setLoading(false);
    }
    loadCompanies();
  }, []);

  /**
   * Plans the filter offers: the sellable catalogue, plus any legacy value a
   * real account still carries ("Free", "Enterprise"). Without the second part
   * the dropdown could not find the accounts that most need looking at.
   */
  const planOptions = useMemo(() => {
    const known = new Set<string>(PLAN_IDS as readonly string[]);
    const legacy = [...new Set(companies.map((c) => c.subscription_plan).filter(Boolean))]
      .filter((p) => !known.has(p as string))
      .sort() as string[];

    return [
      ...PLAN_IDS.map((p) => ({ value: p, label: PLAN_LABEL[p] })),
      ...legacy.map((p) => ({ value: p, label: `${p} (legacy)` })),
    ];
  }, [companies]);

  const industryOptions = useMemo(
    () =>
      [...new Set(companies.map((c) => c.industry).filter(Boolean) as string[])]
        .sort()
        .map((i) => ({ value: i, label: i })),
    [companies],
  );

  const columns: ColumnDef<CompanyRow>[] = useMemo(
    () => [
      {
        id: "customer_id",
        label: "Customer ID",
        type: "text",
        render: (c) => (
          <span className="font-mono text-xs font-semibold text-primary">
            {c.customer_id || "-"}
          </span>
        ),
      },
      {
        id: "name",
        label: "Company Name",
        type: "text",
        render: (c) => (
          <Link
            href={`/admin/companies/${c.id}`}
            className="font-medium text-foreground hover:text-primary hover:underline"
            title="Open company details"
          >
            {c.name}
          </Link>
        ),
      },
      {
        // The person who signed the company up. They are an Admin like any
        // other — "Owner" is not a role in this product.
        id: "owner_name",
        label: "Main Admin",
        type: "text",
        render: (c) => (
          <div className="leading-tight">
            <span className="text-foreground">{c.owner_name || "Unknown"}</span>
            <br />
            {c.owner_email ? (
              <a
                href={`mailto:${c.owner_email}`}
                className="text-xs text-muted-foreground hover:text-primary hover:underline"
              >
                {c.owner_email}
              </a>
            ) : (
              <span className="text-xs text-muted-foreground">No email</span>
            )}
          </div>
        ),
      },
      {
        // Its own column, not part of Main Admin, because the founder asked to
        // filter on the number itself — he looks a caller up by the number
        // showing on his phone.
        id: "owner_phone",
        label: "Contact Number",
        type: "text",
        render: (c) =>
          c.owner_phone ? (
            <a
              href={`tel:${c.owner_phone}`}
              className="text-xs font-medium text-foreground hover:text-primary hover:underline"
            >
              {c.owner_phone}
            </a>
          ) : (
            <span className="text-xs italic text-muted-foreground">No phone</span>
          ),
      },
      {
        id: "subscription_plan",
        label: "Plan",
        type: "select",
        options: planOptions,
        render: (c) => <span className="text-foreground">{c.subscription_plan || "-"}</span>,
      },
      {
        id: "subscription_status",
        label: "Status",
        type: "select",
        options: SUBSCRIPTION_STATUSES.map((s) => ({
          value: s,
          label: SUBSCRIPTION_STATUS_LABEL[s],
        })),
        render: (c) => (
          <span
            className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-semibold text-white shadow-sm ${
              c.subscription_status === "active"
                ? "bg-emerald-600"
                : c.subscription_status === "trialing"
                  ? "bg-cyan-600"
                  : c.subscription_status === "expired"
                    ? "bg-amber-600"
                    : "bg-red-600"
            }`}
          >
            {c.subscription_status || "unknown"}
          </span>
        ),
      },
      {
        // The founder's "subscription period". Filtered on the EXPIRY, which
        // is the end of the period and the only date that decides anything —
        // the signup date is shown beside it for context, not filtered on
        // here (it has its own column below).
        id: "subscription_expires_at",
        label: "Subscription Period",
        type: "date",
        filterValue: (c) => c.subscription_expires_at,
        render: (c) => {
          const period = describePeriod(c.subscription_expires_at, now);
          // Past the date but still working, on a temporary extension. Shown
          // explicitly: without it the row would read "Ended 3 days ago" beside
          // an account that can plainly still sign in, and look like a bug.
          const extension = extensionState(c, now);
          return (
            <div className="leading-tight">
              <span className="text-foreground">
                {formatDay(c.created_at)} → {period.endLabel ?? "no end"}
              </span>
              <br />
              {extension.active ? (
                <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                  Extended · {extension.daysLeft} {extension.daysLeft === 1 ? "day" : "days"} left
                </span>
              ) : (
                <span className={`text-xs ${TONE_CLASS[period.tone]}`}>{period.note}</span>
              )}
            </div>
          );
        },
      },
      {
        id: "created_at",
        label: "Signed Up",
        type: "date",
        visibleByDefault: false,
        render: (c) => <span className="text-muted-foreground">{formatDay(c.created_at)}</span>,
      },
      {
        id: "industry",
        label: "Industry",
        type: "select",
        options: industryOptions,
        visibleByDefault: false,
        render: (c) => <span className="text-muted-foreground">{c.industry || "-"}</span>,
      },
      {
        // A range, not a contains: searching "10" against a seat count would
        // otherwise match 100 and 110 as well.
        id: "billable_user_count",
        label: "Users / Seats",
        type: "range",
        filterValue: (c) => c.billable_user_count ?? c.user_count,
        render: (c) => (
          <>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Users className="h-3.5 w-3.5" />
              {c.billable_user_count ?? c.user_count} / {c.seat_count}
            </span>
            {c.user_count > (c.billable_user_count ?? c.user_count) && (
              <span className="block text-xs text-muted-foreground">
                +{c.user_count - c.billable_user_count} inactive
              </span>
            )}
          </>
        ),
      },
    ],
    [planOptions, industryOptions, now],
  );

  const filtered = useMemo(
    () => companies.filter((c) => matchesColumnFilters(c, filterState, columns)),
    [companies, filterState, columns],
  );

  // The superadmin area has its own shell (admin-shell.tsx) rather than the
  // dashboard's PageLayout and topbar, so the heading stays on the page and
  // the table is not in `fill` mode — there is no flex parent to fill.
  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Registered Companies</h1>
        <span className="text-sm text-muted-foreground">
          {filtered.length === companies.length
            ? `${companies.length} accounts`
            : `${filtered.length} of ${companies.length} accounts`}
        </span>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        tableView={tableView}
        isLoading={loading}
        rowKey={(c) => c.id}
        rowHref={(c) => `/admin/companies/${c.id}`}
        emptyMessage="No companies found."
      />
    </div>
  );
}
