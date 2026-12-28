// A whole visit, told once: products, payment, feedback and the next step together.
import { describe, expect, it, vi } from 'vitest';
import type { AiVisitInfo, AiVisitResult } from './contract';
import { cleanRecord } from './clean';
import type { Reservation } from './database';
import { emptyLookups, failedLookups, type Lookups } from './lookups';
import { systemPrompt, userPrompt } from './prompts';
import { hasAnything, mainFieldsClear, readRecord, type Answer } from './reader';
import { extract, type ServiceDeps } from './service';

const ID = '11111111-2222-4333-8444-555555555555';
const TODAY = '2026-12-28';
const NOW = Date.parse('2026-12-28T06:00:00Z');
const f = (value: string | null, sure = value !== null) => ({ value, sure });
const RAW = {
  lines: [] as { product: ReturnType<typeof f>; quantity: ReturnType<typeof f>; unit: ReturnType<typeof f> }[],
  notes: f(null), create: f(null), discount: f(null),
  paymentAmount: f(null), paymentType: f(null), paymentDate: f(null), paymentReference: f(null), paymentNotes: f(null),
  mood: f(null), feedback: f(null), activities: [] as object[], extras: [],
};
const CHOICES = ['Call', 'Visit', 'Follow up'];
const todo = (o: object = {}) => ({ type: f('Visit'), what: f(null), date: f(null), time: f(null), priority: f(null), person: f(null), ...o });
const line = (p: string, q: string | null, sure = true) => ({ product: f(p, sure), quantity: f(q), unit: f('box') });
const FULL = {
  ...RAW,
  lines: [line('Mango Drink', '10')],
  paymentAmount: f('5,000'), paymentType: f('cash'),
  mood: f('good'), feedback: f('Owner wants the new rate list'), activities: [todo({ what: f('Visit again'), date: f('2027-01-04') })],
};
const clean = (raw: object) => {
  const r = cleanRecord('visit', { ...RAW, ...raw } as never, TODAY, CHOICES);
  if (r.recordType !== 'visit') throw new Error();
  return r;
};
const usage = { used: 1, limit: 100, remaining: 99, resetsOn: '2027-01-01' };
const list = <T>(...rows: T[]) => ({ rows, partial: false });

/** 16 kHz ADTS: 0.064 seconds a frame. */
const VOICE = Buffer.concat(Array.from({ length: 80 }, () => Buffer.from([0xff, 0xf1, 0x60, 0x40, 0x02, 0x1f, 0xfc, 1, 2, 3, 4, 5, 6, 7, 8, 9]))).toString('base64');

async function read(raw: object, visit: unknown, o: Partial<ServiceDeps> = {}) {
  const ask = vi.fn(async (): Promise<Answer> => ({ stopReason: 'end_turn', text: JSON.stringify({ ...RAW, ...raw }), inputTokens: 1000, outputTokens: 100 }));
  const deps = {
    ask,
    speech: { name: 'fake', paisePerSecond: 0.5, transcribe: async () => ({ text: 'ten box mango drink' }) },
    reserve: vi.fn(async (): Promise<Reservation> => ({ ok: true, maxVoiceSeconds: 60, allowStrong: false, usage })),
    finish: vi.fn(async () => usage),
    lookups: async (): Promise<Lookups> => ({
      ...emptyLookups(),
      products: list({ id: 'p1', name: 'Mango Drink', sku: null }),
      paymentTypes: list({ id: 't1', name: 'Cash' }, { id: 't2', name: 'Cheque' }),
    }),
    log: vi.fn(), later: vi.fn(), now: Date.now,
    ...o,
  } as ServiceDeps;
  const body = { requestId: ID, recordType: 'visit', kind: 'voice', language: 'auto', media: { mimeType: 'audio/aac', base64: VOICE }, visit, choices: CHOICES };
  return { answer: await extract(body, deps, Date.now()), deps, ask };
}
const shop = (...parts: AiVisitInfo['parts']): AiVisitInfo => ({ targetType: 'Customer', parts });
const lead = (...parts: AiVisitInfo['parts']): AiVisitInfo => ({ targetType: 'Lead', parts });
const result = async (raw: object, visit: AiVisitInfo) => {
  const { answer } = await read(raw, visit);
  if (!answer.ok || answer.result.recordType !== 'visit') throw new Error(JSON.stringify(answer));
  return answer.result as AiVisitResult;
};

describe('one voice note for the whole visit', () => {
  it('gives the order, the payment, the feedback and the follow-up', async () => {
    expect(await result(FULL, shop('order', 'payment'))).toMatchObject({
      lines: [{ product: { status: 'matched', id: 'p1' }, quantity: { value: 10, sure: true }, unit: { value: 'box' } }],
      payment: { amount: { value: 5000, sure: true }, paymentType: { status: 'matched', id: 't1' }, date: { value: null } },
      mood: { value: 'Good', sure: true },
      feedback: { value: 'Owner wants the new rate list', sure: true },
      activities: [{ type: { value: 'Visit', sure: true }, date: { value: '2027-01-04', sure: true }, what: { value: 'Visit again' }, priority: null, person: null }],
      create: null, discountSaid: null,
    });
  });
  it('a visit without order and payment is a good visit', async () => {
    expect(await result({ feedback: f('Owner was not there') }, shop('order', 'payment'))).toMatchObject({ lines: [], payment: null, feedback: { value: 'Owner was not there' } });
  });
});

describe('only the parts this person may use', () => {
  it('no right for the order and the payment: neither comes back', async () => {
    expect(await result(FULL, shop())).toMatchObject({ lines: [], payment: null, feedback: { value: 'Owner wants the new rate list' } });
  });
  it('no right for the payment', async () => {
    expect(await result(FULL, shop('order'))).toMatchObject({ lines: [{}], payment: null });
  });
  it('the AI is asked only for the parts that are allowed', async () => {
    const { ask } = await read(FULL, shop('payment'));
    const { system } = (ask.mock.calls as unknown as [{ system: string }][])[0][0];
    expect(system).toMatch(/payment/i);
    expect(system).not.toMatch(/quotation/i);
    // These are taps in the app, not news from the shop.
    expect(system).toMatch(/leave out what the salesperson does in the app: checking in or out, taking a photo, saving the location/);
  });
  it('a customer never gets a deal, a lead never an order or a payment', async () => {
    expect(await result({ ...FULL, create: f('deal') }, shop('deal', 'order'))).toMatchObject({ create: null });
    expect(await result({ ...FULL, create: f('deal') }, lead('order', 'payment'))).toMatchObject({ lines: [], payment: null, create: null });
  });
  it('only order: products that could not be loaded do not stop a visit without products', async () => {
    const lookups = async () => failedLookups('visit');
    expect((await read({ feedback: f('Shop was closed') }, shop('order'), { lookups })).answer).toMatchObject({ ok: true });
    expect((await read(FULL, shop('order'), { lookups })).answer).toMatchObject({ ok: false, code: 'ai_unavailable' });
    expect((await read(FULL, shop(), { lookups })).answer).toMatchObject({ ok: true, result: { lines: [] } });
  });
});

describe('a lead', () => {
  it('the products and what to create', async () => {
    expect(await result({ ...RAW, lines: [line('Mango Drink', '20')], create: f('quotation') }, lead('deal', 'quotation'))).toMatchObject({ lines: [{}], create: 'quotation', payment: null });
  });
  it('a quotation that is not allowed is not proposed', async () => {
    expect(await result({ lines: [line('Mango Drink', '20')], create: f('quotation') }, lead('deal'))).toMatchObject({ lines: [{}], create: null });
  });
  it('neither deal nor quotation: no products', async () => {
    expect(await result({ lines: [line('Mango Drink', '20')], feedback: f('ok') }, lead())).toMatchObject({ lines: [], create: null });
  });
});

describe('the request', () => {
  it.each([undefined, {}, { targetType: 'Shop', parts: [] }, { targetType: 'Lead', parts: ['expense'] }])('%j is refused before anything is paid', async (visit) => {
    const { answer, deps } = await read(FULL, visit);
    expect(answer).toMatchObject({ ok: false, code: 'bad_request' });
    expect(deps.reserve).not.toHaveBeenCalled();
  });
});

describe('cleaning', () => {
  it('the mood is one of the four words of the form', () => {
    expect(clean({ mood: f('EXCELLENT ') }).values.mood).toEqual({ value: 'Excellent', sure: true });
    expect(clean({ mood: f('okay') }).values.mood).toEqual({ value: null, sure: false });
  });
  it('a follow-up is today or later, never in the past', () => {
    const date = (day: string) => clean({ activities: [todo({ what: f('Call'), date: f(day) })] }).values.activities[0].date;
    expect(date(TODAY).value).toBe(TODAY);
    expect(date('2026-12-27').value).toBeNull();
    expect(date('2028-06-01')).toEqual({ value: '2028-06-01', sure: false });
  });
  it('a discount is kept as words and never as a number in the order', () => {
    expect(clean({ discount: f('5 percent discount') }).values.discount.value).toBe('5 percent discount');
  });
  it('the date boxes of a cheque are no cheque number here either', () => {
    expect(clean({ paymentAmount: f('5000'), paymentType: f('cheque'), paymentReference: f('15012027') }).values).toMatchObject({ paymentDate: { value: '2027-01-15', sure: false }, paymentReference: { value: null } });
  });
});

describe('is the answer good enough', () => {
  it('anything that was told is something', () => {
    expect(hasAnything(clean({}))).toBe(false);
    expect(hasAnything(clean({ feedback: f('ok') }))).toBe(true);
    expect(hasAnything(clean({ activities: [todo({ date: f('2027-01-04') })] }))).toBe(true);
    expect(hasAnything(clean({ paymentAmount: f('100') }))).toBe(true);
    expect(hasAnything(clean({ lines: [line('Soap', '1')] }))).toBe(true);
  });
  it('a second look only when a product, a quantity or the amount is in doubt', () => {
    expect(mainFieldsClear(clean({ feedback: f('ok', false) }))).toBe(true);
    expect(mainFieldsClear(clean({ lines: [line('Soap', '1')] }))).toBe(true);
    expect(mainFieldsClear(clean({ lines: [line('Soap', '1', false)] }))).toBe(false);
    expect(mainFieldsClear(clean({ lines: [line('Soap', null)] }))).toBe(false);
    expect(mainFieldsClear(clean({ lines: [line('Soap', '1')], paymentAmount: f('500', false) }))).toBe(false);
  });
});

describe('the instructions', () => {
  it('say what kal means for each date', () => {
    const text = systemPrompt('visit', shop('order', 'payment'));
    expect(text).toMatch(/date: the day it is to be done, always today or later/);
    expect(text).toContain('Leave out a sentence that is not about one of these');
  });
  it('a photo in a visit is the written order', () => {
    expect(userPrompt('photo', null, new Date(NOW))).toContain('photo');
  });
});

describe('what the test agents found', () => {
  const read = async (parts: AiVisitInfo['parts'], o: object) => {
    const ask = async (): Promise<Answer> => ({ stopReason: 'end_turn', text: JSON.stringify({ ...RAW, ...o }), inputTokens: 10, outputTokens: 10 });
    return readRecord({ recordType: 'visit', visit: { targetType: 'Customer', parts }, photo: null, transcript: 'words', allowStrong: false, deadline: Date.now() + 60_000, madeAt: new Date() } as never, ask);
  };
  it('a payment reference alone is worth keeping', async () => {
    expect(await read(['payment'], { paymentReference: f('UTR 123456') })).toMatchObject({ ok: true });
  });
  it('only a part this person may not use takes no entry', async () => {
    expect(await read([], { paymentAmount: f('500') })).toMatchObject({ ok: false, code: 'unreadable' });
    expect(await read(['order'], { paymentAmount: f('500'), feedback: f('Pays later') })).toMatchObject({ ok: true, record: { values: { paymentAmount: { value: null }, feedback: { value: 'Pays later' } } } });
  });
});
