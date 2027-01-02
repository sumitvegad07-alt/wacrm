/**
 * Which right allows Export CSV on each list. A list that has no export right
 * of its own (units, categories, roles…) keeps its button for everybody.
 */
const RIGHTS: [prefix: string, right: string][] = [
  ['wacrm_contacts_table', 'export_contacts'],
  ['wacrm_leads_table', 'export_leads'],
  ['wacrm_orders_table', 'export_orders'],
  ['wacrm_deals_table', 'export_deals'],
  ['wacrm_products_table', 'export_products'],
  ['wacrm_dispatches_table', 'export_dispatch'],
  ['wacrm_pending_dispatch_table', 'export_dispatch'],
  ['wacrm_expenses_table', 'export_expenses'],
  ['wacrm_visits_table', 'export_visits'],
  ['wacrm_attendance', 'export_attendance'],
  ['wacrm_service_assets_table', 'export_service_assets'],
  ['financial-report-table', 'export_payment_reports'],
];

export function exportRightFor(storageKey: string): string | null {
  return RIGHTS.find(([prefix]) => storageKey.startsWith(prefix))?.[1] ?? null;
}
