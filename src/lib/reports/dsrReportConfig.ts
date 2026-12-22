import type { ReportDefinition } from './types';

/**
 * DSR — Daily Sales Report.
 *
 * The only CROSS-MODULE report in the suite. Every other report has one base
 * table; the DSR has one row per EMPLOYEE and pulls each column from a different
 * module — visits, attendance, leave, orders, payments, expenses, leads,
 * quotations, deals — so a manager can read one line and know what a rep did
 * that day.
 *
 * How it avoids the obvious disaster: joining nine modules to `profiles` would
 * fan out catastrophically (a rep with 10 orders and 5 visits would produce 50
 * rows and multiply every total by 5). Instead **every measure is its own
 * correlated subquery** that carries the date window itself — see
 * report-engine.md §5k. Nothing is joined, so nothing can fan out, and grouping
 * by User or by Role is equally correct.
 *
 * Because the base table is `profiles`, which has no date of its own, the
 * `date_range` filter is a deliberate NO-OP on the base; the window lives inside
 * each measure.
 *
 * IT OPENS ON TODAY (`defaultPeriod`), unlike every other report. A *daily*
 * report that opened on a month would answer a different question than its name.
 *
 * Two figures that are deliberately NOT date-bound or NOT what you might assume:
 *
 * - **Assigned Customers (Current)** is a SNAPSHOT — how many customers this
 *   person owns right now. It is period-INDEPENDENT: there is no assignment
 *   history in the schema, so it reads the same whether you pick Today or last
 *   year. The label carries the caveat because a reader filtering to Today would
 *   otherwise conclude the filter was broken.
 * - **Not Visited** = Assigned − Visited, floored at zero. Renamed from "Missed"
 *   because over a single day it counts customers you simply did not get to,
 *   which is not the same as missing a planned call. A true "missed" needs route
 *   plan data (route_execution_stops); this account has none and the Route
 *   module ships off, so that is the upgrade path rather than something to fake.
 * - **Payment Collected = Approved + Pending + Rejected, EXCLUDING Cancelled.**
 *   A cancelled payment is a voided entry and was never collected. This is
 *   deliberately different from the Payment report's Total, which does include
 *   Cancelled because it reconciles every row ever written. Cancelled is still
 *   shown in its own column rather than dropped.
 * - **Distance is odometer-based**, not GPS: it is the figure travel allowance is
 *   paid on, and it only counts sessions where BOTH readings were captured.
 *
 * Registered in migration 20260818180000_dsr_report_module.sql.
 */

/** The full DSR line, in the order the founder specified it. */
const DSR_COLUMNS = [
  'assigned_customers',
  'visited_customers',
  'missed_customers',
  'days_present',
  'leave_days',
  'total_visits',
  'productive_visits',
  'distance_km',
  'new_customers',
  'order_amount',
  'order_quantity',
  'payment_collected',
  // The expense money, beside the payment money. Registered and computing since
  // the module shipped, but off every default line until 2026-12-22 — so an
  // admin reading the DSR could see what a rep COLLECTED and not what the same
  // day cost. Rejected is deliberately left off: three money columns answer the
  // question ("what is owed, what is waiting on me, what did I agree to"), and
  // a fourth is available in Manage Column for the day somebody asks.
  'expense_claimed',
  'expense_pending',
  'expense_approved',
  'new_leads',
  'lead_visits',
  'quotation_amount',
  'approved_quotation_amount',
  'new_deals',
  'deal_amount',
] as const;

export const dsrReportConfig: ReportDefinition = {
  moduleName: 'dsr',
  label: 'DSR (Daily Sales Report)',
  // A daily report must open on a day.
  defaultPeriod: 'today',
  // The donut plots one measure. Left to the default it would chart
  // "Assigned Customers", a snapshot that is identical every day.
  defaultChartMeasure: 'order_amount',

  dimensions: [
    { key: 'user', label: 'User', category: 'user' },
    { key: 'role', label: 'User Role', category: 'user' },
    { key: 'department', label: 'Department', category: 'user' },
    { key: 'branch', label: 'Branch', category: 'user' },
  ],

  measures: [
    // Coverage
    // A SNAPSHOT — customers owned right now. There is no assignment history in
    // the schema, so this cannot be period-bound; the label says so because a
    // reader filtering to Today would otherwise think the filter was ignored.
    { key: 'assigned_customers', label: 'Assigned Customers (Current)', type: 'number' },
    { key: 'visited_customers', label: 'Visited Customers', type: 'number', gate: { line: 'wfa' } },
    // Assigned - Visited. Named for what it counts: over a single day this is
    // "customers you did not visit today", not a list of failures.
    { key: 'missed_customers', label: 'Not Visited', type: 'number', gate: { line: 'wfa' } },
    // Attendance
    { key: 'days_present', label: 'Days Present', type: 'number', gate: { line: 'wfa' } },
    { key: 'leave_days', label: 'Leave Days', type: 'number', gate: { line: 'wfa' } },
    // Travelled distance off the GPS trace — the same figure, from the same
    // algorithm, as Tracking Health and the Live Feed. It used to be the
    // odometer reading, which counts only sessions where BOTH photos were
    // captured and so read 0 for every rep under every period
    // (20261214170000_dsr_travelled_distance.sql).
    { key: 'distance_km', label: 'Distance (km)', type: 'number', gate: { line: 'wfa' } },
    // The allowance figure, kept under its own name. Off by default: most
    // accounts do not collect both odometer photos, and a second zero beside a
    // real number invites the question the first one did.
    { key: 'odometer_km', label: 'Odometer (km)', type: 'number', gate: { line: 'wfa' } },
    // Visits
    { key: 'total_visits', label: 'Total Visits', type: 'number', gate: { line: 'wfa' } },
    // A visit (WFA) that produced an order (SFA): EXISTS(orders) inside the subquery.
    { key: 'productive_visits', label: 'Productive Visits', type: 'number', gate: { allLines: ['wfa', 'sfa'] } },
    // A visit (WFA) against a lead (CRM): site_visits WHERE target_type = 'Lead'.
    { key: 'lead_visits', label: 'Lead Visits', type: 'number', gate: { allLines: ['wfa', 'crm'] } },
    // Acquisition
    { key: 'new_customers', label: 'New Customers', type: 'number' },
    { key: 'new_leads', label: 'New Leads', type: 'number', gate: { line: 'crm' } },
    // Orders
    { key: 'order_count', label: 'Orders', type: 'number', gate: { line: 'sfa' } },
    { key: 'order_amount', label: 'Order Amount', type: 'currency', gate: { line: 'sfa' } },
    { key: 'order_quantity', label: 'Order Quantity', type: 'number', gate: { line: 'sfa' } },
    // Payments — Collected = Approved + Pending + Rejected (see header).
    { key: 'payment_collected', label: 'Payment Collected', type: 'currency' , gate: { line: 'sfa' } },
    { key: 'payment_approved', label: 'Payment Approved', type: 'currency' , gate: { line: 'sfa' } },
    { key: 'payment_pending', label: 'Payment Pending', type: 'currency' , gate: { line: 'sfa' } },
    { key: 'payment_rejected', label: 'Payment Rejected', type: 'currency' , gate: { line: 'sfa' } },
    { key: 'payment_cancelled', label: 'Payment Cancelled', type: 'currency' , gate: { line: 'sfa' } },
    // Expenses — Claimed = Approved + Pending + Rejected.
    { key: 'expense_claimed', label: 'Expense Claimed', type: 'currency' , gate: { line: 'wfa' } },
    { key: 'expense_approved', label: 'Expense Approved', type: 'currency' , gate: { line: 'wfa' } },
    { key: 'expense_pending', label: 'Expense Pending', type: 'currency' , gate: { line: 'wfa' } },
    { key: 'expense_rejected', label: 'Expense Rejected', type: 'currency' , gate: { line: 'wfa' } },
    // Quotations & deals
    { key: 'quotation_amount', label: 'Quotation Amount', type: 'currency', gate: { line: 'crm' } },
    { key: 'approved_quotation_amount', label: 'Approved Quotation Amount', type: 'currency', gate: { line: 'crm' } },
    { key: 'new_deals', label: 'New Deals', type: 'number', gate: { line: 'crm' } },
    { key: 'deal_amount', label: 'Deal Amount', type: 'currency', gate: { line: 'crm' } },
  ],

  kpis: ['total_visits', 'productive_visits', 'order_amount', 'payment_collected'],

  filters: [
    // Applies inside every measure, not to the base — see the header.
    { key: 'date_range', label: 'Period', type: 'date_range', section: 'PERIOD' },
    { key: 'user', label: 'User', type: 'user', section: 'USER' },
    // Set membership, never a grouping: an employee covers many areas (§5h).
    { key: 'country', label: 'Country', type: 'territory', section: 'AREA', territoryLevel: 1 },
    { key: 'state', label: 'State', type: 'territory', section: 'AREA', territoryLevel: 2 },
    { key: 'city', label: 'City', type: 'territory', section: 'AREA', territoryLevel: 3 },
    { key: 'area', label: 'Area', type: 'territory', section: 'AREA', territoryLevel: 4 },
  ],

  tabConfigs: [
    {
      key: 'user',
      label: 'User',
      dimension: 'user',
      defaultMeasures: [...DSR_COLUMNS],
    },
    {
      key: 'role',
      label: 'User Role',
      dimension: 'role',
      defaultMeasures: [...DSR_COLUMNS],
    },
  ],
};
