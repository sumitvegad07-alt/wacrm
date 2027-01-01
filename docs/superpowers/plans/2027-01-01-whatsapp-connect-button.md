# Connect WhatsApp Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer connects WhatsApp to OZZO by clicking one button and logging in with Meta, with no Meta app, access token or App Secret of their own.

**Architecture:** OZZO becomes a Meta Tech Provider. The browser opens Meta's Embedded Signup popup using OZZO's Meta app. Our server swaps the returned code for a token, proves the token owns the number, subscribes and registers it, and saves the same `whatsapp_config` row the manual form saves. Sending, templates and the inbox keep working unchanged.

**Tech Stack:** Next.js route handlers, React, Supabase, Meta Graph API, vitest.

**Spec:** The design below is the spec. Founder approved the route on 2027-01-01: "Start Tech Provider ... no message billing yet".

**Founder's guide:** `docs/guides/meta-tech-provider-guide.md`

## Design decisions

1. **Customers pay Meta directly.** No credit line, wallet, margin or message billing in this plan.
2. **The manual form stays** under "Use my own Meta app". Existing connections are not touched.
3. **OZZO starts with no WhatsApp number of its own** (founder, 2027-01-01). The only `whatsapp_config` row is a test in the founder's own account, with no message since 2026-08-10. An old test app may exist. Use it or a new one; `META_APP_ID`, `META_APP_SECRET` and the configuration id must all come from the same app. Before changing `META_APP_SECRET`, check again that no customer row has an empty `app_secret`.
4. **Hidden until switched on.** `META_SIGNUP_ACCOUNTS` holds the account ids that see the button, or `*` for everyone. Meta lets only people with a role on the app use the popup before App Review passes.
5. **Never trust ids from the browser.** The server asks Meta which numbers the new token can see and refuses any other number.
6. **The code works once and lasts 5 minutes.** If a later step fails we save the connection with its error, and retry from the saved token.
7. **Numbers still used in the WhatsApp Business app** ("coexistence") are connected if Meta offers it, and skip registration as Meta requires. Two limits in this version: replies sent from the phone do not show in OZZO, and old chats are not imported. Meta allows that import only within 24 hours of connecting. Full support is a separate plan.

## Facts from Meta's docs (read 2027-01-01)

- Embedded Signup v2 and v3 ended 2026-10-15. Use v4 or later.
- Access Verification was retired 2026-10-09. Business Verification and App Review are still required.
- Popup result events: `FINISH`, `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, `CANCEL`, `ERROR`.
- Closing the popup on the last screen, without clicking Finish, gives ids but no code.
- Server order: exchange code, `subscribed_apps`, `register`. The customer then adds a payment method in WhatsApp Manager.
- Meta does not say outright that customers need no developer account. Prove it in Task 7 with a Facebook login that has never opened a developer account.

Sources: [implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation), [Tech Provider onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider), [Business app users](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), [account_update](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update)

## Global Constraints

- Work on `main`. No feature branches or PRs (founder's rule).
- Follow `docs/engineering/WORKING-AGREEMENT.md`. The SQL in Task 1 must be live before any later task is pushed.
- The live database is `ltigfpywdbfilsagtpyd` (Mumbai). `gxurqwpfvfktmreqmzqb` is dead: a query there gives wrong answers.
- Never log or return an access token, App Secret, signup code or PIN.
- All Meta Graph calls are made on the server.
- Customer-facing words are simple English and say "OZZO", not "wacrm".

## File map

| File | Job |
|---|---|
| `supabase/migrations/20270105120000_whatsapp_connect_method.sql` | Two new columns |
| `src/lib/whatsapp/meta-signup.ts` | Server: settings, code exchange, number check, subscribe and register |
| `src/lib/whatsapp/signup-session.ts` | Browser-safe: read Meta's popup messages |
| `src/app/api/whatsapp/connect/route.ts` | GET: is the button on? POST: finish a signup |
| `src/app/api/whatsapp/connect/retry/route.ts` | Retry the last steps with a PIN |
| `src/components/settings/connect-whatsapp.tsx` | The button and its messages |
| `src/lib/whatsapp/account-update.ts` | Mark a connection off when the customer removes OZZO |

---

### Task 1: Database columns

**Files:**
- Create: `supabase/migrations/20270105120000_whatsapp_connect_method.sql`
- Modify: `src/types/index.ts` (`WhatsAppConfig`), `src/app/api/whatsapp/config/route.ts` (`baseRow`)
- Test: `src/app/api/whatsapp/config/route.test.ts`

**Interfaces:**
- Produces: `whatsapp_config.connect_method` (`'manual' | 'meta_signup'`), `whatsapp_config.registration_pin` (encrypted text or null)

- [ ] **Step 1: Write the migration**

```sql
-- Remember how each WhatsApp number was connected.
--
-- The five questions (docs/engineering/WORKING-AGREEMENT.md):
--   1. Second foreign key?          No foreign key.
--   2. Column in a select string?   New names, used only by the matching code.
--   3. Trigger, policy, constraint? One CHECK on the new column. Existing
--                                   policies cover both columns.
--   4. Can an existing row fail?    No. Every row gets 'manual', which is true.
--   5. Client who has not set it?   Nothing changes for them.
--
-- Safe to run more than once.

ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS connect_method text NOT NULL DEFAULT 'manual'
    CHECK (connect_method IN ('manual', 'meta_signup')),
  ADD COLUMN IF NOT EXISTS registration_pin text;

COMMENT ON COLUMN public.whatsapp_config.connect_method IS
  'manual = details typed in by the client. meta_signup = Connect WhatsApp button, using the OZZO Meta app.';
COMMENT ON COLUMN public.whatsapp_config.registration_pin IS
  'Encrypted 6-digit WhatsApp PIN used when OZZO registered the number. Needed to register it again.';

NOTIFY pgrst, 'reload schema';
```

- [ ] **Step 2: Add a failing test** to `src/app/api/whatsapp/config/route.test.ts`, inside the existing `describe`

```ts
  it("marks a typed-in connection as manual and forgets the signup PIN", async () => {
    expect((await save({})).status).toBe(200);
    expect(h.saved[0]).toMatchObject({ connect_method: "manual", registration_pin: null });
  });
```

- [ ] **Step 3: Run it**

Run: `npx vitest run src/app/api/whatsapp/config/route.test.ts`
Expected: FAIL, `connect_method` is missing.

- [ ] **Step 4: Implement.** In `baseRow`, directly after the `app_secret` line:

```ts
      connect_method: 'manual',
      registration_pin: null,
```

In `WhatsAppConfig` in `src/types/index.ts`, after `app_secret`:

```ts
  /** How the number was connected. */
  connect_method?: 'manual' | 'meta_signup';
  /** Encrypted. Set when OZZO registered the number. */
  registration_pin?: string | null;
```

- [ ] **Step 5: Run the test again and `npx tsc --noEmit`.** Expected: PASS, no type errors.

- [ ] **Step 6: Run the database suite** in the background: `bash scripts/run-db-tests.sh`. About 46 migration errors are known noise. Compare with the last clean run.

- [ ] **Step 7: Give the founder the SQL to paste into the live Supabase project.** Confirm both columns by reading `whatsapp_config?select=connect_method,registration_pin&limit=1` over PostgREST (expect 200). Do not push before this passes.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/20270105120000_whatsapp_connect_method.sql src/types/index.ts src/app/api/whatsapp/config/route.ts src/app/api/whatsapp/config/route.test.ts
git commit -m "WhatsApp: remember how each number was connected"
```

---

### Task 2: Server helpers for Meta signup

**Files:**
- Create: `src/lib/whatsapp/meta-signup.ts`, `src/lib/whatsapp/meta-signup.test.ts`
- Modify: `src/lib/whatsapp/meta-api.ts:13` (export the base URL)

**Interfaces:**
- Consumes: `subscribeWabaToApp({ wabaId, accessToken })`, `registerPhoneNumber({ phoneNumberId, accessToken, pin })`
- Produces:
  - `signupSettings(accountId: string): { appId: string; configId: string } | null`
  - `isMetaId(value: unknown): value is string`
  - `newRegistrationPin(): string`
  - `exchangeSignupCode(code: string): Promise<string>`
  - `findSignupNumber(args: { wabaId: string; phoneNumberId: string | null; accessToken: string }): Promise<SignupNumber>`
  - `finishSetup(args: { wabaId: string; number: SignupNumber; accessToken: string; pin: string }): Promise<SetupResult>`
  - `interface SignupNumber { id: string; displayNumber: string; name: string | null; onBusinessApp: boolean }`
  - `interface SetupResult { subscribedAt: string | null; registeredAt: string | null; error: string | null }`

- [ ] **Step 1: Write the failing tests**

```ts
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
```

- [ ] **Step 2: Run it**

Run: `npx vitest run src/lib/whatsapp/meta-signup.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement.** In `meta-api.ts` change `const META_API_BASE` to `export const META_API_BASE`. Create `meta-signup.ts`:

```ts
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
```

- [ ] **Step 4: Run the test again.** Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/whatsapp/meta-signup.ts src/lib/whatsapp/meta-signup.test.ts src/lib/whatsapp/meta-api.ts
git commit -m "WhatsApp: server helpers for connecting through the OZZO Meta app"
```

---

### Task 3: Connect and retry routes

**Files:**
- Create: `src/app/api/whatsapp/connect/route.ts`, `src/app/api/whatsapp/connect/retry/route.ts`, `src/app/api/whatsapp/connect/route.test.ts`

**Interfaces:**
- Consumes: everything Task 2 produces; `requireRole`, `toErrorResponse` from `@/lib/auth/account`; `supabaseAdmin` from `@/lib/automations/admin-client`
- Produces:
  - `GET /api/whatsapp/connect` returns `{ enabled: false }` or `{ enabled: true, appId, configId }`
  - `POST /api/whatsapp/connect` takes `{ code, waba_id, phone_number_id? }`
  - `POST /api/whatsapp/connect/retry` takes `{ pin }`
  - Both POSTs return `{ connected: boolean, number: string, name: string | null, onBusinessApp: boolean, error: string | null }`, or `{ error }` with a 4xx/5xx status

- [ ] **Step 1: Write the failing tests**

```ts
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
```

- [ ] **Step 2: Run it**

Run: `npx vitest run src/app/api/whatsapp/connect/route.test.ts`
Expected: FAIL, routes not found.

- [ ] **Step 3: Write `src/app/api/whatsapp/connect/route.ts`**

```ts
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import {
  exchangeSignupCode,
  findSignupNumber,
  finishSetup,
  isMetaId,
  newRegistrationPin,
  signupSettings,
} from '@/lib/whatsapp/meta-signup'

const TAKEN = 'This WhatsApp number is already connected to another OZZO account.'

/** Should this account see the Connect WhatsApp button? App id and config id are public. */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const settings = signupSettings(accountId)
    return NextResponse.json(settings ? { enabled: true, ...settings } : { enabled: false })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Finish a signup the customer just completed in Meta's popup. */
export async function POST(request: Request) {
  try {
    const { supabase, userId, accountId } = await requireRole('admin')
    if (!signupSettings(accountId)) {
      return NextResponse.json({ error: 'Connect WhatsApp is not switched on for this account.' }, { status: 403 })
    }

    const body = await request.json().catch(() => null)
    const code = body?.code
    const wabaId = body?.waba_id
    const phoneNumberId = body?.phone_number_id ?? null
    if (
      typeof code !== 'string' || !code ||
      !isMetaId(wabaId) ||
      (phoneNumberId !== null && !isMetaId(phoneNumberId))
    ) {
      return NextResponse.json({ error: 'Meta did not send complete details. Please connect again.' }, { status: 400 })
    }

    let accessToken: string
    let number: Awaited<ReturnType<typeof findSignupNumber>>
    try {
      accessToken = await exchangeSignupCode(code)
      number = await findSignupNumber({ wabaId, phoneNumberId, accessToken })
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown Meta error'
      console.error('[whatsapp/connect] signup could not be completed:', reason)
      return NextResponse.json({ error: `Meta said: ${reason}` }, { status: 400 })
    }

    // Before touching the number at Meta. RLS hides other accounts' rows, so
    // this needs the service role.
    const { data: claimed, error: claimError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('account_id')
      .eq('phone_number_id', number.id)
      .neq('account_id', accountId)
      .maybeSingle()
    if (claimError) throw new Error(claimError.message)
    if (claimed) return NextResponse.json({ error: TAKEN }, { status: 409 })

    // The same number connected again keeps the PIN we set the first time.
    const { data: existing } = await supabase
      .from('whatsapp_config')
      .select('phone_number_id, registration_pin')
      .eq('account_id', accountId)
      .maybeSingle()
    let pin = newRegistrationPin()
    if (existing?.phone_number_id === number.id && existing.registration_pin) {
      try {
        pin = decrypt(existing.registration_pin as string)
      } catch {
        // Unreadable: use the new PIN. Meta rejects it if it is wrong, and the customer can type theirs.
      }
    }

    const setup = await finishSetup({ wabaId, number, accessToken, pin })
    const now = new Date().toISOString()
    const { error: saveError } = await supabase.from('whatsapp_config').upsert(
      {
        account_id: accountId,
        user_id: userId,
        phone_number_id: number.id,
        waba_id: wabaId,
        access_token: encrypt(accessToken),
        connect_method: 'meta_signup',
        registration_pin: number.onBusinessApp ? null : encrypt(pin),
        // From now on the OZZO app signs the messages. Clearing the customer's
        // own secret also stops their old app delivering every message twice.
        app_secret: null,
        verify_token: null,
        status: setup.error ? 'disconnected' : 'connected',
        connected_at: setup.error ? null : now,
        registered_at: setup.registeredAt,
        subscribed_apps_at: setup.subscribedAt,
        last_registration_error: setup.error,
        updated_at: now,
      },
      { onConflict: 'account_id' },
    )
    if (saveError) {
      if (saveError.code === '23505') return NextResponse.json({ error: TAKEN }, { status: 409 })
      throw new Error(saveError.message)
    }

    return NextResponse.json({
      connected: !setup.error,
      number: number.displayNumber,
      name: number.name,
      onBusinessApp: number.onBusinessApp,
      error: setup.error,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
```

- [ ] **Step 4: Write `src/app/api/whatsapp/connect/retry/route.ts`**

```ts
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { findSignupNumber, finishSetup } from '@/lib/whatsapp/meta-signup'

/**
 * Finish a connection whose last step failed, usually because the number
 * already had a PIN. Meta's signup code is used up by then, so this works from
 * the saved token.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const pin = (await request.json().catch(() => null))?.pin
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      return NextResponse.json({ error: 'The PIN must be exactly 6 digits.' }, { status: 400 })
    }

    const { data: config, error: readError } = await supabase
      .from('whatsapp_config')
      .select('phone_number_id, waba_id, access_token, connect_method')
      .eq('account_id', accountId)
      .maybeSingle()
    if (readError) throw new Error(readError.message)
    if (!config?.waba_id || config.connect_method !== 'meta_signup') {
      return NextResponse.json({ error: 'Please click Connect WhatsApp first.' }, { status: 400 })
    }

    const accessToken = decrypt(config.access_token as string)
    const wabaId = config.waba_id as string
    let number: Awaited<ReturnType<typeof findSignupNumber>>
    try {
      number = await findSignupNumber({ wabaId, phoneNumberId: config.phone_number_id as string, accessToken })
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown Meta error'
      return NextResponse.json({ error: `Meta said: ${reason}` }, { status: 400 })
    }

    const setup = await finishSetup({ wabaId, number, accessToken, pin })
    const now = new Date().toISOString()
    const { error: saveError } = await supabase
      .from('whatsapp_config')
      .update({
        // Keep the PIN only once Meta has accepted it.
        ...(setup.error || number.onBusinessApp ? {} : { registration_pin: encrypt(pin) }),
        status: setup.error ? 'disconnected' : 'connected',
        connected_at: setup.error ? null : now,
        registered_at: setup.registeredAt,
        subscribed_apps_at: setup.subscribedAt,
        last_registration_error: setup.error,
        updated_at: now,
      })
      .eq('account_id', accountId)
    if (saveError) throw new Error(saveError.message)

    return NextResponse.json({
      connected: !setup.error,
      number: number.displayNumber,
      name: number.name,
      onBusinessApp: number.onBusinessApp,
      error: setup.error,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
```

- [ ] **Step 5: Run the test again and `npx tsc --noEmit`.** Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/app/api/whatsapp/connect
git commit -m "WhatsApp: connect and retry routes for Meta signup"
```

---

### Task 4: Read Meta's popup messages

**Files:**
- Create: `src/lib/whatsapp/signup-session.ts`, `src/lib/whatsapp/signup-session.test.ts`

**Interfaces:**
- Produces: `readSignupMessage(origin: string, data: unknown): SignupMessage | null`, where
  `type SignupMessage = { kind: 'finished'; wabaId: string; phoneNumberId: string | null } | { kind: 'cancelled' } | { kind: 'error'; message: string }`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest'
import { readSignupMessage } from './signup-session'

const META = 'https://www.facebook.com'
const msg = (event: string, data: object) => JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data })

describe('readSignupMessage', () => {
  it('reads a finished signup', () => {
    expect(readSignupMessage(META, msg('FINISH', { waba_id: '9', phone_number_id: '5' }))).toEqual({
      kind: 'finished', wabaId: '9', phoneNumberId: '5',
    })
  })
  it('reads a WhatsApp Business app signup, which may have no number id', () => {
    expect(readSignupMessage(META, msg('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', { waba_id: '9' }))).toEqual({
      kind: 'finished', wabaId: '9', phoneNumberId: null,
    })
  })
  it('reads cancel and error', () => {
    expect(readSignupMessage(META, msg('CANCEL', { current_step: 'SAVE' }))).toEqual({ kind: 'cancelled' })
    expect(readSignupMessage(META, msg('ERROR', { error_message: 'Number in use' }))).toEqual({
      kind: 'error', message: 'Number in use',
    })
  })
  it.each(['https://evilfacebook.com', 'https://facebook.com.evil.in', 'http://www.facebook.com', 'null'])(
    'ignores a message from %s',
    (origin) => expect(readSignupMessage(origin, msg('FINISH', { waba_id: '9' }))).toBeNull(),
  )
  it('ignores other messages from Meta', () => {
    expect(readSignupMessage(META, 'cb=f123&domain=x')).toBeNull()
    expect(readSignupMessage(META, '{"type":"other"}')).toBeNull()
    expect(readSignupMessage(META, null)).toBeNull()
  })
})
```

- [ ] **Step 2: Run it**

Run: `npx vitest run src/lib/whatsapp/signup-session.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

```ts
/** Reads the messages Meta's signup popup sends to our page. Safe in the browser. */

export type SignupMessage =
  | { kind: 'finished'; wabaId: string; phoneNumberId: string | null }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string }

// Meta's sample only checks that the origin ends with "facebook.com", which
// "evilfacebook.com" also does.
function isFacebook(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin)
    return protocol === 'https:' && (hostname === 'facebook.com' || hostname.endsWith('.facebook.com'))
  } catch {
    return false
  }
}

export function readSignupMessage(origin: string, data: unknown): SignupMessage | null {
  if (!isFacebook(origin) || typeof data !== 'string') return null
  let parsed: { type?: string; event?: string; data?: Record<string, unknown> } | null
  try {
    parsed = JSON.parse(data)
  } catch {
    return null
  }
  if (parsed?.type !== 'WA_EMBEDDED_SIGNUP') return null

  const details = parsed.data ?? {}
  if (parsed.event === 'CANCEL') return { kind: 'cancelled' }
  if (parsed.event === 'ERROR') {
    return { kind: 'error', message: String(details.error_message ?? 'Meta could not finish the setup.') }
  }
  if (parsed.event?.startsWith('FINISH') && typeof details.waba_id === 'string') {
    return {
      kind: 'finished',
      wabaId: details.waba_id,
      phoneNumberId: typeof details.phone_number_id === 'string' ? details.phone_number_id : null,
    }
  }
  return null
}
```

- [ ] **Step 4: Run the test again.** Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/whatsapp/signup-session.ts src/lib/whatsapp/signup-session.test.ts
git commit -m "WhatsApp: read the Meta signup popup's messages safely"
```

---

### Task 5: The button on Settings > WhatsApp

**Files:**
- Create: `src/components/settings/connect-whatsapp.tsx`, `src/components/settings/connect-whatsapp.test.tsx`
- Modify: `src/components/settings/whatsapp-config.tsx`, `next.config.ts` (report-only CSP)

**Interfaces:**
- Consumes: the routes from Task 3, `readSignupMessage` from Task 4
- Produces: `<ConnectWhatsApp settings={{ appId, configId }} config={WhatsAppConfig | null} onChange={() => void} />`

- [ ] **Step 1: Write the failing test**

```tsx
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectWhatsApp } from './connect-whatsapp'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const fetchMock = vi.fn()
const settings = { appId: '1', configId: '2' }
let finishLogin: (r: { authResponse?: { code?: string } | null }) => void

const fromMeta = (event: string, data: object) =>
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://www.facebook.com',
        data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data }),
      }),
    )
  })

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({
    ok: true, json: async () => ({ connected: true, number: '+91 1', name: 'Shop', onBusinessApp: false, error: null }),
  })
  vi.stubGlobal('fetch', fetchMock)
  window.FB = { init: vi.fn(), login: vi.fn((cb) => { finishLogin = cb }) }
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ConnectWhatsApp', () => {
  it.each(['ids first', 'code first'])('sends the signup once: %s', async (order) => {
    const onChange = vi.fn()
    render(<ConnectWhatsApp settings={settings} config={null} onChange={onChange} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect WhatsApp' }))
    const ids = () => fromMeta('FINISH', { waba_id: '9', phone_number_id: '5' })
    const code = () => act(() => finishLogin({ authResponse: { code: 'abc' } }))
    if (order === 'ids first') { ids(); code() } else { code(); ids() }
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ code: 'abc', waba_id: '9', phone_number_id: '5' })
  })

  it('tells the customer to click Finish when the popup was closed early', async () => {
    render(<ConnectWhatsApp settings={settings} config={null} onChange={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect WhatsApp' }))
    act(() => finishLogin({ authResponse: null }))
    expect(await screen.findByText(/click Finish/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks for the PIN when the last step failed', () => {
    const config = { connect_method: 'meta_signup', last_registration_error: 'PIN mismatch', registered_at: null }
    render(<ConnectWhatsApp settings={settings} config={config as never} onChange={vi.fn()} />)
    expect(screen.getByLabelText('6-digit WhatsApp PIN')).toBeTruthy()
  })
})
```

- [ ] **Step 2: Run it**

Run: `npx vitest run src/components/settings/connect-whatsapp.test.tsx`
Expected: FAIL, module not found.

- [ ] **Step 3: Write `connect-whatsapp.tsx`**

```tsx
'use client'

import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { readSignupMessage } from '@/lib/whatsapp/signup-session'
import type { WhatsAppConfig } from '@/types'

interface LoginResponse {
  authResponse?: { code?: string } | null
}

declare global {
  interface Window {
    FB?: {
      init: (options: Record<string, unknown>) => void
      login: (callback: (response: LoginResponse) => void, options: Record<string, unknown>) => void
    }
  }
}

const SDK_ID = 'facebook-jssdk'
const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js'
const SDK_VERSION = 'v27.0'

interface Props {
  settings: { appId: string; configId: string }
  config: WhatsAppConfig | null
  onChange: () => void
}

export function ConnectWhatsApp({ settings, config, onChange }: Props) {
  const { appId, configId } = settings
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [pin, setPin] = useState('')

  // Meta sends the code and the ids separately, in either order.
  const code = useRef<string | null>(null)
  const ids = useRef<{ wabaId: string; phoneNumberId: string | null } | null>(null)

  // Load the SDK before the click: browsers block a popup that opens late.
  useEffect(() => {
    const start = () => {
      window.FB?.init({ appId, autoLogAppEvents: true, xfbml: false, version: SDK_VERSION })
      setReady(true)
    }
    if (window.FB) {
      start()
      return
    }
    let script = document.getElementById(SDK_ID) as HTMLScriptElement | null
    if (!script) {
      script = document.createElement('script')
      script.id = SDK_ID
      script.src = SDK_URL
      script.async = true
      script.crossOrigin = 'anonymous'
      document.body.appendChild(script)
    }
    const failed = () =>
      setProblem('Could not load Meta. Turn off any ad blocker for this page, then refresh.')
    script.addEventListener('load', start)
    script.addEventListener('error', failed)
    return () => {
      script.removeEventListener('load', start)
      script.removeEventListener('error', failed)
    }
  }, [appId])

  async function send(url: string, body: object) {
    setBusy(true)
    setProblem(null)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        setProblem(data.error ?? 'Could not connect WhatsApp. Please try again.')
        return
      }
      if (data.connected) {
        setPin('')
        toast.success(`WhatsApp connected: ${data.name ?? data.number}`)
      }
      onChange()
    } catch {
      setProblem('Could not reach OZZO. Check your internet and try again.')
    } finally {
      setBusy(false)
    }
  }

  function sendWhenComplete() {
    if (!code.current || !ids.current) return
    const body = {
      code: code.current,
      waba_id: ids.current.wabaId,
      phone_number_id: ids.current.phoneNumberId,
    }
    code.current = null
    ids.current = null
    void send('/api/whatsapp/connect', body)
  }

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const message = readSignupMessage(event.origin, event.data)
      if (!message) return
      if (message.kind === 'finished') {
        ids.current = message
        sendWhenComplete()
      } else if (message.kind === 'error') {
        setProblem(`Meta said: ${message.message}`)
      }
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  })

  function connect() {
    code.current = null
    ids.current = null
    setProblem(null)
    // Keep this callback a plain function. Meta's SDK rejects an async one.
    window.FB?.login(
      (response) => {
        if (!response.authResponse?.code) {
          setProblem(
            (current) => current ?? 'WhatsApp is not connected yet. Try again, and click Finish on the last Meta screen.',
          )
          return
        }
        code.current = response.authResponse.code
        sendWhenComplete()
      },
      {
        config_id: configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      },
    )
  }

  const viaMeta = config?.connect_method === 'meta_signup'
  // Not tied to the saved error text: the health check can clear that.
  const needsPin = viaMeta && !config.registered_at
  const connected = viaMeta && Boolean(config.registered_at)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">Connect with Meta</CardTitle>
        <CardDescription className="text-muted-foreground">
          Log in with the Facebook account that manages your business. Keep your WhatsApp number
          with you, because Meta sends a code to it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button onClick={connect} disabled={!ready || busy}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          {busy ? 'Connecting...' : connected ? 'Connect again' : 'Connect WhatsApp'}
        </Button>

        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}

        {needsPin && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              One step is left.
              {config.last_registration_error && ` Meta said: ${config.last_registration_error}.`} If
              this number already has a WhatsApp PIN, enter it here.
            </p>
            <Label htmlFor="wa-connect-pin">6-digit WhatsApp PIN</Label>
            <div className="flex gap-2">
              <Input
                id="wa-connect-pin"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              />
              <Button
                variant="outline"
                disabled={pin.length !== 6 || busy}
                onClick={() => void send('/api/whatsapp/connect/retry', { pin })}
              >
                Finish setup
              </Button>
            </div>
          </div>
        )}

        {connected && (
          <p className="text-sm text-muted-foreground">
            Last step: add your payment card in Meta, so your messages are not stopped. Meta
            charges you directly for messages.{' '}
            <a
              href="https://business.facebook.com/wa/manage/home/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              Open WhatsApp Manager <ExternalLink className="size-3.5" />
            </a>
          </p>
        )}
      </CardContent>
    </Card>
  )
}
```

- [ ] **Step 4: Run the test again.** Expected: PASS.

- [ ] **Step 5: Use it in `whatsapp-config.tsx`**

Import `ConnectWhatsApp` from `@/components/settings/connect-whatsapp`. With the other state:

```tsx
  const [signup, setSignup] = useState<{ appId: string; configId: string } | null>(null);
  const [ownAppOpen, setOwnAppOpen] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let live = true;
    fetch('/api/whatsapp/connect')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (live) setSignup(data?.enabled ? { appId: data.appId, configId: data.configId } : null);
      })
      .catch(() => {}); // The manual form still works without the button.
    return () => {
      live = false;
    };
  }, [accountId]);
```

Next to `showResetBanner`:

```tsx
  const viaMeta = config?.connect_method === 'meta_signup';
  // Without the button, or for someone already using their own app, nothing changes.
  const showOwnApp = !signup || ownAppOpen || (Boolean(config) && !viaMeta);
```

Directly above `{/* Connection Status */}`:

```tsx
        {signup && (
          <ConnectWhatsApp
            settings={signup}
            config={config}
            onChange={() => accountId && fetchConfig(accountId)}
          />
        )}
```

Then:
1. Wrap the `{/* API Credentials */}` card and the `{/* Webhook URL */}` card together in `{showOwnApp && (<> ... </>)}`.
2. Wrap the `Save Configuration` button in `{showOwnApp && ( ... )}`. Keep `Test API Connection` and `Reset Configuration` always visible.
3. Wrap the inside of the `{/* Setup Instructions Sidebar */}` div in `{showOwnApp && ( ... )}`.
4. Directly above `{/* Action Buttons */}` add:

```tsx
        {signup && !showOwnApp && (
          <Button variant="link" className="px-0" onClick={() => setOwnAppOpen(true)}>
            Use my own Meta app instead
          </Button>
        )}
```

5. In the Registration Status alert, change `Enter (or correct) the 2-step PIN below and click Save Configuration to retry.` so it shows only when `!viaMeta`. When `viaMeta`, show `Enter your PIN in the Connect with Meta box above.`

- [ ] **Step 6: Update the report-only CSP** in `next.config.ts`

```ts
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://connect.facebook.net",
```
```ts
      // Supabase REST + realtime (WSS), and the Meta signup popup's SDK. Our
      // own Graph API calls are still made on the server.
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.facebook.com",
      "frame-src 'self' https://*.facebook.com",
```

- [ ] **Step 7: Check everything.** Run these at the same time: `npx tsc --noEmit`, `npx vitest run src/components/settings src/lib/whatsapp src/app/api/whatsapp`, `npm run lint:ui`. Then run `npm run build`. `lint:ui` already reports drift on main, so compare counts and add none.

- [ ] **Step 8: Commit**

```bash
git add src/components/settings/connect-whatsapp.tsx src/components/settings/connect-whatsapp.test.tsx src/components/settings/whatsapp-config.tsx next.config.ts
git commit -m "WhatsApp: Connect button in Settings, off until switched on"
```

---

### Task 6: Webhook setup and disconnects

**Files:**
- Create: `src/lib/whatsapp/account-update.ts`, `src/lib/whatsapp/account-update.test.ts`
- Modify: `src/app/api/whatsapp/webhook/route.ts`, `src/lib/whatsapp/connection-health.ts`, `src/app/api/whatsapp/health/cron/route.ts`
- Test: `src/app/api/whatsapp/webhook/route.test.ts`

**Interfaces:**
- Produces: `handleAccountUpdate(value: unknown, db: SupabaseClient): Promise<void>`

- [ ] **Step 1: Write the failing test** `account-update.test.ts`

```ts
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
```

- [ ] **Step 2: Add a failing test** to `src/app/api/whatsapp/webhook/route.test.ts` (add `GET` to its import from `./route`, and `vi` from vitest if it is not imported)

```ts
describe("GET /api/whatsapp/webhook: the OZZO app", () => {
  const check = (token: string) =>
    GET(new Request(`http://localhost/api/whatsapp/webhook?hub.mode=subscribe&hub.challenge=42&hub.verify_token=${token}`));

  it("accepts the platform verify token", async () => {
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "ozzo-private-word");
    const res = await check("ozzo-private-word");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("42");
    vi.unstubAllEnvs();
  });
});
```

- [ ] **Step 3: Run both**

Run: `npx vitest run src/lib/whatsapp/account-update.test.ts src/app/api/whatsapp/webhook/route.test.ts`
Expected: the new tests FAIL, the existing ones PASS.

- [ ] **Step 4: Write `account-update.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Meta's account_update webhook. We act on one event: the customer removed
 * OZZO in Meta. Without this their screen would still say "connected".
 *
 * Call only for events signed by the OZZO app.
 */
export async function handleAccountUpdate(value: unknown, db: SupabaseClient): Promise<void> {
  const update = value as { event?: string; waba_info?: { waba_id?: string } } | null
  const wabaId = update?.waba_info?.waba_id
  if (update?.event !== 'PARTNER_REMOVED' || !wabaId) return

  const { error } = await db
    .from('whatsapp_config')
    .update({
      status: 'disconnected',
      registered_at: null,
      subscribed_apps_at: null,
      last_registration_error:
        'OZZO was removed from your WhatsApp account in Meta. Click Connect WhatsApp to connect again.',
      updated_at: new Date().toISOString(),
    })
    .eq('waba_id', wabaId)
    // Someone on their own Meta app does not depend on ours.
    .eq('connect_method', 'meta_signup')
  if (error) console.error('[webhook] could not save PARTNER_REMOVED:', error)
}
```

- [ ] **Step 5: Use it in the webhook route.** Import `handleAccountUpdate`. In `processWebhook`, directly before `const value = change.value as WhatsAppWebhookValue`:

```ts
    if (change.field === 'account_update') {
      // accountId is null only when the OZZO app signed the event.
      if (accountId === null) await handleAccountUpdate(change.value, supabaseAdmin())
      continue
    }
```

In `GET`, directly after the "Missing verification parameters" check:

```ts
    // The OZZO app's own token. It must not depend on any customer's row.
    const platformToken = process.env.META_WEBHOOK_VERIFY_TOKEN
    if (platformToken && verifyToken === platformToken) {
      return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
    }
```

- [ ] **Step 6: Give signup customers the right repair advice.** Add to `CheckConnectionArgs`:

```ts
  /** Connected with the button: the fix is to click it again, not to make a token. */
  viaMetaSignup?: boolean
```

In `checkConnectionHealth`, replace the action pushed in the `!token.isValid` branch with:

```ts
    actions.push(
      args.viaMetaSignup
        ? 'Open Settings → WhatsApp and click Connect WhatsApp again.'
        : 'Generate a new System User token in Meta Business Settings and save it in Settings → WhatsApp. Choose expiry "Never" so this does not recur.',
    )
```

In both expiry branches, replace the `actions.unshift(...)` argument with:

```ts
        args.viaMetaSignup
          ? 'Open Settings → WhatsApp and click Connect again before then.'
          : 'Replace it with a System User token set to never expire, so the connection stops breaking on a timer.',
```

In the cron route, add `connect_method` to the `select` list and pass `viaMetaSignup: config.connect_method === 'meta_signup'` to `checkConnectionHealth`.

- [ ] **Step 7: Run** `npx vitest run src/lib/whatsapp src/app/api/whatsapp` and `npx tsc --noEmit`. Expected: PASS. If a health test checks the old "expires today" sentence, update it to the sentence above.

- [ ] **Step 8: Check that the health check is scheduled.** `/api/whatsapp/health/cron` is not in `vercel.json`. Ask the founder whether an outside scheduler calls it. If nothing does, report that as its own fix.

- [ ] **Step 9: Commit**

```bash
git add src/lib/whatsapp src/app/api/whatsapp
git commit -m "WhatsApp: notice when a customer removes OZZO in Meta"
```

---

### Task 7: Switch on and prove it

- [ ] **Step 1: Full check.** Run `npx vitest run`, `npx tsc --noEmit` and `npm run build`. Push to `main` and tell the founder the commit hash. With no settings added, nothing changes for customers.

- [ ] **Step 2: Settings.** The founder adds these in Vercel (guide, Step 6). Never ask him to send the App Secret.

| Name | Value |
|---|---|
| `META_APP_ID` | OZZO app's id. Check whether it already exists |
| `META_APP_SECRET` | Same app as `META_APP_ID`. The founder pastes it in. See decision 3 |
| `META_SIGNUP_CONFIG_ID` | From guide Step 5 |
| `META_SIGNUP_ACCOUNTS` | OZZO's own test account id |
| `META_WEBHOOK_VERIFY_TOKEN` | Any private word |

- [ ] **Step 3: Before App Review,** in the OZZO test account with a spare number and the founder's own Facebook login, check:
  1. Connect finishes and Settings shows the right number.
  2. An incoming message reaches the Inbox once, not twice.
  3. A reply from OZZO arrives.
  4. A template can be created, and its approval status comes back.
  5. The saved token never expires: `checkConnectionHealth` returns `tokenIsPermanent: true`. If not, the login configuration was made with a 60-day token. Make a new one.
  6. Closing the popup early shows a clear message.
  7. Any customer connected with their own Meta app by then still sends and receives.

- [ ] **Step 4: After approval,** test with one friendly customer whose Facebook login has never had a developer account. This proves the whole point of the project. Add only their account id first.

- [ ] **Step 5: Set `META_SIGNUP_ACCOUNTS` to `*`** and tell the founder it is live for everyone.

---

### Task 8: Privacy page (repo `C:\Wacrm\ozzo-site`)

Meta's reviewers read this page. Today it does not say what OZZO does with Meta data. **Show the founder this wording before pushing: it is a public promise.**

**Files:**
- Modify: `src/app/privacy/page.tsx` (new section directly before `</PolicyPage>`, and `EFFECTIVE_DATE`)

- [ ] **Step 1: Add the section**

```tsx
      <h3 id="whatsapp-data">25. WhatsApp and Meta data</h3>
      <p>
        When an Organisation connects its WhatsApp Business account to {brand.name}, Meta gives us
        the account and phone number identifiers, the business display name, an access token,
        message templates, and the messages sent and received on that number.
      </p>
      <ul>
        <li>
          We use this only to provide the messaging features the Organisation has chosen, such as
          its inbox, templates, campaigns and automatic replies.
        </li>
        <li>The access token is stored encrypted.</li>
        <li>We do not sell this data or use it for advertising.</li>
      </ul>
      <p>
        <strong>To disconnect:</strong> an administrator can open Settings, then WhatsApp, and
        choose Reset Configuration. This deletes the saved access token. The Organisation can also
        remove {brand.name} in its Meta Business settings.
      </p>
      <p>
        <strong>To delete WhatsApp data:</strong> email{" "}
        <a href={`mailto:${contact.email}`}>{contact.email}</a> from the administrator&rsquo;s
        address with the subject &ldquo;Delete my WhatsApp data&rdquo;. We will reply within{" "}
        {GRIEVANCE_OFFICER.responseDays} days and confirm when it is done. If you are a customer of
        an Organisation that uses {brand.name}, please ask that Organisation first.
      </p>
```

- [ ] **Step 2: Set `EFFECTIVE_DATE`** to the day it goes live.
- [ ] **Step 3: Run** `npm run typecheck`, then `npm run build` (this also runs the site's own checks). Expected: both pass.
- [ ] **Step 4: After the founder approves the wording,** commit, push, and check that `https://ozzo.co.in/privacy#whatsapp-data` opens.

```bash
git add src/app/privacy/page.tsx
git commit -m "Privacy policy: WhatsApp and Meta data, and how to delete it"
```

---

## Not in this plan

- Message billing, wallet or margin.
- Replies sent from the phone, old chats and contacts for numbers still on the WhatsApp Business app.
- Connecting from the mobile app.
- More than one WhatsApp number per OZZO account.
