import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { finish, noUsage, reserve, status } from './database';
import { loadLookups } from './lookups';

const entry = { accountId: 'a', requestId: 'r' };
const rpc = (data: unknown, error: unknown = null) => {
  const fn = vi.fn(async () => ({ data, error }));
  return { fn, client: { rpc: fn } as unknown as SupabaseClient };
};
const figures = { used: 3, limit: 150, remaining: 147, resets_on: '2027-01-01' };
const usage = { used: 3, limit: 150, remaining: 147, resetsOn: '2027-01-01' };

describe('bundle functions', () => {
  it('reserve', async () => {
    const { fn, client } = rpc({ ok: true, max_voice_seconds: 60, allow_strong: true, ...figures });
    expect(await reserve(client, entry, 'u', 'order', 'photo')).toEqual({ ok: true, maxVoiceSeconds: 60, allowStrong: true, usage });
    expect(fn).toHaveBeenCalledWith('ai_bundle_reserve', { p_account_id: 'a', p_user_id: 'u', p_request_id: 'r', p_record_type: 'order', p_kind: 'photo' });
    expect(await reserve(rpc({ ok: false, code: 'no_right', ...figures }).client, entry, 'u', 'order', 'photo')).toEqual({ ok: false, code: 'no_right', usage });
    expect(await reserve(rpc({ ok: false, code: 'toString' }).client, entry, 'u', 'order', 'photo')).toMatchObject({ ok: false, code: 'ai_unavailable' });
  });
  it('finish sends every fixed name', async () => {
    const { fn, client } = rpc(figures);
    expect(await finish(client, entry, { outcome: 'done', strong: true, model: 'm', inputTokens: 1, outputTokens: 2, audioSeconds: 1.23456, costPaise: 0.123456, errorCode: null })).toEqual(usage);
    expect(fn).toHaveBeenCalledWith('ai_bundle_finish', { p_account_id: 'a', p_request_id: 'r', p_outcome: 'done', p_strong: true, p_model: 'm', p_input_tokens: 1, p_output_tokens: 2, p_audio_seconds: 1.23, p_cost_paise: 0.123, p_error_code: null });
  });
  it.each(['PGRST202', '42883'])('without the migration (%s) the bundle is off', async (code) => {
    const { client } = rpc(null, { code });
    expect(await reserve(client, entry, 'u', 'order', 'photo')).toMatchObject({ ok: false, code: 'not_enabled' });
    expect(await status(client)).toMatchObject({ enabled: false, usage: { limit: 0 } });
  });
  it('another error is an error, without its text', async () => {
    await expect(status(rpc(null, { code: '57014', message: 'secret' }).client)).rejects.toThrow('ai_bundle_status 57014');
  });
  it('the month ends on India time', () => {
    expect(noUsage(new Date('2026-12-31T18:00:00Z')).resetsOn).toBe('2027-01-01');
    expect(noUsage(new Date('2026-12-31T19:00:00Z')).resetsOn).toBe('2027-02-01');
  });
});

/** Records every filter and answers with the rows of that table, one page at a time. */
function fakeTables(tables: Record<string, Record<string, unknown>[] | 'error'>) {
  const calls: Record<string, unknown[][]> = {};
  const from = (table: string) => {
    const seen: unknown[][] = (calls[table] = []);
    const query = {
      select: (...a: unknown[]) => (seen.push(['select', ...a]), query),
      eq: (...a: unknown[]) => (seen.push(['eq', ...a]), query),
      not: (...a: unknown[]) => (seen.push(['not', ...a]), query),
      order: (...a: unknown[]) => (seen.push(['order', ...a]), query),
      range: async (a: number, b: number) => {
        const rows = tables[table];
        return rows === 'error' ? { data: null, error: { message: 'no' } } : { data: rows.slice(a, b + 1), error: null };
      },
    };
    return query;
  };
  return { calls, client: { from } as unknown as SupabaseClient };
}

describe('loadLookups', () => {
  it('a quotation: customers, open leads and active products of this company', async () => {
    const { calls, client } = fakeTables({
      contacts: [{ id: '1', company: 'Ganesh Store', name: 'Ramesh', phone: '1' }, { id: '2', company: ' ', name: 'Mahesh', phone: null }],
      leads: [{ id: '3', name: 'Lead', whatsapp: '9' }],
      products: [{ id: '4', name: 'Lux', sku: null }],
    });
    const l = await loadLookups(client, 'acc', 'quotation');
    expect(l.contacts.rows).toEqual([{ id: '1', label: 'Ganesh Store', person: 'Ramesh', phone: '1' }, { id: '2', label: 'Mahesh', person: null, phone: null }]);
    expect(l.leads.rows).toEqual([{ id: '3', label: 'Lead', person: null, phone: '9' }]);
    expect([l.failed, l.allFailed]).toEqual([0, false]);
    for (const table of Object.keys(calls)) expect(calls[table]).toContainEqual(['eq', 'account_id', 'acc']);
    expect(calls.products).toContainEqual(['eq', 'active', true]);
    expect(calls.leads).toContainEqual(['eq', 'is_active', true]);
    expect(calls.leads).toContainEqual(['not', 'is_converted', 'is', true]);
  });
  it('asks only for what the form needs', async () => {
    const { calls, client } = fakeTables({ expense_types: [{ id: '1', expense_name: 'Fuel' }], contacts: [], payment_types: [], products: [] });
    expect((await loadLookups(client, 'a', 'expense')).expenseTypes.rows).toEqual([{ id: '1', name: 'Fuel' }]);
    expect(Object.keys(calls)).toEqual(['expense_types']);
    await loadLookups(client, 'a', 'order');
    expect(calls.leads).toBeUndefined();
    expect(await loadLookups(client, 'a', 'customer')).toMatchObject({ failed: 0, allFailed: false });
  });
  it('goes past 1,000 rows and says when the list was cut', async () => {
    const { client } = fakeTables({ contacts: [], products: Array.from({ length: 2500 }, (_, i) => ({ id: String(i), name: 'x', sku: null })) });
    expect((await loadLookups(client, 'a', 'order')).products).toMatchObject({ partial: false, rows: { length: 2500 } });
    expect((await loadLookups(client, 'a', 'order', 2000)).products).toMatchObject({ partial: true, rows: { length: 2000 } });
  });
  it('counts what failed', async () => {
    expect(await loadLookups(fakeTables({ contacts: 'error', products: [] }).client, 'a', 'order')).toMatchObject({ failed: 1, allFailed: false });
    expect(await loadLookups(fakeTables({ contacts: 'error', products: 'error' }).client, 'a', 'order')).toMatchObject({ failed: 2, allFailed: true });
  });
});
