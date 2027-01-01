// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  signup: { enabled: false } as Record<string, unknown>,
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/shared', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/hooks/use-auth', () => {
  const auth = { user: { id: 'u1' }, accountId: 'acct-a', loading: false, profileLoading: false }
  return { useAuth: () => auth }
})
vi.mock('@/lib/supabase/client', () => {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: h.row, error: null }) }
  const client = { from: () => q }
  return { createClient: () => client }
})

import { WhatsAppConfig } from './whatsapp-config'

const manualRow = { phone_number_id: '5001', waba_id: '9001', connect_method: 'manual', registered_at: '2026-08-01' }

beforeEach(() => {
  h.row = null
  h.signup = { enabled: false }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url === '/api/whatsapp/connect' ? h.signup : { connected: true }),
    })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const button = (name: string) => screen.queryByRole('button', { name })

describe('WhatsApp settings screen', () => {
  it.each([['no connection yet', null], ['a typed-in connection', manualRow]])(
    'looks the same as before when the button is switched off: %s',
    async (_label, row) => {
      h.row = row
      render(<WhatsAppConfig />)
      await screen.findByRole('button', { name: 'Save Configuration' })
      await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/whatsapp/connect'))
      expect(screen.queryByText('Connect with Meta')).toBeNull()
      expect(button('Use my own Meta app instead')).toBeNull()
      expect(screen.getByText('Setup Instructions')).toBeTruthy()
    },
  )

  it('shows only the button to a new customer when it is switched on', async () => {
    h.signup = { enabled: true, appId: '1', configId: '2' }
    render(<WhatsAppConfig />)
    expect(await screen.findByText('Connect with Meta')).toBeTruthy()
    expect(button('Save Configuration')).toBeNull()
    expect(button('Use my own Meta app instead')).toBeTruthy()
  })

  it('keeps the form for a customer already using their own Meta app', async () => {
    h.row = manualRow
    h.signup = { enabled: true, appId: '1', configId: '2' }
    render(<WhatsAppConfig />)
    expect(await screen.findByText('Connect with Meta')).toBeTruthy()
    expect(button('Save Configuration')).toBeTruthy()
  })
})
