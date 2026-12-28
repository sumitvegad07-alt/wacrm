import { beforeEach, describe, expect, it, vi } from 'vitest';

// Both routes on a small in-memory database that filters, sorts and, like PostgREST,
// never returns more than 1,000 rows. Nothing leaves the process.

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  cookies: [] as string[],
  getUser: vi.fn(),
  right: { data: true as unknown, error: null as unknown },
  bundle: {} as Record<string, unknown>,
  tables: {} as Record<string, Row[]>,
  fail: '' as string,
  rpc: vi.fn(),
  selects: [] as string[],
  service: 0,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => h.cookies.map((name) => ({ name, value: 'x' })), set: () => {} }),
  headers: async () => ({ get: () => null }),
}));

function from(table: string) {
  const tests: ((r: Row) => boolean)[] = [];
  const orders: [string, boolean][] = [];
  let range: [number, number] = [0, 999];
  const run = () => {
    if (h.fail === table) return { data: null, count: null, error: { message: 'secret detail', code: 'XX000' } };
    const all = (h.tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
    all.sort((a, b) => {
      for (const [c, up] of orders) if (a[c] !== b[c]) return (String(a[c]) < String(b[c]) ? -1 : 1) * (up ? 1 : -1);
      return 0;
    });
    return { data: all.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), count: all.length, error: null };
  };
  const one = (r: Row, said: string): boolean => {
    const [column, op, ...rest] = said.split('.');
    const value = rest.join('.').replace(/"/g, '');
    if (op === 'eq') return r[column] === value;
    const [a, b] = [Date.parse(String(r[column])), Date.parse(value)];
    return op === 'gt' ? a > b : a <= b;
  };
  const q = {
    select: (c: string) => (h.selects.push(`${table}: ${c}`), q),
    eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
    in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
    or: (said: string) => {
      const parts = said.match(/and\([^)]*\)|[^,]+/g)!;
      tests.push((r) => parts.some((p) => (p.startsWith('and(') ? p.slice(4, -1).split(',').every((x) => one(r, x)) : one(r, p))));
      return q;
    },
    order: (c: string, o: { ascending: boolean }) => (orders.push([c, o.ascending]), q),
    range: (a: number, b: number) => ((range = [a, b]), q),
    maybeSingle: async () => ({ ...run(), data: run().data?.[0] ?? null }),
    then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no),
  };
  return q;
}
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser: h.getUser }, rpc: h.rpc, from }) }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => (h.service++, { from })}));

const ME = '00000000-0000-4000-8000-000000000001';
const LEFT = '00000000-0000-4000-8000-000000000002';
const MOVED = '00000000-0000-4000-8000-000000000003';
const DELETED = '00000000-0000-4000-8000-000000000004';
const OTHER = '00000000-0000-4000-8000-000000000009';
const NOW = new Date('2027-01-15T06:30:00Z');
let id = 0;
const use = (o: Row = {}): Row => ({
  request_id: `r${String(++id).padStart(6, '0')}`, account_id: 'mine', user_id: ME, record_type: 'order', kind: 'photo', month: '2027-01-01',
  state: 'done', reserved_at: '2027-01-10T05:00:00.000Z', created_at: '2027-01-10T05:00:00.000Z',
  cost_paise: 77.7, model: 'secret-model', input_tokens: 4242, error_code: 'secret_code', strong: true, ...o,
});
const person = (user_id: string, o: Row = {}): Row => ({ user_id, account_id: 'mine', full_name: 'Asha', email: 'asha@x.in', status: 'active', ...o });

const get = async (query = '') => {
  const res = await (await import('./route')).GET(new Request(`http://x/api/ai/credits${query}`));
  return { res, text: await res.clone().text(), body: await res.json() };
};
const uses = async (query = '') => {
  const res = await (await import('./uses/route')).GET(new Request(`http://x/api/ai/credits/uses${query}`));
  return { res, text: await res.clone().text(), body: await res.json() };
};
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  id = 0;
  h.cookies = ['sb-abc-auth-token'];
  h.selects = [];
  h.service = 0;
  h.fail = '';
  h.right = { data: true, error: null };
  h.bundle = { enabled: true, max_voice_seconds: 60, visit: true, more: true, used: 3, limit: 250, remaining: 247, resets_on: '2027-02-01' };
  h.getUser.mockReset().mockResolvedValue({ data: { user: { id: ME } }, error: null });
  h.rpc.mockReset().mockImplementation(async (name: string) => (name === 'has_permission' ? h.right : { data: h.bundle, error: null }));
  h.tables = {
    accounts: [{ id: 'mine', subscription_status: 'active', subscription_expires_at: null, deleted_at: null, extended_until: null, settings: { timezone: 'Asia/Dubai' } }],
    profiles: [person(ME), person(OTHER, { account_id: 'theirs', full_name: 'Stranger' })],
    ai_bundle_usage: [use(), use({ account_id: 'theirs', user_id: OTHER })],
    ai_bundle_packs: [
      { id: 'p1', account_id: 'mine', month: '2027-01-01', entries: 60 }, { id: 'p2', account_id: 'mine', month: '2027-01-01', entries: 40 },
      { id: 'p3', account_id: 'mine', month: '2026-12-01', entries: 7 }, { id: 'p4', account_id: 'theirs', month: '2027-01-01', entries: 500 },
    ],
  };
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
  vi.stubGlobal('fetch', () => { throw new Error('no network in tests'); });
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe.each([['the month', get], ['the single uses', uses]] as const)('who may ask for %s', (_, call) => {
  it('401 without a login', async () => {
    h.cookies = [];
    expect((await call()).res.status).toBe(401);
    h.cookies = ['sb-abc-auth-token'];
    h.getUser.mockResolvedValue({ data: { user: null }, error: { status: 403, name: 'AuthApiError' } });
    expect((await call()).res.status).toBe(401);
    expect(h.service).toBe(0);
  });
  it('403 for a person who may not open the Subscription page', async () => {
    h.right = { data: false, error: null };
    const { res, body } = await call();
    expect([res.status, body.enabled]).toEqual([403, undefined]);
    expect(h.rpc).toHaveBeenCalledWith('has_permission', { p_user_id: ME, p_account_id: 'mine', p_key: 'billing' });
    expect(h.service).toBe(0);
  });
  it('403 for a person who was switched off, and for a locked company', async () => {
    h.tables.profiles[0].status = 'inactive';
    expect((await call()).res.status).toBe(403);
    h.tables.profiles[0].status = 'active';
    h.tables.accounts[0].subscription_expires_at = '2026-12-01';
    expect((await call()).res.status).toBe(403);
    expect(h.service).toBe(0);
  });
  it('says only "not enabled" for a company without the bundle, or before the SQL is run', async () => {
    h.bundle = { enabled: false, used: 0, limit: 0, remaining: 0, resets_on: '2027-02-01' };
    expect((await call()).body).toEqual({ ok: true, enabled: false });
    h.rpc.mockImplementation(async (name: string) => (name === 'has_permission' ? h.right : { data: null, error: { code: 'PGRST202' } }));
    expect((await call()).body).toEqual({ ok: true, enabled: false });
    expect(h.service).toBe(0);
  });
  it('a failure of the right is never a yes', async () => {
    h.right = { data: null, error: { code: '42501' } };
    const { res, body } = await call();
    expect([res.status, body.enabled]).toEqual([503, undefined]);
    expect(h.service).toBe(0);
  });
  it('no company can be asked for', async () => {
    const { text } = await call('?account=theirs&account_id=theirs&accountId=theirs');
    expect(text).not.toMatch(/theirs|Stranger|0009/);
  });
  it('sends nothing about cost, model, tokens, errors', async () => {
    const { res, text } = await call();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(text).not.toMatch(/cost|paise|77\.7|model|token|4242|secret|strong|error_code/);
    expect(h.selects.join('\n')).not.toMatch(/cost|model|token|error|strong|\*/);
  });
  it('refuses a month that is not one, or lies ahead', async () => {
    for (const month of ['2027-02', '2026-11', 'x', '']) expect((await call(`?month=${month}`)).res.status).toBe(400);
  });
  it('a failed read is a failure, not an empty table, and tells no detail', async () => {
    h.fail = 'ai_bundle_usage';
    const { res, text, body } = await call();
    expect([res.status, body.enabled]).toEqual([503, true]);
    expect(text).not.toContain('secret');
    expect(logged).toHaveBeenCalledWith('[ai-bundle] - credits_failed');
  });
});

describe('the month', () => {
  it('has the numbers of the function the phone asks, and this month\'s packs', async () => {
    const { body } = await get('?month=2026-12');
    expect(body.summary).toEqual({ used: 3, limit: 250, remaining: 247, resetsOn: '2027-02-01', extra: 100 });
    expect(body).toMatchObject({ ok: true, enabled: true, month: '2026-12', months: ['2027-01', '2026-12'], timezone: 'Asia/Dubai', people: [] });
  });
  it('counts past 1,000 rows, and failures and live reservations the right way', async () => {
    const at = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
    h.tables.ai_bundle_usage = [
      ...Array.from({ length: 2300 }, (_, i) => use({ kind: i % 2 ? 'voice' : 'photo' })),
      ...Array.from({ length: 200 }, () => use({ state: 'failed' })),
      use({ state: 'reserved', created_at: at(3), reserved_at: at(3) }), use({ state: 'reserved', created_at: at(11), reserved_at: at(11) }),
      ...Array.from({ length: 1500 }, () => use({ account_id: 'theirs' })),
    ];
    const { body } = await get();
    expect(body.people).toEqual([{ id: ME, name: 'Asha', left: false, credits: 2301, photo: 1151, voice: 1150, notCharged: 201, lastUsed: at(3) }]);
  });
  it('keeps the months apart', async () => {
    h.tables.ai_bundle_usage = [use({ month: '2026-12-01', created_at: '2026-12-31T18:29:59.000Z' }), use({ created_at: '2026-12-31T18:30:00.000Z' }), use()];
    expect((await get()).body.people[0].credits).toBe(2);
    expect((await get('?month=2026-12')).body.people[0]).toMatchObject({ credits: 1, lastUsed: '2026-12-31T18:29:59.000Z' });
  });
  it('names people who left, and never shows an address from another account', async () => {
    h.tables.ai_bundle_usage = [LEFT, MOVED, DELETED].map((user_id) => use({ user_id }));
    h.tables.profiles.push(person(LEFT, { full_name: 'Bharat', status: 'inactive' }), person(MOVED, { full_name: 'Chetan', account_id: 'own' }));
    const who = async () => ((await get()).body.people as { name: string; left: boolean }[]).map((p) => [p.name, p.left]);
    expect(await who()).toEqual([['Bharat', true], ['Chetan', true], ['Former employee', true]]);
    h.tables.profiles.at(-1)!.full_name = null;
    expect(await who()).toEqual([['Bharat', true], ['Former employee', true], ['Former employee', true]]);
  });
  it('looks up more names than fit in one request', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `00000000-0000-4000-8000-1${String(i).padStart(11, '0')}`);
    h.tables.ai_bundle_usage = ids.map((user_id) => use({ user_id }));
    h.tables.profiles.push(...ids.map((user_id, i) => person(user_id, { full_name: `P${i}` })));
    const people = (await get()).body.people as { name: string }[];
    expect(new Set(people.map((p) => p.name)).size).toBe(250);
  });
  it('a time zone that does not exist falls back to India', async () => {
    h.tables.accounts[0].settings = { timezone: 'Mars/Base' };
    expect((await get()).body.timezone).toBe('Asia/Kolkata');
  });
});

describe('the single uses', () => {
  const minutes = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
  beforeEach(() => {
    id = 0;
    h.tables.ai_bundle_usage = [
      use({ created_at: minutes(1), reserved_at: minutes(1), state: 'reserved' }),
      use({ created_at: minutes(20), reserved_at: minutes(20), state: 'reserved', kind: 'voice' }),
      use({ created_at: minutes(30), state: 'failed', record_type: 'expenses' }),
      use({ created_at: minutes(40), record_type: 'expense', user_id: LEFT }),
      use({ created_at: minutes(5), account_id: 'theirs', user_id: LEFT }),
    ];
  });
  const results = async (q: string) => ((await uses(q)).body.uses as { id: string }[]).map((u) => u.id);

  it('newest first, in words the page knows', async () => {
    const { body } = await uses();
    expect(body.total).toBe(4);
    expect(body.uses.map((u: Row) => [u.id, u.what, u.result])).toEqual([
      ['r000001', 'order', 'running'], ['r000002', 'order', 'not_charged'], ['r000003', 'expense', 'not_charged'], ['r000004', 'expense', 'charged'],
    ]);
    expect(Object.keys(body.uses[0]).sort()).toEqual(['at', 'id', 'kind', 'name', 'result', 'what']);
  });
  it('filters', async () => {
    expect(await results('?what=expense')).toEqual(['r000003', 'r000004']);
    expect(await results('?kind=voice')).toEqual(['r000002']);
    expect(await results(`?user=${LEFT}`)).toEqual(['r000004']);
    expect(await results('?result=not_charged')).toEqual(['r000002', 'r000003']);
    expect(await results('?result=charged&result=running')).toEqual(['r000001', 'r000004']);
  });
  it('pages', async () => {
    expect((await uses('?size=3&page=2')).body).toMatchObject({ total: 4, uses: [{ id: 'r000004' }] });
  });
  it.each(['page=0', 'page=1.5', 'size=1001', 'size=-1', 'what=salary', 'kind=video', 'result=done', 'user=x', 'user=a),state.eq.done'])('refuses %s', async (q) => {
    expect((await uses(`?${q}`)).res.status).toBe(400);
  });
});
