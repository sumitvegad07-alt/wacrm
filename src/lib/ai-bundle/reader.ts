// One question to Claude, and a second one to the stronger model only when the first
// answer is not good enough. Claude sits behind `AskClaude`, so tests never call it.

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { AiField, AiRecordType, AiVisitInfo } from './contract';
import { cleanRecord, type CleanRecord } from './clean';
import { DeadlineError, MIN_MODEL_MS, withDeadline } from './deadline';
import type { Photo } from './media';
import { modelCostPaise, modelIds } from './models';
import { indiaDate, systemPrompt, userPrompt, visitParts } from './prompts';
import { ANSWER_SCHEMAS, RAW_SCHEMAS } from './schemas';

const FIRST_TIMEOUT_MS = 25_000;
const STRONG_TIMEOUT_MS = 30_000;
/** Room for 100 order lines and the model's own thinking. */
const MAX_TOKENS = 16_000;
/** For a call whose real figures never came back: a phone photo, and the answer schema. */
const PHOTO_TOKENS = 1600;
const SCHEMA_TOKENS = 500;
const CHARACTERS_PER_TOKEN = 3.5;

export interface Question {
  model: string;
  /** What the answer looks like: one record, or the products that were meant (pick.ts). */
  recordType: AiRecordType | 'products';
  system: string;
  text: string;
  photo: Photo | null;
  timeoutMs: number;
}
export interface Answer {
  stopReason: string | null;
  /** The last text block, or null when there is none. */
  text: string | null;
  inputTokens: number;
  outputTokens: number;
}
export type AskClaude = (question: Question) => Promise<Answer>;

/** The real one. `timeoutMs` covers its one retry too. */
export function claudeFromEnv(env: Record<string, string | undefined> = process.env): AskClaude | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  // logLevel off: at "debug" the SDK would print the photo and the answer.
  return askWith(new Anthropic({ apiKey, maxRetries: 1, logLevel: 'off' }));
}

export function askWith(client: Pick<Anthropic, 'messages'>): AskClaude {
  return async ({ model, recordType, system, text, photo, timeoutMs }) => {
    const content: Anthropic.ContentBlockParam[] = [];
    if (photo) content.push({ type: 'image', source: { type: 'base64', media_type: photo.mimeType, data: photo.base64 } });
    content.push({ type: 'text', text });

    // Thinking is left out: Haiku 5.5 and Sonnet 5.6 decide that themselves, guided by effort.
    const message = await client.messages.create(
      {
        model,
        max_tokens: MAX_TOKENS,
        system,
        messages: [{ role: 'user', content }],
        output_config: { effort: recordType === 'products' ? 'low' : 'medium', format: zodOutputFormat(ANSWER_SCHEMAS[recordType]) },
      },
      { timeout: timeoutMs, signal: AbortSignal.timeout(timeoutMs) },
    );
    const last = message.content.findLast((b): b is Anthropic.TextBlock => b.type === 'text');
    return {
      stopReason: message.stop_reason,
      text: last?.text ?? null,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
  };
}

export interface ReadSpend {
  /** The model whose answer was used, otherwise the last one asked. */
  model: string | null;
  strong: boolean;
  inputTokens: number;
  outputTokens: number;
  costPaise: number;
}
export type ReadResult = ReadSpend &
  ({ ok: true; record: CleanRecord } | { ok: false; code: 'unreadable' | 'ai_unavailable' });

export interface ReadInput {
  recordType: AiRecordType;
  /** Set for a visit: which parts to read. */
  visit?: AiVisitInfo;
  /** The company's own names to choose from, already cleaned. */
  choices?: string[];
  photo: Photo | null;
  transcript: string | null;
  allowStrong: boolean;
  /** No model answer is waited for after this moment. */
  deadline: number;
  /** When the photo or recording was made: the day that "today" in it means. */
  madeAt: Date;
}

export async function readRecord(input: ReadInput, ask: AskClaude, now: () => number = Date.now, models = modelIds()): Promise<ReadResult> {
  const { recordType, photo, transcript } = input;
  const system = systemPrompt(recordType, input.visit, input.choices);
  const text = userPrompt(photo ? 'photo' : 'voice', transcript, input.madeAt);
  const spend: ReadSpend = { model: null, strong: false, inputTokens: 0, outputTokens: 0, costPaise: 0 };
  let answered = false;

  const call = async (model: string, limitMs: number): Promise<CleanRecord | null> => {
    const timeoutMs = Math.floor(Math.min(limitMs, input.deadline - now()));
    if (timeoutMs < MIN_MODEL_MS) return null;
    spend.model = model;
    let answer: Answer;
    try {
      // The SDK sleeps between tries without looking at the signal, so the clock is ours.
      answer = await withDeadline(ask({ model, recordType, system, text, photo, timeoutMs }), now() + timeoutMs, now);
    } catch (e) {
      if (isTimeout(e)) {
        // The question was sent and is billed, although no figures came back.
        const tokens = Math.ceil((system.length + text.length) / CHARACTERS_PER_TOKEN) + SCHEMA_TOKENS + (photo ? PHOTO_TOKENS : 0);
        spend.inputTokens += tokens;
        spend.costPaise += modelCostPaise(model, tokens, 0);
      }
      return null;
    }
    answered = true;
    spend.inputTokens += answer.inputTokens;
    spend.outputTokens += answer.outputTokens;
    spend.costPaise += modelCostPaise(model, answer.inputTokens, answer.outputTokens);
    // Refusal, cut off, schema not met, or a reason that does not exist yet: no answer.
    if (answer.stopReason !== 'end_turn' || answer.text === null) return null;
    return parse(recordType, answer.text, indiaDate(input.madeAt), input.choices, input.visit);
  };

  const first = await call(models.first, FIRST_TIMEOUT_MS);
  let best = first && hasAnything(first) ? first : null;

  const strongFits = input.deadline - now() >= MIN_MODEL_MS;
  if (input.allowStrong && strongFits && !(best && mainFieldsClear(best))) {
    spend.strong = true;
    const second = await call(models.strong, STRONG_TIMEOUT_MS);
    if (second && hasAnything(second) && (!best || mainCount(second) >= mainCount(best))) best = second;
    else if (best) spend.model = models.first;
  }

  if (best) return { ...spend, ok: true, record: best };
  return { ...spend, ok: false, code: answered ? 'unreadable' : 'ai_unavailable' };
}

function isTimeout(e: unknown): boolean {
  return e instanceof DeadlineError || e instanceof Anthropic.APIConnectionTimeoutError || e instanceof Anthropic.APIUserAbortError;
}

function parse(recordType: AiRecordType, text: string, today: string, choices?: string[], visit?: AiVisitInfo): CleanRecord | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const checked = RAW_SCHEMAS[recordType].safeParse(json);
  // The schema was picked by the same recordType, which TypeScript cannot follow here.
  if (!checked.success) return null;
  const record = cleanRecord(recordType, checked.data as never, today, choices);
  return record.recordType === 'visit' && visit ? { ...record, values: onlyAllowed(record.values, visit) } : record;
}

/** A part this person may not use counts as not read, so an answer with nothing else takes no entry. */
function onlyAllowed(values: Extract<CleanRecord, { recordType: 'visit' }>['values'], visit: AiVisitInfo): typeof values {
  const may = visitParts(visit);
  const none = { value: null, sure: false };
  return {
    ...values,
    ...(may.order || may.deal || may.quotation ? {} : { lines: [] }),
    ...(may.payment ? {} : { paymentAmount: none, paymentType: none, paymentDate: none, paymentReference: none, paymentNotes: none }),
  };
}

type AnyField = AiField<string | number>;

/** Money, or the readings that it follows from. */
const expenseValue = (i: Extract<CleanRecord, { recordType: 'expenses' }>['values']['items'][number]): AnyField =>
  (i.amount.value === null && i.odometerEnd.value !== null ? { value: i.odometerEnd.value, sure: i.odometerStart.sure && i.odometerEnd.sure } : i.amount);

/** The fields without which the form is not worth much. Orders are judged by line. */
function mainFields(r: CleanRecord): AnyField[] {
  switch (r.recordType) {
    case 'customer':
      return [r.values.shopName, r.values.phone];
    case 'lead':
      return [r.values.companyName, r.values.contactPerson, r.values.phone];
    case 'expense':
      return [r.values.amount, r.values.odometerStart, r.values.odometerEnd];
    case 'payment':
      return [r.values.amount];
    case 'order':
    case 'quotation':
      return r.values.lines.map((l) => l.product);
    case 'visit':
      return [...r.values.lines.map((l) => l.product), r.values.paymentAmount];
    case 'expenses':
      return r.values.items.map(expenseValue);
    case 'activity':
      return r.values.items.map((i) => i.what);
    case 'leave':
      return r.values.days.map((d) => ({ value: d.date, sure: d.sure }));
  }
}

const COUNTED: AiRecordType[] = ['order', 'quotation', 'visit', 'expenses', 'activity'];

/** For an order: how many lines have a product. An answer with fewer lost some. For
 *  the others only whether there is a main field: one good name beats two bad ones. */
function mainCount(r: CleanRecord): number {
  const read = mainFields(r).filter((f) => f.value !== null).length;
  return COUNTED.includes(r.recordType) ? read : Math.min(read, 1);
}

/** At least one main field was read, and none of those read is in doubt. A field that
 *  is simply not on the paper (no phone on a GST certificate) is no reason to pay for
 *  a second look, but every order line needs its product and its quantity. */
export function mainFieldsClear(r: CleanRecord): boolean {
  if (r.recordType === 'order' || r.recordType === 'quotation') {
    return r.values.lines.length > 0 && r.values.lines.every((l) => l.product.sure && l.quantity.sure);
  }
  if (r.recordType === 'visit') {
    // Many visits have neither an order nor a payment. The feedback is a retelling in
    // any case, so a doubt there is not worth a second look.
    const { lines, paymentAmount } = r.values;
    return hasAnything(r) && lines.every((l) => l.product.sure && l.quantity.sure) && (paymentAmount.value === null || paymentAmount.sure);
  }
  // Every one of a list needs its own: one expense without an amount is worth a second look.
  if (r.recordType === 'expenses' || r.recordType === 'activity' || r.recordType === 'leave') {
    const all = mainFields(r);
    return all.length > 0 && all.every((f) => f.value !== null && f.sure);
  }
  const read = mainFields(r).filter((f) => f.value !== null);
  return read.length > 0 && read.every((f) => f.sure);
}

/** Is there anything for the form? A remark alone ("photo of a street") is not. */
export function hasAnything(r: CleanRecord): boolean {
  switch (r.recordType) {
    case 'order':
    case 'quotation':
      return mainCount(r) > 0 || r.values.party.value !== null || r.values.partyPhone.value !== null;
    case 'expense':
      return [r.values.amount, r.values.expenseType, r.values.date, r.values.odometerStart, r.values.odometerEnd].some((f) => f.value !== null);
    case 'payment':
      return [r.values.amount, r.values.party, r.values.partyPhone, r.values.paymentType, r.values.reference, r.values.date].some((f) => f.value !== null);
    case 'customer':
    case 'lead':
      return Object.values(r.values).some((v) => !Array.isArray(v) && v.value !== null);
    case 'visit':
      return mainCount(r) > 0 || r.values.activities.length > 0 || [r.values.mood, r.values.feedback, r.values.paymentType, r.values.paymentReference, r.values.paymentNotes].some((f) => f.value !== null);
    case 'expenses':
    case 'activity':
      return r.values.items.length > 0;
    case 'leave':
      return r.values.days.length > 0 || r.values.reason.value !== null || r.values.leaveType.value !== null;
  }
}
