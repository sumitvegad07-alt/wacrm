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
