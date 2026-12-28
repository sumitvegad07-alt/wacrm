// The three database functions of the bundle. Until the migration is pasted in, they
// do not exist, and that must read as "not switched on", never as a server error.

import type { SupabaseClient } from '@supabase/supabase-js';
import { AI_ERROR_HTTP_STATUS, type AiErrorCode, type AiKind, type AiRecordType, type AiUsage } from './contract';
import { indiaDate } from './prompts';

export interface Entry {
  accountId: string;
  requestId: string;
}
export interface FinishInput {
  outcome: 'done' | 'failed';
  strong: boolean;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  audioSeconds: number;
  costPaise: number;
  errorCode: AiErrorCode | null;
}
export type Reservation =
  | { ok: true; maxVoiceSeconds: number; allowStrong: boolean; usage: AiUsage }
  | { ok: false; code: AiErrorCode; usage: AiUsage };

type Json = Record<string, unknown>;

export function noUsage(now = new Date()): AiUsage {
  const [year, month] = indiaDate(now).split('-').map(Number);
  return { used: 0, limit: 0, remaining: 0, resetsOn: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10) };
}

const int = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
};

function usageOf(row: Json): AiUsage {
  return {
    used: int(row.used),
    limit: int(row.limit),
    remaining: int(row.remaining),
    resetsOn: typeof row.resets_on === 'string' ? row.resets_on.slice(0, 10) : noUsage().resetsOn,
  };
}

/** PostgREST does not know the function, or PostgreSQL does not. */
export function isMissingFunction(error: { code?: string | null }): boolean {
  return error.code === 'PGRST202' || error.code === '42883';
}

/** The answer, or null when the function is not there yet. */
async function call(client: SupabaseClient, name: string, args?: Json): Promise<Json | null> {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    if (isMissingFunction(error)) return null;
    throw new Error(`${name} ${error.code ?? 'failed'}`);
  }
  if (!data || typeof data !== 'object') throw new Error(`${name} gave no answer`);
  return data as Json;
}

export async function reserve(client: SupabaseClient, entry: Entry, userId: string, recordType: AiRecordType, kind: AiKind): Promise<Reservation> {
  const row = await call(client, 'ai_bundle_reserve', {
    p_account_id: entry.accountId,
    p_user_id: userId,
    p_request_id: entry.requestId,
    p_record_type: recordType,
    p_kind: kind,
  });
  if (!row) return { ok: false, code: 'not_enabled', usage: noUsage() };
  if (row.ok === true) {
    return { ok: true, maxVoiceSeconds: int(row.max_voice_seconds), allowStrong: row.allow_strong === true, usage: usageOf(row) };
  }
  const code = typeof row.code === 'string' && Object.hasOwn(AI_ERROR_HTTP_STATUS, row.code) ? (row.code as AiErrorCode) : 'ai_unavailable';
  return { ok: false, code, usage: usageOf(row) };
}

export async function finish(client: SupabaseClient, entry: Entry, f: FinishInput): Promise<AiUsage> {
  const row = await call(client, 'ai_bundle_finish', {
    p_account_id: entry.accountId,
    p_request_id: entry.requestId,
    p_outcome: f.outcome,
    p_strong: f.strong,
    p_model: f.model,
    p_input_tokens: f.inputTokens,
    p_output_tokens: f.outputTokens,
    p_audio_seconds: Math.round(f.audioSeconds * 100) / 100,
    p_cost_paise: Math.round(f.costPaise * 1000) / 1000,
    p_error_code: f.errorCode,
  });
  if (!row) throw new Error('ai_bundle_finish is missing');
  return usageOf(row);
}

export async function status(client: SupabaseClient): Promise<{ enabled: boolean; maxVoiceSeconds: number; visit: boolean; more: boolean; usage: AiUsage }> {
  const row = await call(client, 'ai_bundle_status');
  if (!row) return { enabled: false, maxVoiceSeconds: 0, visit: false, more: false, usage: noUsage() };
  return { enabled: row.enabled === true, maxVoiceSeconds: int(row.max_voice_seconds), visit: row.visit === true, more: row.more === true, usage: usageOf(row) };
}
