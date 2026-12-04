/**
 * The eight per-distributor DMS rights — one source for the customer screen, the
 * API route that saves them and the tests that pin them.
 *
 * Spec §4.5. NONE of these strings may repeat a role-permission key from
 * src/lib/auth/permissions-registry.ts: the two namespaces are read by different
 * functions (portal_right vs has_permission) and a shared spelling is a grep
 * that lies. `dispatch_goods` is deliberately not `create_dispatch`.
 * src/lib/auth/dispatch-marking-permissions.test.ts pins the separation.
 */
export const DMS_RIGHTS = [
  {
    key: 'place_order',
    label: 'Place orders (to the company, and for his shops)',
    hint: 'One right for both: unticking it also stops him entering orders for his own shops.',
  },
  {
    key: 'add_shop',
    label: 'Add a shop',
    hint: 'Only works while Settings → DMS has customer creation switched on for the whole company.',
  },
  { key: 'approve_orders', label: 'Approve or reject sales orders' },
  { key: 'dispatch_goods', label: 'Create dispatch' },
  { key: 'mark_in_transit', label: 'Mark In Transit' },
  { key: 'mark_delivered', label: 'Mark Delivered' },
  { key: 'record_payment', label: 'Record payment' },
  { key: 'view_reports', label: 'See reports' },
] as const

export type DmsRightKey = (typeof DMS_RIGHTS)[number]['key']
export type DmsRights = Record<DmsRightKey, boolean>

export const RIGHT_KEYS = DMS_RIGHTS.map((r) => r.key) as readonly DmsRightKey[]

/**
 * What a login created from today onwards starts with.
 *
 * NOT all eight. The migration's all-true backfill exists because the existing
 * logins could already order, dispatch and take payments before any right stood
 * in front of them; a login created tomorrow has no such history to preserve.
 */
export const NEW_LOGIN_DEFAULTS: DmsRights = {
  place_order: true,
  add_shop: true,
  view_reports: true,
  approve_orders: false,
  dispatch_goods: false,
  mark_in_transit: false,
  mark_delivered: false,
  record_payment: false,
}

export function readDmsRights(raw: unknown): DmsRights {
  const bag = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return Object.fromEntries(RIGHT_KEYS.map((k) => [k, bag[k] === true])) as DmsRights
}
