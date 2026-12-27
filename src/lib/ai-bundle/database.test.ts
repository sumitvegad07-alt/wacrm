import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { finish, noUsage, reserve, status } from './database';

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
    expect(await reserve(rpc({ ok: true, max_voice_seconds: 60, allow_strong: false, ...figures }).client, entry, 'u', 'order', 'photo')).toMatchObject({ ok: true, allowStrong: false });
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
