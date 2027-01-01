import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  exchangeSignupCode,
  findSignupNumber,
  finishSetup,
  isMetaId,
  newRegistrationPin,
  signupSettings,
} from './meta-signup'

const fetchMock = vi.fn()
const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('META_APP_ID', '111111')
  vi.stubEnv('META_APP_SECRET', 'shh')
  vi.stubEnv('META_SIGNUP_CONFIG_ID', '222222')
  vi.stubEnv('META_SIGNUP_ACCOUNTS', 'acct-a, acct-b')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('signupSettings', () => {
  it('is on only for listed accounts', () => {
    expect(signupSettings('acct-b')).toEqual({ appId: '111111', configId: '222222' })
    expect(signupSettings('acct-z')).toBeNull()
  })
  it('is on for everyone with *', () => {
    vi.stubEnv('META_SIGNUP_ACCOUNTS', '*')
    expect(signupSettings('acct-z')).not.toBeNull()
  })
  it('is off when nothing is listed or a setting is missing', () => {
    vi.stubEnv('META_SIGNUP_ACCOUNTS', '')
    expect(signupSettings('acct-a')).toBeNull()
    vi.stubEnv('META_SIGNUP_ACCOUNTS', '*')
    vi.stubEnv('META_APP_SECRET', '')
    expect(signupSettings('acct-a')).toBeNull()
  })
})

describe('small helpers', () => {
  it('accepts only digits as a Meta id', () => {
    expect(isMetaId('102290129340398')).toBe(true)
    expect(isMetaId('1/../me')).toBe(false)
    expect(isMetaId(undefined)).toBe(false)
  })
  it('makes a 6-digit PIN', () => {
    expect(newRegistrationPin()).toMatch(/^\d{6}$/)
  })
})

describe('exchangeSignupCode', () => {
  it('returns the token', async () => {
    fetchMock.mockResolvedValue(reply({ access_token: 'tok' }))
    expect(await exchangeSignupCode('the-code')).toBe('tok')
  })
  it('throws the reason Meta gives', async () => {
    fetchMock.mockResolvedValue(reply({ error: { message: 'code expired' } }, false))
    await expect(exchangeSignupCode('old')).rejects.toThrow('code expired')
  })
})

describe('findSignupNumber', () => {
  const list = { data: [{ id: '5001', display_phone_number: '+91 90000 00001', verified_name: 'Shop' }] }

  it('returns the number when the token can see it', async () => {
    fetchMock.mockResolvedValueOnce(reply(list)).mockResolvedValueOnce(reply({ is_on_biz_app: false }))
    expect(await findSignupNumber({ wabaId: '9001', phoneNumberId: '5001', accessToken: 't' })).toEqual({
      id: '5001', displayNumber: '+91 90000 00001', name: 'Shop', onBusinessApp: false,
    })
  })
  it('refuses a number that is not in this WhatsApp account', async () => {
    fetchMock.mockResolvedValueOnce(reply(list))
    await expect(
      findSignupNumber({ wabaId: '9001', phoneNumberId: '6666', accessToken: 't' }),
    ).rejects.toThrow('not in the WhatsApp account')
  })
  it('uses the only number when Meta sent no number id', async () => {
    fetchMock.mockResolvedValueOnce(reply(list)).mockResolvedValueOnce(reply({ is_on_biz_app: true }))
    const found = await findSignupNumber({ wabaId: '9001', phoneNumberId: null, accessToken: 't' })
    expect(found).toMatchObject({ id: '5001', onBusinessApp: true })
  })
  it('does not guess between several numbers', async () => {
    fetchMock.mockResolvedValueOnce(reply({ data: [{ id: '1' }, { id: '2' }] }))
    await expect(
      findSignupNumber({ wabaId: '9001', phoneNumberId: null, accessToken: 't' }),
    ).rejects.toThrow('more than one number')
  })
})

describe('finishSetup', () => {
  const number = { id: '5001', displayNumber: '+91', name: null, onBusinessApp: false }

  it('subscribes, then registers', async () => {
    fetchMock.mockResolvedValue(reply({ success: true }))
    const out = await finishSetup({ wabaId: '9001', number, accessToken: 't', pin: '123456' })
    expect(out.error).toBeNull()
    expect(out.registeredAt).not.toBeNull()
    expect(fetchMock.mock.calls.map((c) => String(c[0]).split('/').pop())).toEqual(['subscribed_apps', 'register'])
  })
  it('never registers a number still used in the WhatsApp Business app', async () => {
    fetchMock.mockResolvedValue(reply({ success: true }))
    const out = await finishSetup({
      wabaId: '9001', number: { ...number, onBusinessApp: true }, accessToken: 't', pin: '123456',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(out.registeredAt).not.toBeNull()
  })
  it('reports a wrong PIN but keeps the subscription', async () => {
    fetchMock
      .mockResolvedValueOnce(reply({ success: true }))
      .mockResolvedValueOnce(reply({ error: { message: 'PIN mismatch' } }, false))
    const out = await finishSetup({ wabaId: '9001', number, accessToken: 't', pin: '123456' })
    expect(out).toMatchObject({ registeredAt: null, error: 'PIN mismatch' })
    expect(out.subscribedAt).not.toBeNull()
  })
})
