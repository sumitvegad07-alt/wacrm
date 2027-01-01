'use client'

import { useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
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
