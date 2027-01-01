import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'

const h = vi.hoisted(() => ({
  role: 'admin',
  claimed: null as object | null,
  existing: null as Record<string, unknown> | null,
  saved: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/auth/account', () => {
  class ForbiddenError extends Error {}
  const own = {
    select: () => own,
    eq: () => own,
    maybeSingle: async () => ({ data: h.existing, error: null }),
    upsert: async (row: Record<string, unknown>) => (h.saved.push(row), { error: null }),
    update: (row: Record<string, unknown>) => (h.saved.push(row), { eq: async () => ({ error: null }) }),
  }
  return {
    requireRole: async () => {
      if (h.role !== 'admin') throw new ForbiddenError('no')
      return { supabase: { from: () => own }, userId: 'u1', accountId: 'acct-a' }
    },
    toErrorResponse: () => Response.json({ error: 'no' }, { status: 403 }),
  }
})
vi.mock('@/lib/automations/admin-client', () => {
  const q = { select: () => q, eq: () => q, neq: () => q, maybeSingle: async () => ({ data: h.claimed, error: null }) }
  return { supabaseAdmin: () => ({ from: () => q }) }
})
vi.mock('@/lib/whatsapp/meta-signup', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp/meta-signup')>()),
  signupSettings: vi.fn(() => ({ appId: '1', configId: '2' })),
  exchangeSignupCode: vi.fn(async () => 'business-token'),
  findSignupNumber: vi.fn(async () => ({ id: '5001', displayNumber: '+91 1', name: 'Shop', onBusinessApp: false })),
  finishSetup: vi.fn(async () => ({ subscribedAt: 's', registeredAt: 'r', error: null })),
}))

import { finishSetup, signupSettings } from '@/lib/whatsapp/meta-signup'
import { GET, POST } from './route'
import { POST as RETRY } from './retry/route'

const body = (data: object) => new Request('http://localhost', { method: 'POST', body: JSON.stringify(data) })
const good = { code: 'abc', waba_id: '9001', phone_number_id: '5001' }

beforeEach(() => {
  h.role = 'admin'
  h.claimed = null
  h.existing = null
  h.saved.length = 0
  vi.mocked(finishSetup).mockClear()
  vi.mocked(signupSettings).mockReturnValue({ appId: '1', configId: '2' })
})

describe('GET /api/whatsapp/connect', () => {
  it('says off when the account is not listed', async () => {
    vi.mocked(signupSettings).mockReturnValue(null)
    expect(await (await GET()).json()).toEqual({ enabled: false })
  })
})

describe('POST /api/whatsapp/connect', () => {
  it('saves an encrypted connection and drops the old app secret', async () => {
    const res = await POST(body(good))
    expect(await res.json()).toMatchObject({ connected: true, number: '+91 1' })
    const row = h.saved[0]
    expect(decrypt(row.access_token as string)).toBe('business-token')
    expect(decrypt(row.registration_pin as string)).toMatch(/^\d{6}$/)
    expect(row).toMatchObject({
      account_id: 'acct-a', connect_method: 'meta_signup', app_secret: null, status: 'connected',
    })
  })
  it('keeps the connection when registration fails, so it can be retried', async () => {
    vi.mocked(finishSetup).mockResolvedValueOnce({ subscribedAt: 's', registeredAt: null, error: 'PIN mismatch' })
    const res = await POST(body(good))
    expect(await res.json()).toMatchObject({ connected: false, error: 'PIN mismatch' })
    expect(h.saved[0]).toMatchObject({ status: 'disconnected', last_registration_error: 'PIN mismatch' })
  })
  it('refuses a number another company already uses, before changing it', async () => {
    h.claimed = { account_id: 'acct-z' }
    expect((await POST(body(good))).status).toBe(409)
    expect(finishSetup).not.toHaveBeenCalled()
    expect(h.saved).toHaveLength(0)
  })
  it('refuses bad ids, people who are not admins, and accounts where it is off', async () => {
    expect((await POST(body({ ...good, waba_id: '9/../me' }))).status).toBe(400)
    vi.mocked(signupSettings).mockReturnValue(null)
    expect((await POST(body(good))).status).toBe(403)
    h.role = 'agent'
    expect((await POST(body(good))).status).toBe(403)
    expect(h.saved).toHaveLength(0)
  })
})

describe('POST /api/whatsapp/connect/retry', () => {
  it('uses the saved token and the new PIN', async () => {
    h.existing = {
      phone_number_id: '5001', waba_id: '9001', connect_method: 'meta_signup', access_token: encrypt('business-token'),
    }
    expect((await RETRY(body({ pin: '654321' }))).status).toBe(200)
    expect(vi.mocked(finishSetup).mock.calls[0][0]).toMatchObject({ pin: '654321', accessToken: 'business-token' })
    expect(decrypt(h.saved[0].registration_pin as string)).toBe('654321')
  })
  it('refuses a PIN that is not 6 digits', async () => {
    expect((await RETRY(body({ pin: '12' }))).status).toBe(400)
  })
})
