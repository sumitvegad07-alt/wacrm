import { decrypt } from './encryption'
import { matchesSignature, verifyMetaWebhookSignature } from './webhook-signature'
import { isTemplateWebhookField } from './template-webhook'

/**
 * Decides who signed a WhatsApp webhook and what they may speak for.
 *
 * Meta signs with the secret of the Meta app that delivers the event. Clients
 * can bring their own Meta app, so there are two kinds of signer:
 *
 *   - the platform app (META_APP_SECRET): trusted for every account;
 *   - a client's own app (whatsapp_config.app_secret): trusted ONLY for that
 *     client's number and WhatsApp account. The client knows this secret, so
 *     without the limit they could sign fake messages into another client's
 *     inbox. Events that are not theirs are dropped.
 */

export interface SecretConfigRow {
  account_id: string
  phone_number_id: string
  waba_id: string | null
  app_secret: string | null
}

export interface WebhookChange {
  field: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value: any
}

export interface VerifiedChange {
  change: WebhookChange
  /** Account the event is limited to. Null = signed by the platform app. */
  accountId: string | null
}

export type WebhookVerdict =
  | { ok: true; changes: VerifiedChange[] }
  | { ok: false; status: 400 | 401 }

/** Must throw on a database error: that has to become a 5xx so Meta retries. */
export type FindSecretConfigs = (ids: {
  phoneNumberIds: string[]
  wabaIds: string[]
}) => Promise<SecretConfigRow[]>

/** Meta app secrets are 32 hex characters; catches a pasted token or App ID. */
export function isValidAppSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/i.test(value)
}

interface ParsedChange {
  change: WebhookChange
  wabaId: string | null
  phoneNumberId: string | null
}

const asId = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** Reads untrusted JSON, so every level is checked. Null = not JSON at all. */
function parseChanges(rawBody: string): ParsedChange[] | null {
  let body: { entry?: unknown } | null
  try {
    body = JSON.parse(rawBody)
  } catch {
    return null
  }
  if (!Array.isArray(body?.entry)) return []
  return body.entry.flatMap((entry) => {
    if (!Array.isArray(entry?.changes)) return []
    return (entry.changes as Array<WebhookChange | null>).flatMap((change) =>
      change?.value && typeof change.field === 'string'
        ? [
            {
              change,
              wabaId: asId(entry.id),
              phoneNumberId: asId(change.value.metadata?.phone_number_id),
            },
          ]
        : [],
    )
  })
}

function ownsChange(config: SecretConfigRow, item: ParsedChange): boolean {
  // Template events carry no number, so the WhatsApp account id decides.
  // Everything else must name the client's own number.
  return isTemplateWebhookField(item.change.field)
    ? item.wabaId !== null && item.wabaId === config.waba_id
    : item.phoneNumberId !== null && item.phoneNumberId === config.phone_number_id
}

function signedBy(config: SecretConfigRow, rawBody: string, signature: string): boolean {
  if (!config.app_secret) return false
  try {
    return matchesSignature(rawBody, signature, decrypt(config.app_secret))
  } catch {
    console.error('[webhook] stored app secret is unreadable for account', config.account_id)
    return false
  }
}

export async function verifyWebhook(
  rawBody: string,
  signature: string | null,
  findConfigs: FindSecretConfigs,
): Promise<WebhookVerdict> {
  if (!signature?.startsWith('sha256=')) return { ok: false, status: 401 }

  const parsed = parseChanges(rawBody)

  if (process.env.META_APP_SECRET && verifyMetaWebhookSignature(rawBody, signature)) {
    if (!parsed) return { ok: false, status: 400 }
    return { ok: true, changes: parsed.map(({ change }) => ({ change, accountId: null })) }
  }

  if (!parsed?.length) return { ok: false, status: 401 }

  const unique = (ids: Array<string | null>) => [
    ...new Set(ids.filter((id): id is string => id !== null)),
  ]
  const configs = await findConfigs({
    phoneNumberIds: unique(parsed.map((p) => p.phoneNumberId)),
    wabaIds: unique(parsed.map((p) => p.wabaId)),
  })
  const signers = configs.filter((c) => signedBy(c, rawBody, signature))
  if (signers.length === 0) return { ok: false, status: 401 }

  return {
    ok: true,
    changes: parsed.flatMap((item) =>
      signers
        .filter((c) => ownsChange(c, item))
        .map((c) => ({ change: item.change, accountId: c.account_id })),
    ),
  }
}
