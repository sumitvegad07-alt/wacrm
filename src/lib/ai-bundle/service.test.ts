import { describe, expect, it, vi } from 'vitest';
import { AI_ERROR_HTTP_STATUS, type AiUsage } from './contract';
import type { Reservation } from './database';
import { emptyLookups, type Lookups } from './lookups';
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
      ...emptyLookups(false),
      contacts: list({ id: 'c1', label: 'Ganesh Store', person: null, phone: null }),
      products: list({ id: 'p1', name: 'Parle-G 100 gm', sku: null }),
    })),
    log: vi.fn((id: string, code: string) => void logs.push(`${id} ${code}`)),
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
    const broken = { ...emptyLookups(false), contacts: null } as unknown as Lookups;
    const { logs } = await fail({ lookups: async () => broken }, photo(), 'ai_unavailable');
    expect(logs).toEqual([`${ID} unexpected`]);
  });
  it('a finish that fails does not take the answer away', async () => {
    const { deps, go, logs } = setup({ finish: vi.fn(async () => { throw new Error('Parle G'); }) });
    expect(await go(photo())).toMatchObject({ ok: true, usage: usage(8) });
    expect(deps.finish).toHaveBeenCalledTimes(1);
    expect(logs).toEqual([`${ID} finish_failed`]);
  });
});

describe('extract: lookups', () => {
  it('one failed list leaves its names unmatched', async () => {
    const { go } = setup({ lookups: async () => ({ ...emptyLookups(false), failed: 1, contacts: list({ id: 'c1', label: 'Ganesh Store', person: null, phone: null }) }) });
    expect(await go(photo())).toMatchObject({ ok: true, result: { party: { status: 'matched' }, lines: [{ product: { text: 'Parle G 100g', status: 'none', candidates: [] } }] } });
  });
  it('an order with no list at all is not counted', async () => {
    const { deps, go } = setup({ lookups: async () => emptyLookups(true) });
    expect(await go(photo())).toMatchObject({ ok: false, code: 'ai_unavailable' });
    expect(deps.finish).toHaveBeenCalledTimes(1);
  });
  it('an expense keeps its amount', async () => {
    const bill = { expenseType: f('petrol'), amount: f('350'), date: f(null), remarks: f(null), extras: [] };
    const { go } = setup({ ask: async () => reply(bill), lookups: async () => { throw new Error(); } });
    expect(await go(photo({ recordType: 'expense' }))).toMatchObject({ ok: true, result: { recordType: 'expense', amount: { value: 350 }, expenseType: { text: 'petrol', status: 'none' } } });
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
