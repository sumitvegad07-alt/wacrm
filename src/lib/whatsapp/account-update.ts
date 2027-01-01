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
