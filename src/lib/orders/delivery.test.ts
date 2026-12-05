import { describe, expect, it } from 'vitest'
import { orderDeliveryState } from './delivery'

const d = (delivery_status: string) => ({ delivery_status })

describe('orderDeliveryState — the case table from spec section 4.2', () => {
  it('draws nothing when there are no loads', () => {
    expect(orderDeliveryState([])).toBeNull()
  })

  it('draws nothing when every load is still here', () => {
    expect(orderDeliveryState([d('Not sent'), d('Not sent')])).toBeNull()
  })

  it('is In Transit when any load is on the road and none has landed', () => {
    expect(orderDeliveryState([d('In Transit'), d('Not sent')])).toBe('In Transit')
    expect(orderDeliveryState([d('In Transit')])).toBe('In Transit')
  })

  it('is Part Delivered when some landed and some did not', () => {
    expect(orderDeliveryState([d('Delivered'), d('In Transit')])).toBe('Part Delivered')
    expect(orderDeliveryState([d('Delivered'), d('Not sent')])).toBe('Part Delivered')
  })

  it('is Delivered only when every load landed', () => {
    expect(orderDeliveryState([d('Delivered'), d('Delivered')])).toBe('Delivered')
  })

  // THE TRAP (spec section 4.2). A part-dispatched order that was fully
  // delivered can receive a SECOND load, which starts at 'Not sent'. The badge
  // must fall back from Delivered to Part Delivered. A denormalised delivery
  // column goes stale exactly here, which is why this is derived on every read.
  it('falls back from Delivered to Part Delivered when a new load appears', () => {
    const before = [d('Delivered')]
    expect(orderDeliveryState(before)).toBe('Delivered')
    expect(orderDeliveryState([...before, d('Not sent')])).toBe('Part Delivered')
  })

  it('ignores a value it has never heard of rather than guessing', () => {
    expect(orderDeliveryState([d('Teleported')])).toBeNull()
    expect(orderDeliveryState([d('Delivered'), d('Teleported')])).toBe('Part Delivered')
  })

  it('survives a row with no delivery_status at all', () => {
    // The app and the database deploy separately: a portal or a CRM served
    // against a database without the 2026-12-05 block gets rows with no such
    // key, and must draw NO badge rather than crash.
    expect(orderDeliveryState([{}, {}])).toBeNull()
    expect(orderDeliveryState([{ delivery_status: null }])).toBeNull()
  })

  it('never answers Part Delivered for a single load', () => {
    // 'Part Delivered' is about an order with more than one load. One load is
    // either on the road, landed, or still here.
    for (const s of ['Not sent', 'In Transit', 'Delivered']) {
      expect(orderDeliveryState([d(s)])).not.toBe('Part Delivered')
    }
  })
})
