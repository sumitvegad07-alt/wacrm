// The customers, products and types a name can be matched with. Read through the
// CALLER'S OWN client, so row-level security decides what this person may see; the
// account filter is there as well because a super admin can see more than one.

import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows, type PageResult } from '@/lib/supabase/fetch-all-rows';
import type { AiRecordType } from './contract';
import type { Loaded, PartyRow, ProductRow, TypeRow } from './match';

export const MAX_LOOKUP_ROWS = 20_000;

export interface Lookups {
  contacts: Loaded<PartyRow>;
  leads: Loaded<PartyRow>;
  products: Loaded<ProductRow>;
  expenseTypes: Loaded<TypeRow>;
  paymentTypes: Loaded<TypeRow>;
  /** The needed lists that could not be loaded. They are empty and count as partial. */
  failed: ListName[];
}

type Row = Record<string, string | null>;
type ListName = 'contacts' | 'leads' | 'products' | 'expenseTypes' | 'paymentTypes';

const NOT_NEEDED = { rows: [], partial: false };
const FAILED = { rows: [], partial: true };

export function emptyLookups(): Lookups {
  return { contacts: NOT_NEEDED, leads: NOT_NEEDED, products: NOT_NEEDED, expenseTypes: NOT_NEEDED, paymentTypes: NOT_NEEDED, failed: [] };
}

/** When nothing came back in time. */
export function failedLookups(recordType: AiRecordType): Lookups {
  const failed = NEEDED[recordType];
  return { ...emptyLookups(), ...Object.fromEntries(failed.map((name) => [name, FAILED])), failed };
}

const NEEDED: Record<AiRecordType, ListName[]> = {
  customer: [],
  lead: [],
  order: ['contacts', 'products'],
  quotation: ['contacts', 'leads', 'products'],
  expense: ['expenseTypes'],
  payment: ['contacts', 'paymentTypes'],
  visit: ['products', 'paymentTypes'],
  expenses: ['expenseTypes'],
  activity: ['contacts', 'leads'],
  leave: [],
};

const text = (value: string | null) => value?.trim() || null;

export async function loadLookups(client: SupabaseClient, accountId: string, recordType: AiRecordType, max = MAX_LOOKUP_ROWS): Promise<Lookups> {
  const lists: Record<ListName, () => Promise<Loaded<PartyRow | ProductRow | TypeRow> | null>> = {
    contacts: () =>
      load(max, partyFromContact, (from, to) =>
        client.from('contacts').select('id, company, name, phone').eq('account_id', accountId).eq('is_active', true).order('id').range(from, to),
      ),
    // Active and not converted. Both columns may be NULL on old rows: a NULL
    // is_converted is "not converted", and the phone's own list wants is_active = true.
    leads: () =>
      load(max, partyFromLead, (from, to) =>
        client.from('leads').select('id, name, whatsapp').eq('account_id', accountId).eq('is_active', true).not('is_converted', 'is', true).order('id').range(from, to),
      ),
    // The same filter as the phone's order and quotation screens.
    products: () =>
      load(max, (r) => ({ id: r.id!, name: r.name, sku: r.sku }), (from, to) =>
        client.from('products').select('id, name, sku').eq('account_id', accountId).eq('active', true).order('id').range(from, to),
      ),
    expenseTypes: () =>
      load(max, (r) => ({ id: r.id!, name: r.expense_name ?? '' }), (from, to) =>
        client.from('expense_types').select('id, expense_name').eq('account_id', accountId).eq('status', 'Active').order('id').range(from, to),
      ),
    paymentTypes: () =>
      load(max, (r) => ({ id: r.id!, name: r.name ?? '' }), (from, to) =>
        client.from('payment_types').select('id, name').eq('account_id', accountId).eq('is_active', true).order('id').range(from, to),
      ),
  };

  const needed = NEEDED[recordType];
  const loaded = await Promise.all(needed.map((name) => lists[name]()));
  const found = Object.fromEntries(needed.map((name, i) => [name, loaded[i] ?? FAILED]));
  return { ...emptyLookups(), ...found, failed: needed.filter((_, i) => loaded[i] === null) };
}

function partyFromContact(r: Row): PartyRow {
  const company = text(r.company);
  const person = text(r.name);
  return { id: r.id!, label: company ?? person ?? 'Unnamed', person: company && person !== company ? person : null, phone: r.phone };
}

function partyFromLead(r: Row): PartyRow {
  return { id: r.id!, label: text(r.name) ?? 'Unnamed', person: null, phone: r.whatsapp };
}

/** Null when it could not be read. Half a list is worse than none: the right product
 *  could be in the missing half while a similar one looks like the only answer. */
async function load<T>(max: number, map: (row: Row) => T, page: (from: number, to: number) => PromiseLike<PageResult<Row>>): Promise<Loaded<T> | null> {
  try {
    const { rows, truncated, error } = await fetchAllRows<Row>(page, { max });
    return error === null ? { rows: rows.map(map), partial: truncated } : null;
  } catch {
    return null;
  }
}
