// GET /api/ai/credits?month=2026-12: the AI credits of the signed-in admin's own company.
// What is left is always about this month; the people are those of the month asked for.

import { creditMonths, readCreditMonth, sumByPerson } from '@/lib/ai-bundle/credits';
import { badCredits, readExtra, readMonth, readNames, readTimezone, sendCredits, withCredits } from '@/lib/ai-bundle/credits-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  return withCredits(async ({ accountId, ...caller }, usage) => {
    const now = new Date();
    const months = creditMonths(now);
    const month = readCreditMonth(new URL(request.url).searchParams.get('month'), now);
    if (!month) return badCredits('Choose this month or an earlier one.');

    const [rows, extra, timezone] = await Promise.all([
      readMonth(accountId, month),
      readExtra(accountId, months[0]),
      readTimezone({ accountId, ...caller }),
    ]);
    const names = await readNames(accountId, rows.map((row) => row.user_id));
    return sendCredits({
      ok: true, enabled: true, month, months, timezone,
      summary: { ...usage, extra },
      people: sumByPerson(rows, month, names, now),
    });
  });
}
