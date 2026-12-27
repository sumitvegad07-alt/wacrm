// One photo or voice note, from the request to the answer. Everything outside this
// process is handed in, so the whole path is tested without a network.
//
// Nothing that was read is ever logged: a log line is the request id and a code.

import { z } from 'zod';
import {
  AI_KINDS,
  AI_LANGUAGES,
  AI_RECORD_TYPES,
  type AiErrorCode,
  type AiErrorResponse,
  type AiExtractRequest,
  type AiExtractResponse,
  type AiPartyMatch,
  type AiResult,
  type AiUsage,
} from './contract';
import type { CleanRecord } from './clean';
import type { FinishInput, Reservation } from './database';
import { BUDGET, withDeadline } from './deadline';
import { emptyLookups, type Lookups } from './lookups';
import { matchExpenseType, matchParty, matchPaymentType, productMatcher } from './match';
import { MediaError, openMedia, type Media } from './media';
import { AI_ERROR_MESSAGES } from './messages';
import { readRecord, type AskClaude } from './reader';
import { SpeechError, transcribeAll, type SpeechToText } from './speech';

/** A phone stops a recording a moment late. */
const VOICE_GRACE_SECONDS = 2;

export interface ServiceDeps {
  ask: AskClaude | null;
  speech: SpeechToText | null;
  reserve(request: AiExtractRequest): Promise<Reservation>;
  finish(requestId: string, input: FinishInput): Promise<AiUsage>;
  lookups(recordType: AiExtractRequest['recordType']): Promise<Lookups>;
  log(requestId: string, code: string): void;
  now(): number;
}

const RequestSchema = z.object({
  requestId: z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i),
  recordType: z.enum(AI_RECORD_TYPES),
  kind: z.enum(AI_KINDS),
  language: z.enum(AI_LANGUAGES),
  media: z.object({ mimeType: z.string().max(100), base64: z.string() }),
});

export function errorResponse(code: AiErrorCode, usage?: AiUsage): AiErrorResponse {
  return { ok: false, code, message: AI_ERROR_MESSAGES[code], ...(usage ? { usage } : {}) };
}

/** Ends the work after a reservation with a code for the person. */
class Stop extends Error {
  constructor(readonly code: AiErrorCode) {
    super(code);
  }
}

/** `startedAt`: when the request arrived. All time limits count from there. */
export async function extract(body: unknown, deps: ServiceDeps, startedAt: number): Promise<AiExtractResponse> {
  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) return errorResponse('bad_request');
  const request: AiExtractRequest = parsed.data;
  const { requestId } = request;

  // Before the reservation, so a broken file costs the company nothing.
  let media: Media;
  try {
    media = openMedia(request.kind, request.media.base64);
  } catch (e) {
    return errorResponse(e instanceof MediaError ? e.code : 'bad_media');
  }

  let reserved: Reservation;
  try {
    reserved = await withDeadline(deps.reserve(request), startedAt + BUDGET.reserve, deps.now);
  } catch {
    deps.log(requestId, 'reserve_failed');
    return errorResponse('ai_unavailable');
  }
  if (!reserved.ok) return errorResponse(reserved.code, reserved.usage);

  // From here on there is one way out, and it goes through finish() exactly once.
  const spent: FinishInput = { outcome: 'failed', strong: false, model: null, inputTokens: 0, outputTokens: 0, audioSeconds: 0, costPaise: 0, errorCode: null };
  let answer: { result: AiResult; transcript: string | null } | null = null;
  try {
    answer = await work(request, media, reserved, deps, startedAt, spent);
    spent.outcome = 'done';
  } catch (e) {
    spent.errorCode = e instanceof Stop ? e.code : 'ai_unavailable';
    deps.log(requestId, e instanceof Stop ? e.code : 'unexpected');
  }

  let usage = reserved.usage;
  try {
    usage = await withDeadline(deps.finish(requestId, spent), startedAt + BUDGET.finish, deps.now);
  } catch {
    // The person still gets the answer. The reservation runs out by itself.
    deps.log(requestId, 'finish_failed');
  }

  if (!answer) return errorResponse(spent.errorCode ?? 'ai_unavailable', usage);
  return { ok: true, requestId, ...answer, usage };
}

async function work(
  request: AiExtractRequest,
  media: Media,
  reserved: Extract<Reservation, { ok: true }>,
  deps: ServiceDeps,
  startedAt: number,
  spent: FinishInput,
): Promise<{ result: AiResult; transcript: string | null }> {
  const { recordType } = request;
  if (media.kind === 'voice' && media.seconds > reserved.maxVoiceSeconds + VOICE_GRACE_SECONDS) throw new Stop('voice_too_long');
  if (!deps.ask) throw new Stop('ai_unavailable');

  let transcript: string | null = null;
  if (media.kind === 'voice') {
    if (!deps.speech) throw new Stop('ai_unavailable');
    const pay = (seconds: number, speech: SpeechToText) => {
      spent.audioSeconds = seconds;
      spent.costPaise += seconds * speech.paisePerSecond;
    };
    try {
      const heard = await transcribeAll(deps.speech, media.split(), request.language, startedAt + BUDGET.speech);
      pay(heard.seconds, deps.speech);
      transcript = heard.text;
    } catch (e) {
      if (e instanceof SpeechError) pay(e.heardSeconds, deps.speech);
      throw new Stop('ai_unavailable');
    }
    if (!transcript) throw new Stop('unreadable');
  }

  // The lists load while the model reads. A list that fails or is late is no reason to
  // throw away what was read: the names are then simply not matched.
  const lookupsReady = withDeadline(deps.lookups(recordType), startedAt + BUDGET.lookups, deps.now).catch(() => emptyLookups(true));
  const read = await readRecord(
    { recordType, photo: media.kind === 'photo' ? media : null, transcript, allowStrong: reserved.allowStrong, deadline: startedAt + BUDGET.models },
    deps.ask,
    deps.now,
  );
  spent.strong = read.strong;
  spent.model = read.model;
  spent.inputTokens = read.inputTokens;
  spent.outputTokens = read.outputTokens;
  spent.costPaise += read.costPaise;
  if (!read.ok) throw new Stop(read.code);

  const lookups = await lookupsReady;
  if (lookups.failed > 0 || lookups.allFailed) deps.log(request.requestId, 'lookup_failed');
  // An order without customers and products is only loose text. An expense or a payment
  // still has its amount and date.
  if (lookups.allFailed && (recordType === 'order' || recordType === 'quotation')) throw new Stop('ai_unavailable');

  return { result: toResult(read.record, lookups), transcript };
}

export function toResult(record: CleanRecord, lists: Lookups): AiResult {
  switch (record.recordType) {
    case 'customer':
      return { recordType: 'customer', ...record.values };
    case 'lead':
      return { recordType: 'lead', ...record.values };
    case 'order':
    case 'quotation': {
      const { party, partyPhone, lines, notes, extras } = record.values;
      const product = productMatcher(lists.products);
      const shared = {
        party: matchParty(lists.contacts, lists.leads, party, partyPhone),
        lines: lines.map((l) => ({ product: product(l.product), quantity: l.quantity, unit: l.unit })),
        notes,
        extras,
      };
      return record.recordType === 'order' ? { recordType: 'order', ...shared } : { recordType: 'quotation', ...shared };
    }
    case 'expense': {
      const { expenseType, ...rest } = record.values;
      return { recordType: 'expense', ...rest, expenseType: matchExpenseType(lists.expenseTypes, expenseType) };
    }
    case 'payment': {
      const { party, partyPhone, paymentType, ...rest } = record.values;
      const match: AiPartyMatch = matchParty(lists.contacts, lists.leads, party, partyPhone);
      return { recordType: 'payment', ...rest, party: match, paymentType: matchPaymentType(lists.paymentTypes, paymentType) };
    }
  }
}
