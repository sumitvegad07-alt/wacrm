import { randomInt } from 'node:crypto'
import { META_API_BASE, registerPhoneNumber, subscribeWabaToApp } from './meta-api'

/**
 * Connect WhatsApp button (Meta Embedded Signup), server side only.
 *
 * The customer logs in to Meta in a popup that belongs to the OZZO Meta app.
 * We get back a one-time code and the ids of what they chose.
 */

export interface SignupNumber {
  id: string
  displayNumber: string
  name: string | null
  /** Still used in the WhatsApp Business app. Meta says not to register these. */
  onBusinessApp: boolean
}

export interface SetupResult {
  subscribedAt: string | null
  registeredAt: string | null
  error: string | null
}

/** Null = the button is off for this account. */
export function signupSettings(accountId: string): { appId: string; configId: string } | null {
  const appId = process.env.META_APP_ID
  const configId = process.env.META_SIGNUP_CONFIG_ID
  if (!appId || !configId || !process.env.META_APP_SECRET) return null
  const allowed = (process.env.META_SIGNUP_ACCOUNTS ?? '').split(',').map((s) => s.trim())
  return allowed.includes('*') || allowed.includes(accountId) ? { appId, configId } : null
}

/** Ids from the browser go into Meta URLs, so only digits are allowed. */
export function isMetaId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,30}$/.test(value)
}

export function newRegistrationPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as
    | (T & { error?: { message?: string } })
    | null
  if (!response.ok || !body) {
    throw new Error(body?.error?.message ?? `Meta API error: ${response.status}`)
  }
  return body
}

/** The code works once and only for 5 minutes. */
export async function exchangeSignupCode(code: string): Promise<string> {
  const query = new URLSearchParams({
    client_id: process.env.META_APP_ID!,
    client_secret: process.env.META_APP_SECRET!,
    code,
  })
  const body = await readJson<{ access_token?: string }>(
    await fetch(`${META_API_BASE}/oauth/access_token?${query}`),
  )
  if (!body.access_token) throw new Error('Meta did not return an access token.')
  return body.access_token
}

/**
 * Ask Meta which numbers this token can see. This is the check that stops
 * someone sending us the id of a number that is not theirs.
 */
export async function findSignupNumber(args: {
  wabaId: string
  phoneNumberId: string | null
  accessToken: string
}): Promise<SignupNumber> {
  const headers = { Authorization: `Bearer ${args.accessToken}` }
  const { data = [] } = await readJson<{
    data?: Array<{ id: string; display_phone_number?: string; verified_name?: string }>
  }>(
    await fetch(
      `${META_API_BASE}/${args.wabaId}/phone_numbers?fields=id,display_phone_number,verified_name&limit=100`,
      { headers },
    ),
  )

  if (!args.phoneNumberId && data.length > 1) {
    throw new Error('This WhatsApp account has more than one number. Please connect again and choose one.')
  }
  const match = args.phoneNumberId ? data.find((n) => n.id === args.phoneNumberId) : data[0]
  if (!match) throw new Error('That number is not in the WhatsApp account you chose.')

  const details = await readJson<{ is_on_biz_app?: boolean }>(
    await fetch(`${META_API_BASE}/${match.id}?fields=is_on_biz_app,platform_type`, { headers }),
  )
  return {
    id: match.id,
    displayNumber: match.display_phone_number ?? '',
    name: match.verified_name ?? null,
    onBusinessApp: details.is_on_biz_app === true,
  }
}

/** Never throws: the caller saves the error so the customer can retry. */
export async function finishSetup(args: {
  wabaId: string
  number: SignupNumber
  accessToken: string
  pin: string
}): Promise<SetupResult> {
  const { wabaId, number, accessToken, pin } = args
  let subscribedAt: string | null = null
  try {
    await subscribeWabaToApp({ wabaId, accessToken })
    subscribedAt = new Date().toISOString()
    if (!number.onBusinessApp) {
      await registerPhoneNumber({ phoneNumberId: number.id, accessToken, pin })
    }
    return { subscribedAt, registeredAt: new Date().toISOString(), error: null }
  } catch (err) {
    return {
      subscribedAt,
      registeredAt: null,
      error: err instanceof Error ? err.message : 'Unknown Meta error',
    }
  }
}
