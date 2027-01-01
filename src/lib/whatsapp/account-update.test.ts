import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleAccountUpdate } from './account-update'

const calls: Array<[string, ...unknown[]]> = []
const q = {
  update: (row: unknown) => (calls.push(['update', row]), q),
  eq: (column: string, value: unknown) => (calls.push(['eq', column, value]), q),
  then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok),
}
const db = { from: vi.fn(() => q) } as never

beforeEach(() => {
  calls.length = 0
})

describe('handleAccountUpdate', () => {
  it('marks the connection off when the customer removes OZZO', async () => {
    await handleAccountUpdate({ event: 'PARTNER_REMOVED', waba_info: { waba_id: '9001' } }, db)
    expect(calls[0][1]).toMatchObject({ status: 'disconnected' })
    expect(calls).toContainEqual(['eq', 'waba_id', '9001'])
    expect(calls).toContainEqual(['eq', 'connect_method', 'meta_signup'])
  })
  it('ignores every other event', async () => {
    await handleAccountUpdate({ event: 'PARTNER_ADDED', waba_info: { waba_id: '9001' } }, db)
    await handleAccountUpdate({ event: 'PARTNER_REMOVED' }, db)
    await handleAccountUpdate(null, db)
    expect(calls).toHaveLength(0)
  })
})
