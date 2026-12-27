// Who is asking. getCurrentAccount() calls getUser() without a token, which only
// reads cookies, and the phone has none. As requireSuperadmin() explains, the phone's
// token has to be handed over by hand; a browser request still passes undefined.

import type { SupabaseClient } from '@supabase/supabase-js';
import { isUndefinedColumn } from '@/lib/auth/account-select';
import { isLockedOut, type AccountAccessState } from '@/lib/billing/access';
import { createClient, requestAuthMode } from '@/lib/supabase/server';

export type Caller =
  | { ok: true; client: SupabaseClient; userId: string; accountId: string }
  | { ok: false; code: 'unauthorized' | 'no_right' | 'account_locked' };

const ACCOUNT_COLUMNS = 'subscription_status, subscription_expires_at, deleted_at';

export async function identifyCaller(now: Date = new Date()): Promise<Caller> {
  const mode = await requestAuthMode();
  if (mode.mode === 'none') return { ok: false, code: 'unauthorized' };
  const client = await createClient();

  const { data, error } = await client.auth.getUser(mode.mode === 'bearer' ? mode.token : undefined);
  if (error && (error.status === undefined || error.status === 0 || error.status >= 500) && error.name !== 'AuthSessionMissingError') {
    // The sign-in service did not answer. That is not a reason to sign the person out.
    throw new Error('auth service');
  }
  const user = data.user;
  if (error || !user) return { ok: false, code: 'unauthorized' };

  const profile = await client.from('profiles').select('account_id, status').eq('user_id', user.id).maybeSingle();
  if (profile.error) throw new Error('profile');
  const { account_id: accountId, status } = (profile.data ?? {}) as { account_id?: string | null; status?: string | null };
  // Rows from before the column existed have no status and are active.
  if (!accountId || (status ?? 'active') !== 'active') return { ok: false, code: 'no_right' };

  const read = (columns: string) => client.from('accounts').select(columns).eq('id', accountId).maybeSingle();
  let account = await read(`${ACCOUNT_COLUMNS}, extended_until`);
  if (isUndefinedColumn(account.error)) account = await read(ACCOUNT_COLUMNS);
  if (account.error) throw new Error('account');
  const state = account.data as AccountAccessState | null;
  if (!state) return { ok: false, code: 'no_right' };
  if (state.deleted_at || isLockedOut(state, now)) return { ok: false, code: 'account_locked' };

  return { ok: true, client, userId: user.id, accountId };
}
