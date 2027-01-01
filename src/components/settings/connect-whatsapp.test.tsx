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
