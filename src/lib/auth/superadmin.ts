// ============================================================
// Platform superadmin guard + service-role client.
//
// The superadmin panel deliberately reads across every tenant, which RLS is
// built to prevent. Rather than weakening ~200 policies with `OR
// is_superadmin()`, the panel goes through server routes that:
//   1. verify the caller is a superadmin using their own RLS-scoped session, then
//   2. run the actual read with the service-role key.
//
// The service-role key stays server-side. Every route under /api/admin MUST
// call `requireSuperadmin()` before touching `serviceClient()`.
//
// This module is server-only: it imports the SSR client, which reads
// `next/headers` cookies, so a client import fails at build time.
// ============================================================

import { createClient as createServiceClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient, requestAuthMode } from "@/lib/supabase/server";
import { serviceRoleKey } from "@/lib/supabase/service-role-key";
import { ForbiddenError, UnauthorizedError } from "./account";
import { isFounderEmail } from "./founder";

export { FOUNDER_EMAIL, isFounderEmail } from "./founder";

export interface SuperadminContext {
  userId: string;
  email: string | null;
}

/**
 * Like `requireSuperadmin()`, but additionally requires the caller to be the
 * platform founder. Guards the grant/revoke-superadmin route so no other
 * superadmin (and no compromised superadmin session) can mint new superadmins.
 */
export async function requireFounder(): Promise<SuperadminContext> {
  const ctx = await requireSuperadmin();
  if (!isFounderEmail(ctx.email)) {
    throw new ForbiddenError("Only the platform owner can change superadmin access");
  }
  return ctx;
}

/**
 * Throws `UnauthorizedError` when there is no session, `ForbiddenError` when
 * the caller's profile is not flagged `is_superadmin`.
 */
export async function requireSuperadmin(): Promise<SuperadminContext> {
  const supabase = await createClient();
  const mode = await requestAuthMode();

  // `getUser()` with no argument reads the session out of cookie storage; only
  // `getUser(jwt)` validates a token against /auth/v1/user. The private owner
  // app sends a token and no cookies, so the token must be passed explicitly.
  // A browser request resolves to `cookie` and therefore still passes
  // `undefined`, which is the no-argument behaviour this file had before.
  const {
    data: { user },
  } = await supabase.auth.getUser(
    mode.mode === "bearer" ? mode.token : undefined,
  );

  if (!user) throw new UnauthorizedError("Not signed in");

  // Read through the caller's own client: `profiles_select` always permits a
  // user to read their own row, so no service-role escalation is needed to
  // answer "are you a superadmin".
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_superadmin")
    .eq("user_id", user.id)
    .single();

  if (!profile?.is_superadmin) throw new ForbiddenError("Superadmin only");

  return { userId: user.id, email: user.email ?? null };
}

/**
 * Service-role client. Bypasses RLS entirely — only call it after
 * `requireSuperadmin()` has resolved.
 */
export function serviceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = serviceRoleKey();

  if (!url || !key) {
    throw new Error(
      "Server is missing SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL",
    );
  }

  return createServiceClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
