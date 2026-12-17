import { describe, expect, it } from 'vitest'
import { seedableAlerts, SEED_MAX, SEED_WINDOW_HOURS } from './notification-stream'
import type { NotificationItem } from './notification-stream'

const NOW = Date.parse('2026-12-17T10:00:00+05:30')

const row = (
  id: string,
  minutesAgo: number,
  read = false,
): NotificationItem => ({
  id,
  category: 'attendance',
  title: 'Punched in',
  body: `${id} punched in`,
  data: { entity: 'attendance' },
  read_at: read ? new Date(NOW).toISOString() : null,
  created_at: new Date(NOW - minutesAgo * 60_000).toISOString(),
})

describe('seedableAlerts', () => {
  // THE BUG. Reps punched in from 07:24; the admin opened the portal at 10:00
  // and got nothing but a bell badge, because `live` started empty on load and
  // only a Realtime INSERT into an already-open tab ever filled it.
  it('re-opens this morning’s unread punch-ins as boxes', () => {
    const out = seedableAlerts([row('mayur', 29), row('balaji', 51), row('nikhil', 156)], NOW)
    expect(out.map((n) => n.id)).toEqual(['nikhil', 'balaji', 'mayur'])
  })

  // The stack renders the LAST three. Seeding newest-first would pin the screen
  // to the three oldest alerts of the morning — the same mistake
  // visibleAndCollapsed was fixed for.
  it('returns oldest-first, so the newest end up on screen', () => {
    const out = seedableAlerts([row('new', 1), row('mid', 60), row('old', 120)], NOW)
    expect(out.map((n) => n.id)).toEqual(['old', 'mid', 'new'])
  })

  it('leaves alerts the admin has already read alone', () => {
    const out = seedableAlerts([row('seen', 10, true), row('fresh', 10)], NOW)
    expect(out.map((n) => n.id)).toEqual(['fresh'])
  })

  it('does not re-open yesterday’s alerts on Monday morning', () => {
    const old = row('yesterday', (SEED_WINDOW_HOURS + 1) * 60)
    expect(seedableAlerts([row('today', 5), old], NOW).map((n) => n.id)).toEqual(['today'])
  })

  it('keeps the window boundary itself inside', () => {
    const edge = row('edge', SEED_WINDOW_HOURS * 60)
    expect(seedableAlerts([edge], NOW)).toHaveLength(1)
  })

  it('caps a forty-punch morning rush', () => {
    const rush = Array.from({ length: 40 }, (_, i) => row(`r${i}`, i + 1))
    const out = seedableAlerts(rush, NOW)
    expect(out).toHaveLength(SEED_MAX)
    // Capped from the NEWEST end: r0 is the most recent and must survive.
    expect(out.at(-1)!.id).toBe('r0')
  })

  it('handles an empty bell', () => {
    expect(seedableAlerts([], NOW)).toEqual([])
  })
})
