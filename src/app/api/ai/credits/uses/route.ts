// GET /api/ai/credits/uses?month=&page=&size=&user=&what=&kind=&result=: the single uses
// of one month, newest first, one page at a time. The last four can be given many times.

import { isUuid } from '@/lib/admin/ai-bundle';
import { AI_KINDS } from '@/lib/ai-bundle/contract';
import { CREDIT_RESULTS, CREDIT_WHATS, readCreditMonth, toUse, type CreditResult, type CreditWhat } from '@/lib/ai-bundle/credits';
import { MAX_PAGE_SIZE, badCredits, readNames, readUses, sendCredits, withCredits } from '@/lib/ai-bundle/credits-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_USERS = 100;

export async function GET(request: Request): Promise<Response> {
  return withCredits(async ({ accountId }) => {
    const now = new Date();
    const asked = new URL(request.url).searchParams;
    const month = readCreditMonth(asked.get('month'), now);
    if (!month) return badCredits('Choose this month or an earlier one.');

    const page = whole(asked.get('page') ?? '1', 1_000_000);
    const size = whole(asked.get('size') ?? '20', MAX_PAGE_SIZE);
    const users = asked.getAll('user');
    const whats = known(asked.getAll('what'), Object.keys(CREDIT_WHATS) as CreditWhat[]);
    const kinds = known(asked.getAll('kind'), AI_KINDS);
    const results = known(asked.getAll('result'), Object.keys(CREDIT_RESULTS) as CreditResult[]);
    // A filter that is not understood is refused. Dropping it would show every row under
    // a filter that says otherwise.
    if (!page || !size || !whats || !kinds || !results || users.length > MAX_USERS || !users.every(isUuid)) {
      return badCredits('This filter does not work. Please clear it and try again.');
    }

    const { rows, total } = await readUses(accountId, month, { users, whats, kinds, results }, page, size, now);
    const names = await readNames(accountId, rows.map((row) => row.user_id));
    return sendCredits({ ok: true, total, uses: rows.map((row) => toUse(row, names, now)) });
  });
}

function whole(raw: string, max: number): number | null {
  const n = /^\d{1,7}$/.test(raw) ? Number(raw) : 0;
  return n >= 1 && n <= max ? n : null;
}

function known<T extends string>(raw: string[], allowed: readonly T[]): T[] | null {
  return raw.every((value) => (allowed as readonly string[]).includes(value)) ? (raw as T[]) : null;
}
