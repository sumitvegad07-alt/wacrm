// The database side of AI credits on the Subscription page. Server only.
//
// The usage tables are closed to browsers, so they are read with the service key. That key
// sees every company, so nothing here takes a company from the request: the account always
// comes from the signed-in person, and every read of a bundle table is held to it.

import { PAGE, fetchAllRows } from '@/lib/supabase/fetch-all-rows';
import { serviceClient } from '@/lib/auth/superadmin';
import { DEFAULT_ACCOUNT_TIMEZONE, accountTimezone } from '@/lib/dashboard/date-utils';
import { SEAT_FREEING_STATUSES } from '@/lib/billing/seats';
import { identifyCaller, type Caller } from './caller';
import type { AiKind, AiUsage } from './contract';
import {
  CREDIT_ROW_COLUMNS, CREDIT_USE_COLUMNS, holdStart, recordTypesOf,
  type CreditNames, type CreditResult, type CreditRow, type CreditsError, type CreditsResponse,
  type CreditUsesResponse, type CreditUseRow, type CreditWhat,
} from './credits';
import { status } from './database';
import { BUDGET, withDeadline } from './deadline';
import { logCode } from './http';
import { AI_ERROR_MESSAGES } from './messages';

/** The right that opens /subscription. Owners and admins hold every right. */
const PAGE_RIGHT = 'billing';
/** The most single uses one request can return. */
export const MAX_PAGE_SIZE = PAGE;
/** People looked up in one request; the ids travel in the address. */
const NAMES_AT_ONCE = 100;
/** A guard, not a limit: 6,000 people using all of 150 credits come to 900,000. */
const MAX_MONTH_ROWS = 1_000_000;

type Signed = Extract<Caller, { ok: true }>;

export function sendCredits(body: CreditsResponse | CreditUsesResponse | CreditsError, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const badCredits = (message: string) => sendCredits({ ok: false, message }, 400);

/** Runs `work` for a person who may open the Subscription page of a company that has the
 *  bundle. Everybody else is answered here, before the service key is touched. */
export async function withCredits(work: (caller: Signed, usage: AiUsage) => Promise<Response>): Promise<Response> {
  let enabled = false;
  try {
    const until = Date.now() + BUDGET.reserve;
    const caller = await withDeadline(identifyCaller(), until);
    if (!caller.ok) return sendCredits({ ok: false, message: AI_ERROR_MESSAGES[caller.code] }, caller.code === 'unauthorized' ? 401 : 403);

    const right = await withDeadline(
      caller.client.rpc('has_permission', { p_user_id: caller.userId, p_account_id: caller.accountId, p_key: PAGE_RIGHT }),
      until,
    );
    if (right.error) throw new Error('has_permission');
    if (right.data !== true) return sendCredits({ ok: false, message: 'Only an admin of your company can see this.' }, 403);

    // The function the phone asks, so both show the same numbers.
    const bundle = await withDeadline(status(caller.client), until);
    if (!bundle.enabled) return sendCredits({ ok: true, enabled: false });
    enabled = true;
    return await withDeadline(work(caller, bundle.usage), Date.now() + BUDGET.models - BUDGET.reserve);
  } catch {
    logCode('-', 'credits_failed');
    const message = 'The AI credits could not be loaded. Please try again.';
    return sendCredits(enabled ? { ok: false, message, enabled } : { ok: false, message }, 503);
  }
}

/** Every row of one company's month, past the 1,000 that one request returns. */
export async function readMonth(accountId: string, month: string): Promise<CreditRow[]> {
  const admin = serviceClient();
  const { rows, error, truncated } = await fetchAllRows<CreditRow>(
    (from, to) =>
      admin
        .from('ai_bundle_usage')
        .select(CREDIT_ROW_COLUMNS)
        .eq('account_id', accountId)
        .eq('month', `${month}-01`)
        .order('created_at', { ascending: true })
        .order('request_id', { ascending: true })
        .range(from, to),
    { max: MAX_MONTH_ROWS },
  );
  if (error || truncated) throw new Error('usage');
  return rows;
}

/** Extra credits bought for the month. */
export async function readExtra(accountId: string, month: string): Promise<number> {
  const admin = serviceClient();
  const { rows, error } = await fetchAllRows<{ entries: number }>((from, to) =>
    admin
      .from('ai_bundle_packs')
      .select('entries')
      .eq('account_id', accountId)
      .eq('month', `${month}-01`)
      .order('id', { ascending: true })
      .range(from, to),
  );
  if (error) throw new Error('packs');
  return rows.reduce((sum, pack) => sum + pack.entries, 0);
}

export interface UsesFilter {
  users: string[];
  whats: CreditWhat[];
  kinds: AiKind[];
  results: CreditResult[];
}

export async function readUses(
  accountId: string, month: string, filter: UsesFilter, page: number, size: number, now: Date,
): Promise<{ rows: CreditUseRow[]; total: number }> {
  let query = serviceClient()
    .from('ai_bundle_usage')
    .select(CREDIT_USE_COLUMNS, { count: 'exact' })
    .eq('account_id', accountId)
    .eq('month', `${month}-01`);
  if (filter.users.length) query = query.in('user_id', filter.users);
  if (filter.whats.length) query = query.in('record_type', filter.whats.flatMap(recordTypesOf));
  if (filter.kinds.length) query = query.in('kind', filter.kinds);
  if (filter.results.length) {
    // The same split as creditResult(), said to the database.
    const since = `"${holdStart(now)}"`;
    const said: Record<CreditResult, string> = {
      charged: 'state.eq.done',
      running: `and(state.eq.reserved,reserved_at.gt.${since})`,
      not_charged: `state.eq.failed,and(state.eq.reserved,reserved_at.lte.${since})`,
    };
    query = query.or(filter.results.map((result) => said[result]).join(','));
  }
  const from = (page - 1) * size;
  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .order('request_id', { ascending: true })
    .range(from, from + size - 1);
  // A page past the end is an empty page, not a failure.
  if (error && error.code !== 'PGRST103') throw new Error('uses');
  return { rows: (data ?? []) as unknown as CreditUseRow[], total: count ?? 0 };
}

/**
 * Names for people who used credits of this company, whether or not they are still in it.
 * Removing a person moves their profile to an account of their own, so the lookup goes by
 * person and not by company. Their name is all that is taken from there.
 */
export async function readNames(accountId: string, userIds: string[]): Promise<CreditNames> {
  const names: CreditNames = new Map();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return names;
  const admin = serviceClient();
  const chunks = Array.from({ length: Math.ceil(ids.length / NAMES_AT_ONCE) }, (_, i) => ids.slice(i * NAMES_AT_ONCE, (i + 1) * NAMES_AT_ONCE));
  const answers = await Promise.all(
    chunks.map((chunk) => admin.from('profiles').select('user_id, account_id, full_name, email, status').in('user_id', chunk)),
  );
  for (const { data, error } of answers) {
    if (error) throw new Error('names');
    for (const p of (data ?? []) as { user_id: string; account_id: string | null; full_name: string | null; email: string | null; status: string | null }[]) {
      const here = p.account_id === accountId;
      const left = !here || (SEAT_FREEING_STATUSES as readonly string[]).includes(p.status ?? 'active');
      const name = p.full_name?.trim() || (here && p.email) || (left ? 'Former employee' : 'No name');
      names.set(p.user_id, { name, left });
    }
  }
  return names;
}

/** The company's time zone, or India's when it is missing or not a real one. */
export async function readTimezone(caller: Signed): Promise<string> {
  const { data, error } = await caller.client.from('accounts').select('settings').eq('id', caller.accountId).maybeSingle();
  if (error) throw new Error('settings');
  const zone = accountTimezone((data as { settings?: unknown } | null)?.settings);
  try {
    new Intl.DateTimeFormat('en-IN', { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_ACCOUNT_TIMEZONE;
  }
}
