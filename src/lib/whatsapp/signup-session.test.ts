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
