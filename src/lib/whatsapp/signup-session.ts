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
