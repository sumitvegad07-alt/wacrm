import { describe, expect, it, vi } from 'vitest';
import { AI_ERROR_HTTP_STATUS, type AiUsage } from './contract';
import type { Reservation } from './database';
import { emptyLookups, failedLookups, type Lookups } from './lookups';
import { AI_ERROR_MESSAGES } from './messages';
import { modelCostPaise } from './models';
import type { Answer } from './reader';
import { extract, type ServiceDeps } from './service';

const ID = '11111111-2222-4333-8444-555555555555';
const PHOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]).toString('base64');
const f = (value: string | null, sure = value !== null) => ({ value, sure });
const reply = (value: unknown, stopReason = 'end_turn'): Answer => ({ stopReason, text: JSON.stringify(value), inputTokens: 1000, outputTokens: 100 });
const ORDER = { party: f('Ganesh Store'), partyPhone: f(null), notes: f(null), extras: [], lines: [{ product: f('Parle G 100g'), quantity: f('5'), unit: f('box') }] };
const usage = (used: number): AiUsage => ({ used, limit: 150, remaining: 150 - used, resetsOn: '2027-01-01' });
const list = <T>(...rows: T[]) => ({ rows, partial: false });

/** 16 kHz ADTS: 0.064 seconds a frame. */
function voiceNote(seconds: number): string {
  const frame = Buffer.from([0xff, 0xf1, 0x60, 0x40, 0x02, 0x1f, 0xfc, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  return Buffer.concat(Array.from({ length: Math.round(seconds / 0.064) }, () => frame)).toString('base64');
}
const photo = (o = {}) => ({ requestId: ID, recordType: 'order', kind: 'photo', language: 'auto', media: { mimeType: 'image/jpeg', base64: PHOTO }, ...o });
const voice = (seconds: number) => photo({ kind: 'voice', media: { mimeType: 'audio/aac', base64: voiceNote(seconds) } });

function setup(o: Partial<ServiceDeps> = {}) {
  const logs: string[] = [];
  const deps = {
    ask: vi.fn(async () => reply(ORDER)),
    speech: { name: 'fake', paisePerSecond: 0.5, transcribe: vi.fn(async () => ({ text: 'paanch box parle g' })) },
    reserve: vi.fn(async (): Promise<Reservation> => ({ ok: true, maxVoiceSeconds: 60, allowStrong: false, usage: usage(8) })),
    finish: vi.fn(async (_id: string, input: { outcome: string }) => usage(input.outcome === 'done' ? 8 : 7)),
    lookups: vi.fn(async (): Promise<Lookups> => ({
      ...emptyLookups(),
      contacts: list({ id: 'c1', label: 'Ganesh Store', person: null, phone: null }),
      products: list({ id: 'p1', name: 'Parle-G 100 gm', sku: null }),
    })),
    log: vi.fn((id: string, code: string) => void logs.push(`${id} ${code}`)),
    later: vi.fn(),
    now: Date.now,
    ...o,
  } as ServiceDeps;
  return { deps, logs, go: (body: unknown) => extract(body, deps, Date.now()) };
}

describe('extract: the good path', () => {
  it('photo', async () => {
    const { deps, go, logs } = setup();
    expect(await go(photo())).toEqual({
      ok: true, requestId: ID, transcript: null, usage: usage(8),
      result: {
        recordType: 'order',
        party: { text: 'Ganesh Store', status: 'matched', id: 'c1', candidates: [{ id: 'c1', label: 'Ganesh Store' }], partyType: 'contact' },
        lines: [{ product: { text: 'Parle G 100g', status: 'matched', id: 'p1', candidates: [{ id: 'p1', label: 'Parle-G 100 gm' }] }, quantity: { value: 5, sure: true }, unit: { value: 'box', sure: true } }],
        notes: { value: null, sure: false }, extras: [],
      },
    });
    expect(deps.finish).toHaveBeenCalledExactlyOnceWith(ID, {
      outcome: 'done', strong: false, model: 'claude-haiku-5-5', inputTokens: 1000, outputTokens: 100, audioSeconds: 0, costPaise: modelCostPaise('claude-haiku-5-5', 1000, 100), errorCode: null,
    });
    expect(logs).toEqual([]);
  });
  it('voice: heard in parts, shown to the person, and paid by the second', async () => {
    const { deps, go } = setup();
    const answer = await go(voice(40));
    expect(answer).toMatchObject({ ok: true, transcript: 'paanch box parle g paanch box parle g' });
    expect(deps.speech!.transcribe).toHaveBeenCalledTimes(2);
    const input = vi.mocked(deps.finish).mock.calls[0][1];
    expect(input.audioSeconds).toBeCloseTo(40);
    expect(input.costPaise).toBeCloseTo(20 + modelCostPaise('claude-haiku-5-5', 1000, 100));
    expect(vi.mocked(deps.ask!).mock.calls[0][0]).toMatchObject({ photo: null, text: expect.stringContaining('paanch box') });
  });
});

describe('extract: a new name that was only heard', () => {
  const LEAD = { companyName: f('Aaro Polymers'), contactPerson: f('Nisha'), phone: f('9099904561'), email: f(null), address: f(null), city: f('Rajkot'), state: f(null), pincode: f(null), extras: [] };
  const read = async (body: object) => setup({ ask: vi.fn(async () => reply(LEAD)) }).go({ ...body, recordType: 'lead' });
  it('is for the person to check, because its spelling is a guess', async () => {
    expect(await read(voice(5))).toMatchObject({ result: { companyName: { value: 'Aaro Polymers', sure: false }, contactPerson: { value: 'Nisha', sure: false }, phone: { sure: true }, city: { sure: true } } });
  });
  it('a name on a photo can be sure', async () => {
    expect(await read(photo())).toMatchObject({ result: { companyName: { sure: true }, contactPerson: { sure: true } } });
  });
});

describe('extract: refused before anything is reserved', () => {
  it.each([
    ['bad_request', null], ['bad_request', photo({ requestId: '1' })], ['bad_request', photo({ recordType: 'task' })], ['bad_request', photo({ media: {} })],
    ['bad_media', photo({ media: { mimeType: 'image/jpeg', base64: 'JVBERi0x' } })], ['bad_media', photo({ kind: 'voice' })],
    ['too_large', photo({ media: { mimeType: 'image/jpeg', base64: 'A'.repeat(4_100_000) } })],
  ])('%s', async (code, body) => {
    const { deps, go } = setup();
    expect(await go(body)).toEqual({ ok: false, code, message: AI_ERROR_MESSAGES[code as 'bad_media'] });
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(deps.finish).not.toHaveBeenCalled();
  });
  it('passes on the refusal of the database', async () => {
    const { deps, go } = setup({ reserve: async () => ({ ok: false, code: 'limit_reached', usage: usage(150) }) });
    expect(await go(photo())).toEqual({ ok: false, code: 'limit_reached', message: "This month's AI entries are finished. You can still type it in.", usage: usage(150) });
    expect(deps.finish).not.toHaveBeenCalled();
    expect(deps.ask).not.toHaveBeenCalled();
  });
  it('a broken reservation pays for nothing', async () => {
    const { deps, go, logs } = setup({ reserve: async () => { throw new Error('x'); } });
    expect(await go(photo())).toMatchObject({ code: 'ai_unavailable' });
    expect(deps.ask).not.toHaveBeenCalled();
    expect(logs).toEqual([`${ID} reserve_failed`]);
  });
});

describe('extract: after a reservation, finish is always called once', () => {
  const fail = async (o: Partial<ServiceDeps>, body: unknown, code: string) => {
    const s = setup(o);
    expect(await s.go(body)).toEqual({ ok: false, code, message: AI_ERROR_MESSAGES[code as 'bad_media'], usage: usage(7) });
    expect(s.deps.finish).toHaveBeenCalledExactlyOnceWith(ID, expect.objectContaining({ outcome: 'failed', errorCode: code }));
    return s;
  };
  it('too long for this company, before speech is paid', async () => {
    const { deps } = await fail({}, voice(63), 'voice_too_long');
    expect(deps.speech!.transcribe).not.toHaveBeenCalled();
  });
  it('three seconds over are not', () => fail({}, voice(62.5), 'voice_too_long'));
  it('two seconds over are forgiven', async () => expect(await setup().go(voice(61.9))).toMatchObject({ ok: true }));
  it('nothing on the photo', async () => {
    const { deps } = await fail({ ask: async () => reply({ ...ORDER, party: f(null), lines: [] }) }, photo(), 'unreadable');
    expect(vi.mocked(deps.finish).mock.calls[0][1]).toMatchObject({ inputTokens: 1000 });
  });
  it('AI is down', () => fail({ ask: async () => { throw new Error('529 with secret text'); } }, photo(), 'ai_unavailable'));
  it('no keys', async () => {
    await fail({ ask: null }, photo(), 'ai_unavailable');
    await fail({ speech: null }, voice(5), 'ai_unavailable');
  });
  it('silence is not sent to the AI', async () => {
    const { deps } = await fail({ speech: { name: 's', paisePerSecond: 1, transcribe: async () => ({ text: '' }) } }, voice(5), 'unreadable');
    expect(deps.ask).not.toHaveBeenCalled();
    expect(vi.mocked(deps.finish).mock.calls[0][1].audioSeconds).toBeGreaterThan(4);
  });
  it('speech is down', () => fail({ speech: { name: 's', paisePerSecond: 1, transcribe: async () => { throw new Error(); } } }, voice(5), 'ai_unavailable'));
  it('a crash inside our own code', async () => {
    const broken = { ...emptyLookups(), contacts: null } as unknown as Lookups;
    const { logs } = await fail({ lookups: async () => broken }, photo(), 'ai_unavailable');
    expect(logs).toEqual([`${ID} unexpected`]);
  });
  it('a finish that fails does not take the answer away', async () => {
    const { deps, go, logs } = setup({ finish: vi.fn(async () => { throw new Error('Parle G'); }) });
    expect(await go(photo())).toMatchObject({ ok: true, usage: usage(8) });
    expect(deps.finish).toHaveBeenCalledTimes(2);
    expect(logs).toEqual([`${ID} finish_failed`]);
  });
  it('a finish that fails once is tried again with the same figures', async () => {
    const finish = vi.fn(async (_id: string, _input: unknown) => usage(9)).mockRejectedValueOnce(new Error());
    const { go, logs } = setup({ finish });
    expect(await go(photo())).toMatchObject({ ok: true, usage: usage(9) });
    expect(finish.mock.calls[1]).toEqual(finish.mock.calls[0]);
    expect(logs).toEqual([]);
  });
  it('the strong model is asked only with permission, and finish hears of it', async () => {
    const unsure = { ...ORDER, lines: [{ product: f('Parle G 100g', false), quantity: f('5'), unit: f(null) }] };
    const no = setup({ ask: vi.fn(async () => reply(unsure)) });
    await no.go(photo());
    const readers = (deps: ServiceDeps) => vi.mocked(deps.ask!).mock.calls.map(([q]) => q).filter((q) => q.recordType !== 'products').map((q) => q.model);
    expect(readers(no.deps)).toEqual(['claude-haiku-5-5']);
    expect(vi.mocked(no.deps.finish).mock.calls[0][1].strong).toBe(false);
    const yes = setup({ ask: vi.fn(async () => reply(unsure)), reserve: async () => ({ ok: true, maxVoiceSeconds: 60, allowStrong: true, usage: usage(8) }) });
    await yes.go(photo());
    expect(readers(yes.deps)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-6']);
    // The third call is the small question about the product.
    expect(vi.mocked(yes.deps.finish).mock.calls[0][1]).toMatchObject({ strong: true, model: 'claude-sonnet-5-6', inputTokens: 3000 });
  });
  it('speech that breaks half-way is paid for as far as it was heard', async () => {
    const transcribe = vi.fn(async () => ({ text: 'paanch' })).mockResolvedValueOnce({ text: 'paanch' }).mockRejectedValue(new Error());
    const { deps } = await fail({ speech: { name: 's', paisePerSecond: 0.5, transcribe } }, voice(40), 'ai_unavailable');
    const input = vi.mocked(deps.finish).mock.calls[0][1];
    expect(input.audioSeconds).toBeGreaterThan(10);
    expect(input.audioSeconds).toBeLessThan(30);
    expect(input.costPaise).toBeCloseTo(input.audioSeconds * 0.5);
  });
});

describe('extract: lookups', () => {
  const contact = (id: string, label: string, phone: string | null = null) => ({ id, label, person: null, phone });
  it.each(['order', 'quotation'] as const)('%s: without the product list it is not counted', async (recordType) => {
    for (const lists of [failedLookups(recordType), { ...emptyLookups(), failed: ['products' as const], contacts: list(contact('c1', 'Ganesh Store')) }]) {
      const { deps, go, logs } = setup({ lookups: async () => lists });
      expect(await go(photo({ recordType }))).toMatchObject({ ok: false, code: 'ai_unavailable' });
      expect(deps.finish).toHaveBeenCalledExactlyOnceWith(ID, expect.objectContaining({ outcome: 'failed', inputTokens: 1000 }));
      expect(logs[0]).toBe(`${ID} lookup_failed`);
    }
  });
  it('an order without the customer list keeps its products', async () => {
    const { go } = setup({ lookups: async () => ({ ...emptyLookups(), failed: ['contacts'], contacts: { rows: [], partial: true }, products: list({ id: 'p1', name: 'Parle G 100g', sku: null }) }) });
    expect(await go(photo())).toMatchObject({ ok: true, result: { party: { text: 'Ganesh Store', status: 'none' }, lines: [{ product: { status: 'matched' } }] } });
  });
  it.each(['order', 'payment'] as const)('%s: the phone finds the customer', async (recordType) => {
    const value = recordType === 'order' ? { ...ORDER, party: f(null), partyPhone: f('98250 12345') }
      : { party: f(null), partyPhone: f('98250 12345'), paymentType: f('cash'), amount: f('100'), date: f(null), reference: f(null), notes: f(null), extras: [] };
    const { go } = setup({ ask: async () => reply(value), lookups: async () => ({ ...emptyLookups(), contacts: list(contact('c1', 'A'), contact('c2', 'B', '+919825012345')) }) });
    expect(await go(photo({ recordType }))).toMatchObject({ ok: true, result: { party: { status: 'matched', id: 'c2' } } });
  });
  it('a quotation can be for a lead', async () => {
    const { go } = setup({ lookups: async () => ({ ...emptyLookups(), leads: list(contact('l1', 'Ganesh Store')) }) });
    expect(await go(photo({ recordType: 'quotation' }))).toMatchObject({ ok: true, result: { party: { status: 'matched', id: 'l1', partyType: 'lead' } } });
  });
  it('an expense keeps its amount', async () => {
    const bill = { expenseType: f('petrol'), amount: f('350'), odometerStart: f(null), odometerEnd: f(null), date: f(null), remarks: f(null), extras: [] };
    const { go } = setup({ ask: async () => reply(bill), lookups: async () => { throw new Error(); } });
    expect(await go(photo({ recordType: 'expense' }))).toMatchObject({ ok: true, result: { recordType: 'expense', amount: { value: 350 }, expenseType: { text: 'petrol', status: 'none' } } });
  });
});

describe('extract: the day it was made', () => {
  const NOW = Date.parse('2026-12-27T06:00:00Z');
  const dayUsed = async (capturedAt: unknown) => {
    const ask = vi.fn(async (_q: { text: string }) => reply(ORDER));
    const { deps } = setup({ ask, now: () => NOW });
    const answer = await extract(photo({ capturedAt }), deps, NOW);
    return answer.ok ? /\d{4}-\d\d-\d\d/.exec(ask.mock.calls[0][0].text)![0] : answer.code;
  };
  it.each([
    ['missing', undefined, '2026-12-27'],
    ['two days old', '2026-12-25T10:00:00Z', '2026-12-25'],
    ['after midnight in India', '2026-12-24T18:30:00.000Z', '2026-12-25'],
    ['with an offset', '2026-12-25T00:10:00+05:30', '2026-12-25'],
    ['almost 8 days', '2026-12-19T06:01:00Z', '2026-12-19'],
    ['over 8 days', '2026-12-19T05:59:00Z', '2026-12-27'],
    ['a clock that runs 2 minutes fast', '2026-12-27T06:02:00Z', '2026-12-27'],
    ['tomorrow', '2026-12-28T06:00:00Z', '2026-12-27'],
    ['no offset', '2026-12-25T10:00:00', '2026-12-27'],
    ['nonsense', 'yesterday', '2026-12-27'],
  ])('%s', async (_name, capturedAt, day) => expect(await dayUsed(capturedAt)).toBe(day));
});

describe('extract: time', () => {
  const timed = async (run: () => Promise<void>) => {
    vi.useFakeTimers();
    try {
      await run();
    } finally {
      vi.useRealTimers();
    }
  };
  it('a reservation that comes too late is given back', () => timed(async () => {
    const later: Promise<unknown>[] = [];
    const { deps, go } = setup({
      later: (work: Promise<void>) => void later.push(work),
      reserve: () => new Promise((done) => setTimeout(() => done({ ok: true, maxVoiceSeconds: 60, allowStrong: false, usage: usage(8) }), 20_500)),
    });
    const answer = go(photo());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await answer).toMatchObject({ ok: false, code: 'ai_unavailable' });
    expect(deps.finish).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all(later);
    expect(later).toHaveLength(1);
    expect(deps.finish).toHaveBeenCalledExactlyOnceWith(ID, expect.objectContaining({ outcome: 'failed', costPaise: 0, errorCode: 'ai_unavailable' }));
    expect(deps.ask).not.toHaveBeenCalled();
  }));
  it('a late refusal or a late error gives nothing back', () => timed(async () => {
    for (const settle of [() => Promise.resolve({ ok: false, code: 'limit_reached' } as Reservation), () => Promise.reject(new Error())]) {
      const later: Promise<unknown>[] = [];
      const { deps, go } = setup({ later: (work: Promise<void>) => void later.push(work), reserve: () => new Promise((done) => setTimeout(done, 20_500)).then(settle) });
      const answer = go(photo());
      await vi.advanceTimersByTimeAsync(21_000);
      await answer;
      await Promise.all(later);
      expect(deps.finish).not.toHaveBeenCalled();
    }
  }));
  it('speech that hangs stops in time for the clock', () => timed(async () => {
    const { deps, go } = setup({ speech: { name: 's', paisePerSecond: 1, transcribe: () => new Promise(() => {}) } });
    const start = Date.now();
    const done = go(voice(5)).then(() => Date.now() - start);
    await vi.advanceTimersByTimeAsync(57_000);
    expect(await done).toBeLessThanOrEqual(38_000);
    expect(deps.finish).toHaveBeenCalledTimes(1);
  }));
  it('matching that finds the time used up confirms nothing, and finish still runs', async () => {
    let now = 0;
    const { deps } = setup({ now: () => now, lookups: async () => ({ ...emptyLookups(), contacts: list({ id: 'c1', label: 'Ganesh Store', person: null, phone: null }), products: list({ id: 'p1', name: 'Parle G 100g', sku: null }) }) });
    vi.mocked(deps.ask!).mockImplementation(async () => {
      now = 55_100;
      return reply(ORDER);
    });
    const answer = await extract(photo(), deps, 0);
    if (!answer.ok || answer.result.recordType !== 'order') throw new Error('no order');
    expect(answer.result.lines[0].product.status).not.toBe('matched');
    expect(answer.result.lines[0].quantity.value).toBe(5);
    expect(deps.finish).toHaveBeenCalledTimes(1);
  });
  it('matching gets four seconds of its own, also when the request has time left', async () => {
    let now = 0;
    let step = 0;
    const { deps } = setup({ now: () => (now += step) });
    vi.mocked(deps.ask!).mockImplementation(async () => {
      step = 1500;
      return reply(ORDER);
    });
    const answer = await extract(photo(), deps, 0);
    if (!answer.ok || answer.result.recordType !== 'order') throw new Error('no order');
    expect(now).toBeLessThan(40_000);
    expect(answer.result.lines[0].product.status).not.toBe('matched');
  });
});

it('answers within 57 seconds when every service hangs', async () => {
  vi.useFakeTimers();
  try {
    const never = () => new Promise<never>(() => {});
    const { deps, go } = setup({ ask: never, lookups: never, finish: vi.fn(never), reserve: async () => ({ ok: true, maxVoiceSeconds: 60, allowStrong: true, usage: usage(8) }) });
    const start = Date.now();
    const answer = go(photo());
    await vi.advanceTimersByTimeAsync(57_000);
    expect(await answer).toMatchObject({ ok: false, code: 'ai_unavailable' });
    expect(Date.now() - start).toBe(57_000);
    expect(deps.finish).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('every error code has a short message', () => {
  expect(Object.keys(AI_ERROR_MESSAGES).sort()).toEqual(Object.keys(AI_ERROR_HTTP_STATUS).sort());
  for (const m of Object.values(AI_ERROR_MESSAGES)) expect(m.length).toBeLessThan(110);
});

describe('extract: products that are only similar', () => {
  const lists = async () => ({ ...emptyLookups(), products: list({ id: 'nectar', name: 'Apple Nectar 1 L', sku: null }, { id: 'maggi', name: 'Maggi Noodles 70 g', sku: null }) });
  const order = { ...ORDER, party: f(null), lines: [{ product: f('Apples'), quantity: f('5'), unit: f('kg') }, { product: f('Maggi'), quantity: f('2'), unit: f('box') }] };
  const suggested = (a: Awaited<ReturnType<typeof extract>>) => (a.ok && a.result.recordType === 'order' ? a.result.lines.map((l) => l.product.suggested) : a);
  it('one small question decides, and it is paid for', async () => {
    const ask = vi.fn(async (q: { recordType: string }) => reply(q.recordType === 'products' ? { lines: [{ line: 1, choice: null }, { line: 2, choice: 1 }] } : order));
    const { deps, go } = setup({ ask, lookups: lists });
    expect(suggested(await go(photo()))).toEqual([null, 'maggi']);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.finish).mock.calls[0][1]).toMatchObject({ outcome: 'done', inputTokens: 2000, outputTokens: 200, strong: false });
  });
  it('the order is there also when that question fails', async () => {
    const ask = vi.fn(async (q: { recordType: string }) => { if (q.recordType === 'products') throw new Error('529'); return reply(order); });
    expect(suggested(await setup({ ask, lookups: lists }).go(photo()))).toEqual([null, null]);
  });
});
