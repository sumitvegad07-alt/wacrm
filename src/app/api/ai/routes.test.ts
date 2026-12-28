import { beforeEach, describe, expect, it, vi } from 'vitest';

// Both routes with a faked Supabase and no keys. Nothing leaves the process.

const h = vi.hoisted(() => ({
  header: null as string | null,
  cookies: [] as string[],
  getUser: vi.fn(),
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  selects: [] as string[],
  rpc: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => h.cookies.map((name) => ({ name, value: 'x' })), set: () => {} }),
  headers: async () => ({ get: (k: string) => (k.toLowerCase() === 'authorization' ? h.header : null) }),
}));
const client = () => ({
  auth: { getUser: h.getUser },
  rpc: h.rpc,
  from: (table: string) => {
    const q = {
      select: (c: string) => (h.selects.push(`${table}: ${c}`), q),
      eq: () => q,
      maybeSingle: async () =>
        table === 'accounts' && h.selects.at(-1)!.includes('extended_until') && h.tables.noExtension ? h.tables.noExtension : h.tables[table],
    };
    return q;
  },
});
vi.mock('@supabase/ssr', () => ({ createServerClient: client }));
vi.mock('@supabase/supabase-js', () => ({ createClient: client }));

const ID = '11111111-2222-4333-8444-555555555555';
const body = (o = {}) => JSON.stringify({ requestId: ID, recordType: 'order', kind: 'photo', language: 'auto', media: { mimeType: 'image/jpeg', base64: '/9j/4AAA' }, ...o });
const post = async (text = body(), headers = {}) => (await import('./extract/route')).POST(new Request('http://x/api/ai/extract', { method: 'POST', body: text, headers }));
const get = async () => (await import('./status/route')).GET();
const figures = { used: 0, limit: 150, remaining: 150, resets_on: '2027-01-01' };
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  h.header = 'Bearer phone.token';
  h.cookies = [];
  h.selects = [];
  h.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  h.rpc.mockReset().mockResolvedValue({ data: { ok: false, code: 'not_enabled', ...figures }, error: null });
  h.tables = {
    profiles: { data: { account_id: 'a1', status: 'active' }, error: null },
    accounts: { data: { subscription_status: 'active', subscription_expires_at: null, deleted_at: null, extended_until: null }, error: null },
  };
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  vi.stubEnv('SARVAM_API_KEY', '');
  vi.stubGlobal('fetch', () => { throw new Error('no network in tests'); });
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('who is it', () => {
  it('hands the phone\'s token to getUser', async () => {
    await get();
    expect(h.getUser).toHaveBeenCalledWith('phone.token');
  });
  it('a browser session needs none', async () => {
    h.cookies = ['sb-abc-auth-token'];
    await get();
    expect(h.getUser).toHaveBeenCalledWith(undefined);
  });
  it('401 without a token or with a bad one', async () => {
    h.header = null;
    expect((await post()).status).toBe(401);
    h.header = 'Bearer old';
    h.getUser.mockResolvedValue({ data: { user: null }, error: { status: 403, name: 'AuthApiError' } });
    expect((await post()).status).toBe(401);
    expect((await get()).status).toBe(401);
  });
  it('is asked before the body is read', async () => {
    h.header = null;
    const request = new Request('http://x/api/ai/extract', { method: 'POST', body: body(), headers: { 'content-length': '9000000' } });
    const read = vi.spyOn(request, 'text');
    expect((await (await import('./extract/route')).POST(request)).status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });
  it('503, not 401, when the sign-in service is down', async () => {
    h.getUser.mockResolvedValue({ data: { user: null }, error: { status: 0, name: 'AuthRetryableFetchError' } });
    expect((await post()).status).toBe(503);
  });
  it.each(['inactive', 'suspended', 'terminated'])('refuses a person who is %s', async (status) => {
    h.tables.profiles.data = { account_id: 'a1', status };
    const res = await post();
    expect([res.status, (await res.json()).code]).toEqual([403, 'no_right']);
    expect(h.rpc).not.toHaveBeenCalled();
    expect(await (await get()).json()).toMatchObject({ ok: true, status: { enabled: false } });
  });
  it('refuses a locked company, and lets extra time through', async () => {
    const account = { subscription_status: 'active', subscription_expires_at: '2020-01-01', deleted_at: null, extended_until: null as string | null };
    h.tables.accounts.data = account;
    expect((await (await post()).json()).code).toBe('account_locked');
    account.extended_until = '2999-01-01';
    expect((await (await post()).json()).code).toBe('not_enabled');
  });
  it('works before the extended_until migration', async () => {
    h.tables.noExtension = { data: null, error: { code: '42703' } };
    expect((await (await post()).json()).code).toBe('not_enabled');
  });
});

describe('extract', () => {
  it('checks the file before it reserves', async () => {
    const res = await post(body({ media: { mimeType: 'image/jpeg', base64: 'AAAA' } }));
    expect([res.status, (await res.json()).code]).toEqual([400, 'bad_media']);
    expect(h.rpc).not.toHaveBeenCalled();
    expect((await post('{')).status).toBe(400);
    expect((await post(body(), { 'content-length': '9000000' })).status).toBe(413);
  });
  it('is off, not broken, without the migration', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const res = await post();
    expect([res.status, (await res.json()).code, res.headers.get('cache-control')]).toEqual([403, 'not_enabled', 'no-store']);
  });
  it('without a key the entry is given back', async () => {
    h.rpc.mockImplementation(async (name: string) => ({ data: name === 'ai_bundle_reserve' ? { ok: true, max_voice_seconds: 60, allow_strong: true, ...figures } : figures, error: null }));
    const res = await post();
    expect([res.status, await res.json()]).toEqual([503, expect.objectContaining({ code: 'ai_unavailable', usage: { used: 0, limit: 150, remaining: 150, resetsOn: '2027-01-01' } })]);
    expect(h.rpc).toHaveBeenLastCalledWith('ai_bundle_finish', expect.objectContaining({ p_account_id: 'a1', p_request_id: ID, p_outcome: 'failed', p_error_code: 'ai_unavailable' }));
    expect(logged.mock.calls).toEqual([[`[ai-bundle] ${ID} ai_unavailable`]]);
  });
});

describe('status', () => {
  it.each([['', '', false, false], ['k', '', true, false], ['', 's', false, false], ['k', 's', true, true]])('keys %j %j', async (claude, sarvam, photo, voice) => {
    vi.stubEnv('ANTHROPIC_API_KEY', claude);
    vi.stubEnv('SARVAM_API_KEY', sarvam);
    h.rpc.mockResolvedValue({ data: { enabled: true, max_voice_seconds: 45, ...figures }, error: null });
    const res = await get();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, status: { enabled: true, photo, voice, visit: false, more: false, maxVoiceSeconds: 45, usage: { used: 0, limit: 150, remaining: 150, resetsOn: '2027-01-01' } } });
  });
  it('a whole visit can be read only when the database says so', async () => {
    h.rpc.mockResolvedValue({ data: { enabled: true, max_voice_seconds: 45, visit: true, ...figures }, error: null });
    expect((await (await get()).json()).status).toMatchObject({ visit: true, more: false });
    h.rpc.mockResolvedValue({ data: { enabled: true, max_voice_seconds: 45, visit: true, more: true, ...figures }, error: null });
    expect((await (await get()).json()).status.more).toBe(true);
  });
  it('is off without the migration', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const res = await get();
    expect([res.status, (await res.json()).status.enabled]).toEqual([200, false]);
  });
});
