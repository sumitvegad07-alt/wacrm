// ------------------------------------------------------------
// The order's delivery state - DERIVED, never stored.
//
// Spec docs/superpowers/specs/2026-11-30-dms-order-lifecycle-delivery-rights-
// passwords-design.md section 4.2.
//
// Delivery lives on each LOAD (`order_dispatches.delivery_status`, migration
// 20261205120000), so the order's own state is an answer ABOUT its loads and
// is computed on every read. A denormalised column would go stale the moment a
// second load is added to an order whose first load was already delivered.
//
// It is not in SQL either: the CRM order screen already loads
// `order_dispatches` with their items, and `portal_order_detail` already
// returns `order.dispatches`, so both have everything needed and neither gains
// a round trip.
//
// 'Part Delivered' is a LABEL, not a status: nothing can be set to it, nothing
// stores it, and no transition leads to it.
//
// THIS FILE IS COPIED VERBATIM into `ozzo-dms/lib/portal/delivery.ts` and
// `wacrm-mobile/src/lib/orders/delivery.ts`, the way
// `src/lib/route/permissions.ts` already is. The identical test file in each
// repo is what stops the three from drifting. Change one, change all three.
// ------------------------------------------------------------

export type DeliveryState = 'In Transit' | 'Part Delivered' | 'Delivered' | null

/** Only `delivery_status` is read, so every repo's own dispatch type fits. */
export interface DeliveryBearing {
  delivery_status?: string | null
}

export function orderDeliveryState(dispatches: readonly DeliveryBearing[]): DeliveryState {
  if (!dispatches || dispatches.length === 0) return null

  let delivered = 0
  let inTransit = 0
  for (const d of dispatches) {
    if (d?.delivery_status === 'Delivered') delivered++
    else if (d?.delivery_status === 'In Transit') inTransit++
  }

  if (delivered === dispatches.length) return 'Delivered'
  if (delivered > 0) return 'Part Delivered'
  if (inTransit > 0) return 'In Transit'
  // Every load is 'Not sent', or carries a value this build has never heard
  // of. Either way there is nothing honest to draw.
  return null
}

/**
 * Badge classes, in the order-status badge's own vocabulary
 * (`STATUS_BADGE` in `src/app/(dashboard)/orders/[id]/page.tsx`).
 *
 * Deliberately NOT the order-status colours: In Transit is indigo and
 * Delivered is teal, so a delivery badge sitting beside a status badge never
 * reads as a second opinion about the status.
 */
export const DELIVERY_BADGE: Record<Exclude<DeliveryState, null>, string> = {
  'In Transit': 'bg-indigo-600 text-white shadow-sm border-transparent',
  'Part Delivered': 'bg-teal-700/80 text-white shadow-sm border-transparent',
  Delivered: 'bg-teal-600 text-white shadow-sm border-transparent',
}
