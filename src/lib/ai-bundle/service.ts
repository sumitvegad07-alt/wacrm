// One photo or voice note, from the request to the answer. Everything outside this
// process is handed in, so the whole path is tested without a network.
//
// Nothing that was read is ever logged: a log line is the request id and a code.

import { z } from 'zod';
import {
  AI_KINDS,
  AI_LANGUAGES,
  AI_RECORD_TYPES,
  AI_VISIT_PARTS,
  type AiErrorCode,
  type AiErrorResponse,
  type AiExtractRequest,
  type AiExtractResponse,
  type AiField,
  type AiPartyMatch,
  type AiResult,
  type AiUsage,
  type AiVisitInfo,
} from './contract';
import type { CleanRecord } from './clean';
import type { FinishInput, Reservation } from './database';
import { BUDGET, DeadlineError, MAX_MATCH_MS, withDeadline } from './deadline';
import { failedLookups, type Lookups } from './lookups';
import { matchExpenseType, matchParty, matchPaymentType, productMatcher } from './match';
import { MediaError, openMedia, type Media } from './media';
import { AI_ERROR_MESSAGES } from './messages';
import { NO_LIMIT, type MatchClock } from './name-index';
import { suggestProducts } from './pick';
import { cleanChoices, visitParts } from './prompts';
import { readRecord, type AskClaude } from './reader';
import { SpeechError, transcribeAll, type SpeechToText } from './speech';

/** A phone stops a recording a moment late. */
const VOICE_GRACE_SECONDS = 2;
/** A photo or recording waits on the phone for a week at most. */
const MAX_AGE_MS = 8 * 86_400_000;
/** Phones whose clock runs a little fast. */
const FAST_CLOCK_MS = 5 * 60_000;
/** Not worth trying finish() again with less time than this. */
const MIN_FINISH_MS = 500;

export interface ServiceDeps {
  ask: AskClaude | null;
  speech: SpeechToText | null;
  reserve(request: AiExtractRequest): Promise<Reservation>;
  finish(requestId: string, input: FinishInput): Promise<AiUsage>;
  lookups(recordType: AiExtractRequest['recordType']): Promise<Lookups>;
  log(requestId: string, code: string): void;
  /** Work that goes on after the answer was sent. It never rejects. */
  later(work: Promise<void>): void;
  now(): number;
}

const RequestSchema = z.object({
  requestId: z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i),
  recordType: z.enum(AI_RECORD_TYPES),
  kind: z.enum(AI_KINDS),
  language: z.enum(AI_LANGUAGES),
  // Any text: a wrong time is no reason to refuse the photo.
  capturedAt: z.string().optional().catch(undefined),
  media: z.object({ mimeType: z.string().max(100), base64: z.string() }),
  visit: z.object({ targetType: z.enum(['Customer', 'Lead']), parts: z.array(z.enum(AI_VISIT_PARTS)).max(20) }).optional(),
  // Names of the company's own lists. A strange one is no reason to refuse the photo.
  choices: z.array(z.string().max(500)).max(500).optional().catch(undefined),
}).refine((r) => r.recordType !== 'visit' || r.visit !== undefined);

/** The day "today" means: when it was made, if the phone's word for that is believable. */
function madeAt(capturedAt: string | undefined, now: number): Date {
  const hasZone = /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/.test(capturedAt ?? '');
  const at = hasZone ? Date.parse(capturedAt!) : NaN;
  const believable = at <= now + FAST_CLOCK_MS && at >= now - MAX_AGE_MS;
  return new Date(believable ? Math.min(at, now) : now);
}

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

  const spent: FinishInput = { outcome: 'failed', strong: false, model: null, inputTokens: 0, outputTokens: 0, audioSeconds: 0, costPaise: 0, errorCode: null };
  const reservation = deps.reserve(request);
  let reserved: Reservation;
  try {
    reserved = await withDeadline(reservation, startedAt + BUDGET.reserve, deps.now);
  } catch (e) {
    deps.log(requestId, 'reserve_failed');
    if (e instanceof DeadlineError) {
      // It may still come through after the person was told no. Then it is given back.
      const giveBack = async () => {
        if ((await reservation).ok) await deps.finish(requestId, { ...spent, errorCode: 'ai_unavailable' });
      };
      deps.later(giveBack().catch(() => deps.log(requestId, 'give_back_failed')));
    }
    return errorResponse('ai_unavailable');
  }
  if (!reserved.ok) return errorResponse(reserved.code, reserved.usage);

  // From here on there is one way out, and it goes through finish().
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
    const end = startedAt + BUDGET.finish;
    const finish = () => withDeadline(deps.finish(requestId, spent), end, deps.now);
    // A second try only after a refusal. One that is merely slow may still arrive, and
    // finish() adds up the cost it is given.
    // (If only the answer of the first try was lost, that cost is counted twice; the entry
    // is not. A reservation whose answer was lost the same way runs out by itself.)
    usage = await finish().catch((e) => {
      if (e instanceof DeadlineError || end - deps.now() < MIN_FINISH_MS) throw e;
      return finish();
    });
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
  const lookupsReady = withDeadline(deps.lookups(recordType), startedAt + BUDGET.lookups, deps.now).catch(() => failedLookups(recordType));
  const read = await readRecord(
    { recordType, visit: request.visit, choices: cleanChoices(request.choices), photo: media.kind === 'photo' ? media : null, transcript, allowStrong: reserved.allowStrong, deadline: startedAt + BUDGET.models, madeAt: madeAt(request.capturedAt, startedAt) },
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
  if (lookups.failed.length > 0) deps.log(request.requestId, 'lookup_failed');
  // An order without products is only loose text. Without the customers there is one
  // name to pick by hand, and an expense or a payment still has its amount and date.
  // A visit without products needs no product list.
  if (lookups.failed.includes('products') && !(read.record.recordType === 'visit' && visitLines(read.record, request.visit).length === 0)) throw new Stop('ai_unavailable');

  const matchUntil = Math.min(deps.now() + MAX_MATCH_MS, startedAt + BUDGET.match);
  const result = toResult(read.record, lookups, { late: () => deps.now() >= matchUntil }, request.visit);
  if (result.recordType === 'order' || result.recordType === 'quotation' || result.recordType === 'visit') {
    const picked = await suggestProducts(result.lines, deps.ask, startedAt + BUDGET.match, deps.now);
    result.lines = picked.lines;
    spent.inputTokens += picked.inputTokens;
    spent.outputTokens += picked.outputTokens;
    spent.costPaise += picked.costPaise;
  }
  return { result: media.kind === 'voice' ? heardNames(result) : result, transcript };
}

/** How a new name is spelled cannot be heard: Aarav came back as Aaro. The other forms
 *  compare the name with a list, so only a new customer or lead needs this. */
function heardNames(result: AiResult): AiResult {
  const check = <T>(field: AiField<T>): AiField<T> => ({ ...field, sure: false });
  if (result.recordType === 'customer') return { ...result, shopName: check(result.shopName), contactPerson: check(result.contactPerson) };
  if (result.recordType === 'lead') return { ...result, companyName: check(result.companyName), contactPerson: check(result.contactPerson) };
  // The name behind an activity was compared with the list, and the words are the speaker's own.
  return result;
}

/** Whatever the model says, only the parts this person may use come back. */
function visitLines(record: Extract<CleanRecord, { recordType: 'visit' }>, visit: AiVisitInfo = NO_PARTS) {
  const may = visitParts(visit);
  return may.order || may.deal || may.quotation ? record.values.lines : [];
}
const NO_PARTS: AiVisitInfo = { targetType: 'Customer', parts: [] };

export function toResult(record: CleanRecord, lists: Lookups, clock: MatchClock = NO_LIMIT, visit: AiVisitInfo = NO_PARTS): AiResult {
  switch (record.recordType) {
    case 'customer':
      return { recordType: 'customer', ...record.values };
    case 'lead':
      return { recordType: 'lead', ...record.values };
    case 'order':
    case 'quotation': {
      const { party, partyPhone, lines, notes, extras } = record.values;
      const product = productMatcher(lists.products, clock);
      const shared = {
        party: matchParty(lists.contacts, lists.leads, party, partyPhone, clock),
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
      const match: AiPartyMatch = matchParty(lists.contacts, lists.leads, party, partyPhone, clock);
      return { recordType: 'payment', ...rest, party: match, paymentType: matchPaymentType(lists.paymentTypes, paymentType) };
    }
    case 'visit': {
      const v = record.values;
      const may = visitParts(visit);
      const lines = visitLines(record, visit);
      const product = productMatcher(lists.products, clock);
      const paid = may.payment && [v.paymentAmount, v.paymentType, v.paymentReference].some((x) => x.value !== null);
      return {
        recordType: 'visit',
        lines: lines.map((l) => ({ product: product(l.product), quantity: l.quantity, unit: l.unit })),
        notes: lines.length > 0 ? v.notes : { value: null, sure: false },
        create: v.create && may[v.create] ? v.create : null,
        payment: paid
          ? { amount: v.paymentAmount, paymentType: matchPaymentType(lists.paymentTypes, v.paymentType), date: v.paymentDate, reference: v.paymentReference, notes: v.paymentNotes }
          : null,
        mood: v.mood,
        feedback: v.feedback,
        activities: v.activities,
        discountSaid: lines.length > 0 ? v.discount.value : null,
        extras: v.extras,
      };
    }
    case 'expenses':
      return {
        recordType: 'expenses', extras: record.values.extras,
        items: record.values.items.map((i) => ({ ...i, expenseType: matchExpenseType(lists.expenseTypes, i.expenseType) })),
      };
    case 'activity':
      return {
        recordType: 'activity', extras: record.values.extras,
        items: record.values.items.map(({ party, partyPhone, ...rest }) => ({ ...rest, party: matchParty(lists.contacts, lists.leads, party, partyPhone, clock) })),
      };
    case 'leave':
      return { recordType: 'leave', ...record.values };
  }
}
