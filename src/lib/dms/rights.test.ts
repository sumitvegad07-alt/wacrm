import { describe, expect, it } from 'vitest'
import { DMS_RIGHTS, RIGHT_KEYS, NEW_LOGIN_DEFAULTS, readDmsRights } from './rights'

describe('the eight DMS rights', () => {
  it('is eight keys, in the spec order', () => {
    expect(RIGHT_KEYS).toEqual([
      'place_order', 'add_shop', 'approve_orders', 'dispatch_goods',
      'mark_in_transit', 'mark_delivered', 'record_payment', 'view_reports',
    ])
  })

  it('labels every key exactly once', () => {
    expect(DMS_RIGHTS.map((r) => r.key)).toEqual([...RIGHT_KEYS])
    expect(DMS_RIGHTS.every((r) => r.label.length > 0)).toBe(true)
  })

  // A NEW login is not a new distributor the company has decided to trust. The
  // three safe ones only; the migration's all-true backfill is for logins that
  // already existed and could already do these things.
  it('defaults a new login to the three safe rights', () => {
    expect(NEW_LOGIN_DEFAULTS).toEqual({
      place_order: true, add_shop: true, view_reports: true,
      approve_orders: false, dispatch_goods: false,
      mark_in_transit: false, mark_delivered: false, record_payment: false,
    })
  })

  it('reads an unknown shape as nothing granted', () => {
    expect(readDmsRights(null).place_order).toBe(false)
    expect(readDmsRights({ place_order: 'yes' }).place_order).toBe(false)
    expect(readDmsRights({ place_order: true }).place_order).toBe(true)
  })
})
