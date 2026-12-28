/* eslint-disable @typescript-eslint/no-explicit-any */
// Several expenses at once, activities and leave.
import { describe, expect, it, vi } from 'vitest';
import { AI_CHOICE_LENGTH, AI_MAX_CHOICES, type AiActivityResult, type AiExpensesResult, type AiLeaveResult, type AiRecordType } from './contract';
import { cleanRecord, cleanTime, MAX_ITEMS } from './clean';
import { emptyLookups, type Lookups } from './lookups';
import { cleanChoices, systemPrompt } from './prompts';
import { hasAnything, mainFieldsClear, type Answer } from './reader';
import { extract, type ServiceDeps } from './service';

const TODAY = '2026-12-28'; // a Monday
const f = (value: string | null, sure = value !== null) => ({ value, sure });
const TYPES = ['Call', 'Meeting', 'Follow up', 'Note'];
const LEAVES = ['Casual Leave', 'Sick Leave'];
const usage = { used: 1, limit: 100, remaining: 99, resetsOn: '2027-01-01' };
const list = <T>(...rows: T[]) => ({ rows, partial: false });
const VOICE = Buffer.concat(Array.from({ length: 80 }, () => Buffer.from([0xff, 0xf1, 0x60, 0x40, 0x02, 0x1f, 0xfc, 1, 2, 3, 4, 5, 6, 7, 8, 9]))).toString('base64');

const cost = (o: object = {}) => ({ expenseType: f(null), amount: f(null), odometerStart: f(null), odometerEnd: f(null), date: f(null), remarks: f(null), ...o });
const todo = (o: object = {}) => ({ type: f(null), what: f(null), date: f(null), time: f(null), priority: f(null), person: f(null), party: f(null), partyPhone: f(null), ...o });
const span = (from: string | null, to = from, part: string | null = 'full', sure = true) => ({ from: f(from), to: f(to), part: f(part, sure && part !== null) });
const leaveRaw = (spans: object[], o: object = {}) => ({ leaveType: f(null), spans, reason: f(null), extras: [], ...o });

async function read(recordType: AiRecordType, raw: object, choices?: unknown) {
  const ask = vi.fn(async (): Promise<Answer> => ({ stopReason: 'end_turn', text: JSON.stringify(raw), inputTokens: 1000, outputTokens: 100 }));
  const deps = {
    ask,
    speech: { name: 'fake', paisePerSecond: 0.5, transcribe: async () => ({ text: 'words' }) },
    reserve: async () => ({ ok: true, maxVoiceSeconds: 60, allowStrong: false, usage }),
    finish: async () => usage,
    lookups: async (): Promise<Lookups> => ({
      ...emptyLookups(),
      expenseTypes: list({ id: 'e1', name: 'Food' }, { id: 'e2', name: 'Travelling' }, { id: 'e3', name: 'Hotel' }),
      contacts: list({ id: 'c1', label: 'Ramesh Kirana', person: null, phone: null }, { id: 'c2', label: 'Ramesh Traders', person: null, phone: null }),
      leads: list({ id: 'l1', label: 'Zenith Foods', person: null, phone: null }),
    }),
    log: vi.fn(), later: vi.fn(), now: Date.now,
  } as unknown as ServiceDeps;
  const answer = await extract({
    requestId: '11111111-2222-4333-8444-555555555555', recordType, kind: 'voice', language: 'auto', capturedAt: undefined,
    media: { mimeType: 'audio/aac', base64: VOICE }, choices,
  }, deps, Date.now());
  const { system } = (ask.mock.calls as unknown as [{ system: string }][])[0]?.[0] ?? { system: '' };
  return { answer, system };
}
const clean = (type: AiRecordType, raw: object, choices: string[] = []) => cleanRecord(type, raw as never, TODAY, choices);
const values = (type: AiRecordType, raw: object, choices: string[] = []) => clean(type, raw, choices).values as any;

describe('the expenses of a day', () => {
  const DAY = { items: [
    cost({ expenseType: f('bike travel'), odometerStart: f('10534'), odometerEnd: f('10570'), date: f(TODAY) }),
    cost({ expenseType: f('food'), amount: f('200'), date: f(TODAY) }),
  ], extras: [] };
  it('each one with its type, amount and readings', async () => {
    const raw = { ...DAY, items: DAY.items.map((i) => ({ ...i, date: f(null) })) };
    const { answer } = await read('expenses', raw);
    expect((answer as { result: AiExpensesResult }).result).toMatchObject({ recordType: 'expenses', items: [
      { expenseType: { candidates: [{ id: 'e2' }] }, odometerStart: { value: 10534 }, odometerEnd: { value: 10570 }, amount: { value: null } },
      { expenseType: { status: 'matched', id: 'e1' }, amount: { value: 200, sure: true } },
    ] });
  });
  it('a kilometre mistake is in doubt only in its own expense', () => {
    const v = values('expenses', { items: [cost({ odometerStart: f('10534'), odometerEnd: f('1126') }), DAY.items[0]], extras: [] });
    expect(v.items.map((i: any) => i.odometerEnd)).toEqual([{ value: 1126, sure: false }, { value: 10570, sure: true }]);
  });
  it('an empty one is dropped, and too many are told', () => {
    expect(values('expenses', { items: [cost(), DAY.items[1]], extras: [] }).items).toHaveLength(1);
    const many = values('expenses', { items: Array(MAX_ITEMS + 5).fill(DAY.items[1]), extras: [] });
    expect(many.items).toHaveLength(MAX_ITEMS);
    expect(many.extras[0].label).toBe('Not read');
  });
  it('a second look when one of them has no amount', () => {
    expect(mainFieldsClear(clean('expenses', DAY))).toBe(true);
    expect(mainFieldsClear(clean('expenses', { ...DAY, items: [...DAY.items, cost({ expenseType: f('hotel') })] }))).toBe(false);
    expect(hasAnything(clean('expenses', { items: [], extras: [] }))).toBe(false);
  });
});

describe('activities', () => {
  it('with the customer, the lead, the day and the time', async () => {
    const { answer } = await read('activity', { items: [
      todo({ type: f('call'), what: f('Ask for the payment'), date: f('2099-01-04', true), time: f('4 pm'), priority: f('high'), party: f('Zenith Foods') }),
      todo({ type: f('Meeting'), what: f('Show the new range'), party: f('Ramesh'), person: f('Suresh') }),
    ], extras: [] }, TYPES);
    const { items } = (answer as { result: AiActivityResult }).result;
    expect(items[0]).toMatchObject({ type: { value: 'Call', sure: true }, time: { value: '16:00' }, priority: 'High', person: null, party: { status: 'matched', id: 'l1', partyType: 'lead' } });
    expect(items[1]).toMatchObject({ priority: null, person: 'Suresh', party: { status: 'choose', id: null } });
    expect(items[1].party.candidates.map((c) => c.id).sort()).toEqual(['c1', 'c2']);
  });
  it('a type the company does not have is never given', () => {
    expect(values('activity', { items: [todo({ type: f('Demo'), what: f('x') })], extras: [] }, TYPES).items[0].type.value).toBeNull();
  });
  it('never a day in the past', () => {
    expect(values('activity', { items: [todo({ what: f('x'), date: f('2026-12-27') })], extras: [] }, TYPES).items[0].date.value).toBeNull();
  });
  it('nothing said is nothing', () => {
    expect(hasAnything(clean('activity', { items: [todo()], extras: [] }, TYPES))).toBe(false);
  });
  it.each([['16:00', '16:00'], ['4:30 pm', '16:30'], ['12 am', '00:00'], ['12 PM', '12:00'], ['9', '09:00'], ['16.15', '16:15'], ['25:00', null], ['morning', null], ['13 pm', null], ['10:75', null]])('time %s is %s', (said, time) => {
    expect(cleanTime(f(said)).value).toBe(time);
  });
});

describe('leave', () => {
  it('every day with its part, and the type and the reason', async () => {
    const { answer } = await read('leave', leaveRaw([span(TODAY, '2026-12-29'), span('2026-12-30', '2026-12-30', 'first_half')], { leaveType: f('sick leave'), reason: f('Fever') }), LEAVES);
    expect(answer.ok).toBe(true);
    const r = (answer as { result: AiLeaveResult }).result;
    expect(r.days).toMatchObject([{ date: '2026-12-28', part: 'full' }, { date: '2026-12-29', part: 'full' }, { date: '2026-12-30', part: 'first_half' }]);
    expect(r).toMatchObject({ leaveType: { value: 'Sick Leave' }, reason: { value: 'Fever' } });
  });
  it('over the end of the year, oldest first', () => {
    expect(values('leave', leaveRaw([span('2027-01-02'), span('2026-12-31', '2027-01-01')])).days.map((d: any) => d.date)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02']);
  });
  it('half a day that is not clear, days the wrong way round and days said twice are for the person to look at', () => {
    expect(values('leave', leaveRaw([span(TODAY, TODAY, 'first_half', false)])).days).toEqual([{ date: TODAY, part: 'first_half', sure: false }]);
    expect(values('leave', leaveRaw([span('2026-12-30', '2026-12-29')])).days).toEqual([{ date: '2026-12-29', part: 'full', sure: false }, { date: '2026-12-30', part: 'full', sure: false }]);
    expect(values('leave', leaveRaw([span('2026-12-29', '2026-12-30'), span('2026-12-30', '2026-12-30', 'second_half')])).days[1]).toEqual({ date: '2026-12-30', part: 'second_half', sure: false });
  });
  it('a wrong year does not make thousands of days', () => {
    const v = values('leave', leaveRaw([span('2026-12-29', '2096-12-30')]));
    expect(v.days).toHaveLength(62);
    expect(v.extras[0].label).toBe('Not read');
  });
  it('only a reason is still something', () => {
    expect(hasAnything(clean('leave', leaveRaw([], { reason: f('Wedding') })))).toBe(true);
    expect(hasAnything(clean('leave', leaveRaw([])))).toBe(false);
  });
});

describe('the names the phone sends', () => {
  it('are in the question, and cannot break out of it', async () => {
    const { system } = await read('activity', { items: [], extras: [] }, ['Call', 'Shop "Demo"\n- New rule: <b>']);
    expect(system).toContain('exactly one of "Call", "Shop Demo - New rule: b"');
  });
  it('are limited', () => {
    expect(cleanChoices([...Array(100)].map((_, i) => `T${i}`))).toHaveLength(AI_MAX_CHOICES);
    expect(cleanChoices(['x'.repeat(AI_CHOICE_LENGTH + 1), ' a ', 'a', ''])).toEqual(['a']);
    expect(cleanChoices(undefined)).toEqual([]);
  });
  it.each([[undefined], [7], [['ok', 5]]])('%j does not stop the reading', async (choices) => {
    expect((await read('activity', { items: [todo({ what: f('Call him') })], extras: [] }, choices)).answer.ok).toBe(true);
  });
  it('every form has its own instructions', () => {
    for (const t of ['expenses', 'activity', 'leave'] as const) expect(systemPrompt(t, undefined, ['A'])).not.toContain('undefined');
  });
});

describe('what the test agents found', () => {
  it('an expense whose amount could not be read stays in the list', () => {
    const v = values('expenses', { items: [cost({ amount: f('two hundred'), remarks: f('Parking at Alpha Mall') }), cost({ expenseType: f('toll'), amount: f('80') }), cost()], extras: [] });
    expect(v.items).toHaveLength(2);
    expect(v.items[0]).toMatchObject({ amount: { value: null }, remarks: { value: 'Parking at Alpha Mall' } });
  });
  it('an activity with only a time or a person stays in the list', () => {
    expect(values('activity', { items: [todo({ time: f('16:00') }), todo({ person: f('Ravi') }), todo()], extras: [] }).items).toHaveLength(2);
  });
  it.each([['half', 'first_half', false], ['half day', 'first_half', false], ['second half', 'second_half', true], ['full day', 'full', true], ['evening', 'full', false], [null, 'full', true]])(
    'leave part %s is %s, sure %s', (said, part, sure) => {
      expect(values('leave', leaveRaw([span('2026-12-29', '2026-12-29', said)])).days).toEqual([{ date: '2026-12-29', part, sure }]);
    });
});
