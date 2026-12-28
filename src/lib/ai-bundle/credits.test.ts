import { describe, expect, it } from 'vitest';
import { AI_RECORD_TYPES } from './contract';
import {
  CREDIT_WHATS, creditLevel, creditMonths, creditResult, readCreditMonth, recordTypesOf, sumByPerson, toUse, usedAt, usedPercent,
  type CreditNames, type CreditRow, type CreditUseRow, type CreditWhat,
} from './credits';

const NOW = new Date('2027-01-15T06:30:00Z');
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
const row = (o: Partial<CreditRow> = {}): CreditRow => ({
  user_id: 'a', kind: 'photo', state: 'done', reserved_at: '2027-01-10T05:00:00Z', created_at: '2027-01-10T05:00:00Z', ...o,
});
const names: CreditNames = new Map([
  ['a', { name: 'Asha', left: false }],
  ['b', { name: 'Bharat', left: true }],
]);

describe('what counts', () => {
  it.each([
    ['done', 9999, 'charged'],
    ['failed', 1, 'not_charged'],
    ['reserved', 9, 'running'],
    // ai_bundle_figures asks for reserved_at > now() - 10 minutes, so exactly 10 is over.
    ['reserved', 10, 'not_charged'],
    ['reserved', 60, 'not_charged'],
  ] as const)('%s, %i minutes old: %s', (state, age, result) => {
    expect(creditResult({ state, reserved_at: minutesAgo(age) }, NOW)).toBe(result);
  });
});

describe('sumByPerson', () => {
  const rows = [
    row(), row({ kind: 'voice', created_at: '2027-01-12T05:00:00Z', reserved_at: '2027-01-12T05:00:00Z' }),
    row({ state: 'failed', created_at: '2027-01-13T05:00:00Z' }),
    row({ user_id: 'b' }), row({ user_id: 'b' }),
    row({ user_id: 'b', state: 'reserved', created_at: minutesAgo(2), reserved_at: minutesAgo(2) }),
    row({ user_id: 'b', state: 'reserved', created_at: minutesAgo(30), reserved_at: minutesAgo(30) }),
    row({ user_id: 'gone', state: 'failed' }),
  ];
  const people = sumByPerson(rows, '2027-01', names, NOW);

  it('adds photo and voice, and keeps failures apart', () => {
    expect(people).toEqual([
      { id: 'b', name: 'Bharat', left: true, credits: 3, photo: 3, voice: 0, notCharged: 1, lastUsed: minutesAgo(2) },
      { id: 'a', name: 'Asha', left: false, credits: 2, photo: 1, voice: 1, notCharged: 1, lastUsed: '2027-01-13T05:00:00Z' },
      { id: 'gone', name: 'Former employee', left: true, credits: 0, photo: 0, voice: 0, notCharged: 1, lastUsed: '2027-01-10T05:00:00Z' },
    ]);
  });
  it('comes to what the database counts as used', () => {
    const used = rows.filter((r) => r.state === 'done' || (r.state === 'reserved' && Date.parse(r.reserved_at) > NOW.getTime() - 600_000)).length;
    expect(people.reduce((sum, p) => sum + p.credits, 0)).toBe(used);
  });
  it('nothing used is an empty list', () => expect(sumByPerson([], '2027-01', names, NOW)).toEqual([]));
});

describe('months are India months', () => {
  it('turns at midnight in India, 18:30 UTC', () => {
    expect(creditMonths(new Date('2027-01-31T18:29:59Z'))).toEqual(['2027-01', '2026-12']);
    expect(creditMonths(new Date('2027-01-31T18:30:00Z'))).toEqual(['2027-02', '2027-01', '2026-12']);
  });
  it('takes this month and earlier ones only', () => {
    expect(readCreditMonth(null, NOW)).toBe('2027-01');
    expect(readCreditMonth('2026-12', NOW)).toBe('2026-12');
    for (const bad of ['2027-02', '2026-11', '2027-13', '', 'x']) expect(readCreditMonth(bad, NOW)).toBeNull();
  });
  it('shows the moment that lies in the month of the row', () => {
    const first = '2027-01-31T18:29:00Z';
    const retry = '2027-01-31T18:31:00Z';
    // Failed on 31 January, tried again on 1 February: counted in February.
    expect(usedAt({ created_at: first, reserved_at: retry }, '2027-02')).toBe(retry);
    // Charged in January, only looked at again in February.
    expect(usedAt({ created_at: first, reserved_at: retry }, '2027-01')).toBe(first);
  });
});

describe('single uses', () => {
  const use: CreditUseRow = { ...row({ state: 'failed' }), request_id: 'r', month: '2027-01-01', record_type: 'expenses' };
  it('has nothing more than the page shows', () => {
    const secret = { ...use, cost_paise: 12.5, model: 'x', input_tokens: 9, error_code: 'unreadable', strong: true };
    expect(toUse(secret, names, NOW)).toEqual({ id: 'r', at: use.created_at, name: 'Asha', what: 'expense', kind: 'photo', result: 'not_charged' });
  });
  it('every kind of record has one name on the screen, and a filter finds it', () => {
    const found = (Object.keys(CREDIT_WHATS) as CreditWhat[]).flatMap(recordTypesOf);
    expect(found.sort()).toEqual([...AI_RECORD_TYPES].sort());
    expect(recordTypesOf('expense').sort()).toEqual(['expense', 'expenses']);
  });
});

describe('warnings', () => {
  const usage = (used: number, limit: number) => ({ used, limit, remaining: Math.max(0, limit - used), resetsOn: '2027-02-01' });
  it.each([
    [0, 150, 'fine', 0], [119, 150, 'fine', 79], [120, 150, 'low', 80], [999, 1000, 'low', 99],
    [150, 150, 'finished', 100], [160, 150, 'finished', 100], [0, 0, 'finished', 100],
  ] as const)('%i of %i is %s', (used, limit, level, percent) => {
    expect(creditLevel(usage(used, limit))).toBe(level);
    expect(usedPercent(usage(used, limit))).toBe(percent);
  });
});
