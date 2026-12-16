import { createServerClient } from '@supabase/ssr'
import { createClient as createTokenClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cookies, headers } from 'next/headers'
import { chooseAuthMode, type AuthMode } from '@/lib/auth/auth-mode'

/**
 * Which credential identifies this request: a browser cookie, or the private
 * owner app's bearer token.
 *
 * Exported so a guard can hand the SAME token to `auth.getUser(token)`.
 * `getUser()` with no argument reads the session out of cookie storage, which a
 * phone request does not have — only `getUser(jwt)` validates a token against
 * /auth/v1/user. See src/lib/auth/superadmin.ts.
 */
export async function requestAuthMode(): Promise<AuthMode> {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()])
  return chooseAuthMode(
    cookieStore.getAll().map((c) => c.name),
    headerList.get('authorization'),
  )
}

export async function createClient(): Promise<SupabaseClient> {
  const mode = await requestAuthMode()

  // The private owner app (Android) calls these same routes with a Supabase
  // access token. RLS still applies — the token is the user's own — and the
  // service-role key is not involved here at all.
  //
  // A cookie always wins, so every website request takes the branch below
  // exactly as it did before this existed.
  if (mode.mode === 'bearer') {
    return createTokenClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${mode.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    )
  }

  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  )
}
