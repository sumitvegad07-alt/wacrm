import { describe, expect, it } from 'vitest'
import { PERMISSIONS } from './permissions-registry'
import { PERMISSION_GROUPS } from './permission-groups'

describe('the two delivery-marking permissions', () => {
  it('are registered', () => {
    expect(PERMISSIONS.DISPATCH.MARK_IN_TRANSIT).toBe('mark_dispatch_in_transit')
    expect(PERMISSIONS.DISPATCH.MARK_DELIVERED).toBe('mark_dispatch_delivered')
  })

  it('are offered in Roles, under Dispatch', () => {
    const dispatch = PERMISSION_GROUPS.find((g) => g.category === 'Dispatch')
    const ids = dispatch!.permissions.map((p) => p.id)
    expect(ids).toContain('mark_dispatch_in_transit')
    expect(ids).toContain('mark_dispatch_delivered')
  })

  // has_permission satisfies a key from `<verb>_*` — split_part(key,'_',1)||'_*'.
  // These two are the only `mark_*` keys, so that family means "all marking
  // rights" and nothing else. A DMS right must never share a spelling with one
  // of these: the two namespaces are read by different functions and a shared
  // string is a grep that lies.
  it('do not collide with a DMS portal right', async () => {
    const { RIGHT_KEYS } = await import('@/lib/dms/rights')
    const roleKeys = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id))
    for (const dmsKey of RIGHT_KEYS) {
      expect(roleKeys).not.toContain(dmsKey)
    }
  })
})
