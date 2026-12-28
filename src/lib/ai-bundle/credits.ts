// AI credits as a company's own admin sees them on the Subscription page: the sums and
// the shapes, with no database and no clock of their own. The routes, the screen and the
// tests all use this file.
//
// What may leave the server is written out field by field here. What a reading cost OZZO,
// which model did it and why one failed are not in these shapes, and must not be added.

import { currentMonth, monthOptions, parseMonth } from '@/lib/admin/ai-bundle';
import type { AiKind, AiRecordType, AiUsage } from './contract';
import { indiaDate } from './prompts';

/** One row of ai_bundle_usage, only the columns the page needs. */
export interface CreditRow {
  user_id: string;
  kind: AiKind;
  state: 'reserved' | 'done' | 'failed';
  reserved_at: string;
  created_at: string;
}
export const CREDIT_ROW_COLUMNS = 'user_id, kind, state, reserved_at, created_at';
export type CreditUseRow = CreditRow & { request_id: string; month: string; record_type: AiRecordType };
export const CREDIT_USE_COLUMNS = `request_id, month, record_type, ${CREDIT_ROW_COLUMNS}`;

export type CreditResult = 'charged' | 'running' | 'not_charged';
export const CREDIT_RESULTS: Record<CreditResult, string> = {
  charged: '1 credit',
  running: 'In progress',
  not_charged: 'Not charged',
};

/** Several expenses read in one go are still an expense to the person who sent them. */
const WHAT_OF: Record<AiRecordType, CreditWhat> = {
  customer: 'customer', lead: 'lead', order: 'order', quotation: 'quotation', expense: 'expense',
  expenses: 'expense', payment: 'payment', visit: 'visit', activity: 'activity', leave: 'leave',
};
export const CREDIT_WHATS = {
  customer: 'Customer', lead: 'Lead', order: 'Order', quotation: 'Quotation', expense: 'Expense',
  payment: 'Payment', visit: 'Visit', activity: 'Activity', leave: 'Leave',
} as const;
export type CreditWhat = keyof typeof CREDIT_WHATS;
export const CREDIT_KINDS: Record<AiKind, string> = { photo: 'Photo', voice: 'Voice' };

export function recordTypesOf(what: CreditWhat): AiRecordType[] {
  return (Object.keys(WHAT_OF) as AiRecordType[]).filter((type) => WHAT_OF[type] === what);
}

export interface CreditPerson {
  id: string;
  name: string;
  /** No longer an active person of this company. */
  left: boolean;
  /** photo + voice. */
  credits: number;
  photo: number;
  voice: number;
  notCharged: number;
  lastUsed: string;
}
export interface CreditUse {
  id: string;
  at: string;
  name: string;
  what: CreditWhat;
  kind: AiKind;
  result: CreditResult;
}
export type CreditSummary = AiUsage & {
  /** Extra packs of this month. They are inside `limit` already. */
  extra: number;
};
export type CreditsResponse =
  | { ok: true; enabled: false }
  | { ok: true; enabled: true; month: string; months: string[]; timezone: string; summary: CreditSummary; people: CreditPerson[] };
export type CreditUsesResponse = { ok: true; total: number; uses: CreditUse[] };
/** `enabled` is there only when the company is known to have the bundle: only then may
 *  the page say that something did not load. */
export type CreditsError = { ok: false; message: string; enabled?: true };

/** ai_bundle_figures holds a credit this long for a reading that has not finished. */
const HOLD_MS = 10 * 60_000;
export const holdStart = (now: Date) => new Date(now.getTime() - HOLD_MS).toISOString();

/** The same rule as ai_bundle_figures: done counts, a live reservation counts too. */
export function creditResult(row: Pick<CreditRow, 'state' | 'reserved_at'>, now: Date): CreditResult {
  if (row.state === 'done') return 'charged';
  return row.state === 'reserved' && Date.parse(row.reserved_at) > now.getTime() - HOLD_MS ? 'running' : 'not_charged';
}

/** When it was used. A retry after midnight on the last day can move a row into the next
 *  month, or be a second look at a credit of the month before. Show the moment that lies
 *  in the month the row is counted in. */
export function usedAt(row: Pick<CreditRow, 'created_at' | 'reserved_at'>, month: string): string {
  return indiaDate(new Date(row.created_at)).startsWith(month) ? row.created_at : row.reserved_at;
}

export type CreditNames = Map<string, { name: string; left: boolean }>;
const NOBODY = { name: 'Former employee', left: true };
export const personOf = (names: CreditNames, id: string) => names.get(id) ?? NOBODY;

export function sumByPerson(rows: CreditRow[], month: string, names: CreditNames, now: Date): CreditPerson[] {
  const people = new Map<string, CreditPerson>();
  for (const row of rows) {
    const at = usedAt(row, month);
    let person = people.get(row.user_id);
    if (!person) {
      person = { id: row.user_id, ...personOf(names, row.user_id), credits: 0, photo: 0, voice: 0, notCharged: 0, lastUsed: at };
      people.set(row.user_id, person);
    }
    if (creditResult(row, now) === 'not_charged') person.notCharged += 1;
    else {
      person.credits += 1;
      person[row.kind] += 1;
    }
    if (Date.parse(at) > Date.parse(person.lastUsed)) person.lastUsed = at;
  }
  return [...people.values()].sort((a, b) => b.credits - a.credits || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

export function toUse(row: CreditUseRow, names: CreditNames, now: Date): CreditUse {
  return {
    id: row.request_id,
    at: usedAt(row, row.month.slice(0, 7)),
    name: personOf(names, row.user_id).name,
    what: WHAT_OF[row.record_type],
    kind: row.kind,
    result: creditResult(row, now),
  };
}

/** This month in India and the ones before it, newest first. */
export const creditMonths = (now: Date): string[] => monthOptions(now).filter((m) => m <= currentMonth(now));

/** The month that was asked for, this month when none was, or null when it is not one. */
export function readCreditMonth(raw: string | null, now: Date): string | null {
  const month = raw === null ? currentMonth(now) : parseMonth(raw);
  return month && creditMonths(now).includes(month) ? month : null;
}

/** 'finished' at nothing left, 'low' from 80 percent. */
export function creditLevel({ used, limit, remaining }: AiUsage): 'fine' | 'low' | 'finished' {
  if (remaining <= 0) return 'finished';
  return used * 100 >= limit * 80 ? 'low' : 'fine';
}

/** Never says 100 while something is left. */
export const usedPercent = ({ used, limit }: AiUsage) => (limit > 0 ? Math.min(100, Math.floor((used * 100) / limit)) : 100);
