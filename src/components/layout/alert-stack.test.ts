import { describe, expect, it } from 'vitest'
import { visibleAndCollapsed } from './alert-stack'
import type { NotificationItem } from './notification-stream'

const n = (id: string): NotificationItem => ({
  id,
  category: 'attendance',
  title: 'Punched in',
  body: null,
  data: null,
  read_at: null,
  created_at: new Date().toISOString(),
})

describe('visibleAndCollapsed', () => {
  it('shows every alert while there are three or fewer', () => {
    const r = visibleAndCollapsed([n('a'), n('b'), n('c')])
    expect(r.visible.map((v) => v.id)).toEqual(['a', 'b', 'c'])
    expect(r.hiddenCount).toBe(0)
  })

  // The regression that matters: the stream APPENDS, so the newest alert is
  // last. Taking the first three would freeze the screen on the three oldest
  // and hide every alert that arrived after them.
  it('shows the three NEWEST and counts the rest', () => {
    const r = visibleAndCollapsed([n('a'), n('b'), n('c'), n('d'), n('e')])
    expect(r.visible.map((v) => v.id)).toEqual(['c', 'd', 'e'])
    expect(r.hiddenCount).toBe(2)
  })

  it('handles an empty feed', () => {
    expect(visibleAndCollapsed([])).toEqual({ visible: [], hiddenCount: 0 })
  })

  it('counts a morning rush without losing any', () => {
    const forty = Array.from({ length: 40 }, (_, i) => n(`r${i}`))
    const r = visibleAndCollapsed(forty)
    expect(r.visible).toHaveLength(3)
    expect(r.hiddenCount).toBe(37)
    expect(r.visible.at(-1)!.id).toBe('r39')
  })
})
