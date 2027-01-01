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
