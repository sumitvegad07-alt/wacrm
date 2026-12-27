import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { AI_RECORD_TYPES } from './contract';
import { emptyLookups, failedLookups, loadLookups } from './lookups';

/** Remembers what was asked, and answers with the given rows. */
function fake(rows: Record<string, unknown[] | Error> = {}) {
  const asked: Record<string, string[]> = {};
  const from = (table: string) => {
    const steps: string[] = (asked[table] = []);
    const query = {
      select: () => query,
      eq: (c: string, v: unknown) => (steps.push(`${c} = ${v}`), query),
      not: (c: string, op: string, v: unknown) => (steps.push(`${c} not ${op} ${v}`), query),
      order: (c: string) => (steps.push(`order ${c}`), query),
      range: async (a: number, b: number) => {
        const found = rows[table] ?? [];
        return found instanceof Error ? { data: null, error: found } : { data: found.slice(a, b + 1), error: null };
      },
    };
    return query;
  };
  return { asked, client: { from } as unknown as SupabaseClient };
}

describe('every list is this company\'s, active only, and read in a fixed order', () => {
  it.each([
    ['order', { contacts: ['account_id = a1', 'is_active = true', 'order id'], products: ['account_id = a1', 'active = true', 'order id'] }],
    ['quotation', {
      contacts: ['account_id = a1', 'is_active = true', 'order id'],
      leads: ['account_id = a1', 'is_active = true', 'is_converted not is true', 'order id'],
      products: ['account_id = a1', 'active = true', 'order id'],
    }],
    ['expense', { expense_types: ['account_id = a1', 'status = Active', 'order id'] }],
    ['payment', { contacts: ['account_id = a1', 'is_active = true', 'order id'], payment_types: ['account_id = a1', 'is_active = true', 'order id'] }],
    ['customer', {}],
    ['lead', {}],
  ] as const)('%s', async (recordType, wanted) => {
    const { asked, client } = fake();
    await loadLookups(client, 'a1', recordType);
    expect(asked).toEqual(wanted);
  });
});

it('rows become what the phone shows', async () => {
  const { client } = fake({
    contacts: [{ id: '1', company: ' Ganesh Store ', name: 'Ramesh', phone: '98' }, { id: '2', company: ' ', name: 'Suresh', phone: null }, { id: '3', company: null, name: null, phone: null }],
    leads: [{ id: '4', name: 'Balaji', whatsapp: '97' }],
    products: [{ id: '5', name: 'Lux', sku: 'L1' }],
  });
  expect(await loadLookups(client, 'a1', 'quotation')).toMatchObject({
    contacts: { rows: [{ id: '1', label: 'Ganesh Store', person: 'Ramesh', phone: '98' }, { id: '2', label: 'Suresh', person: null, phone: null }, { id: '3', label: 'Unnamed' }], partial: false },
    leads: { rows: [{ id: '4', label: 'Balaji', person: null, phone: '97' }], partial: false },
    products: { rows: [{ id: '5', name: 'Lux', sku: 'L1' }], partial: false },
    failed: [],
  });
});

it('a list that failed is partial and named; one that was not needed is neither', async () => {
  const lists = await loadLookups(fake({ contacts: new Error('timeout') }).client, 'a1', 'order');
  expect(lists).toMatchObject({ failed: ['contacts'], contacts: { rows: [], partial: true }, products: { partial: false } });
  expect(lists.leads).toEqual({ rows: [], partial: false });
});

it('goes past 1,000 rows and says when the list was cut', async () => {
  const { client } = fake({ products: Array.from({ length: 2500 }, (_, i) => ({ id: String(i), name: 'x', sku: null })) });
  expect((await loadLookups(client, 'a1', 'order')).products).toMatchObject({ partial: false, rows: { length: 2500 } });
  expect((await loadLookups(client, 'a1', 'order', 2000)).products).toMatchObject({ partial: true, rows: { length: 2000 } });
});

it('all failed', () => {
  for (const t of AI_RECORD_TYPES) for (const name of failedLookups(t).failed) expect(failedLookups(t)[name].partial).toBe(true);
  expect(failedLookups('order').failed).toEqual(['contacts', 'products']);
  expect(emptyLookups().failed).toEqual([]);
});
