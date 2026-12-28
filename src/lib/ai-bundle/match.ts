// Finds the customer, product or type that was meant. Ordinary code, no AI.
//
// The one rule above all others: a wrong confident match ships the wrong goods, a
// missing match costs one tap. So `matched` needs the SAME name (names.ts says what
// that means) and nobody else with that name. Everything that is only similar is
// `choose`, and the person picks.

import type { AiCandidate, AiField, AiMatch, AiPartyMatch } from './contract';
import { tenDigits } from './clean';
import { EXACT, FULL, LIKELY, NameIndex, NO_LIMIT, type Found, type MatchClock, type Scored } from './name-index';
import { readName } from './names';

export interface ProductRow {
  id: string;
  name: string | null;
  sku: string | null;
}
export interface PartyRow {
  id: string;
  /** What the phone shows: the company, or the person's name when there is none. */
  label: string;
  /** The person behind a company. Can suggest the party, never confirm it. */
  person: string | null;
  phone: string | null;
}
export interface TypeRow {
  id: string;
  name: string;
}
/** `partial`: the list was too long or could not be loaded, so "nobody else fits" is
 *  unknown and nothing in it can be confirmed. */
export interface Loaded<T> {
  rows: T[];
  partial: boolean;
}

const MAX_CANDIDATES = 5;

/** From here on a similar product is suggested without asking the AI: everything that was
 *  said is in its name, and not much else is. "Apples" and "Apple nectar" score 0.67,
 *  "Tomato" and "Tomato Ketchup" 0.70. */
const ALIKE = 0.71;

const NONE = (text: string | null): AiMatch => ({ text, status: 'none', id: null, candidates: [] });

/** One clear winner, or a choice, or nothing. */
function decide<T extends { id: string }>(text: string, found: Scored<T>[], certain: boolean, label: (row: T, twin: boolean) => string): AiMatch {
  if (found.length === 0) return NONE(text);
  const [first, second] = found;
  const clear = first.score >= FULL && (!second || second.score < first.score);
  const best = found.slice(0, MAX_CANDIDATES).map((f) => f.row);
  const labels = best.map((r) => label(r, false).toLowerCase());
  const candidates: AiCandidate[] = best.map((r, i) => ({
    id: r.id,
    label: label(r, labels.indexOf(labels[i]) !== labels.lastIndexOf(labels[i])),
  }));
  return clear && certain
    ? { text, status: 'matched', id: first.row.id, candidates }
    : { text, status: 'choose', id: null, candidates };
}

const ranked = <T,>(found: Iterable<Scored<T>>) => [...found].sort((a, b) => b.score - a.score);

// ------------------------------------------------------------ products

/** Capitals, spaces and hyphens do not count in a code. A dot does: 1.5 is not 15. */
const skuKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{Pd}]+/gu, '');

/** Can this code confirm a product by itself? "SOAP", "500G", "12" and "2XL" cannot:
 *  people say those when they mean something else. */
function isTellingSku(sku: string): boolean {
  const key = skuKey(sku);
  if (isBarcode(key)) return true;
  if (key.length < 3 || !/\d/.test(key) || /^\d*x*[sml]$/.test(key)) return false;
  return readName(sku).some((t) => !t.number);
}
const isBarcode = (key: string) => /^\d{8,}$/.test(key);

/** Written as the code is, inner spaces and hyphens too: "7 Up" is not the code 7UP. */
const isWrittenAs = (text: string, sku: string) =>
  text.trim().toLowerCase() === sku.trim().toLowerCase() || (isBarcode(skuKey(sku)) && skuKey(text) === skuKey(sku));

export function productMatcher(list: Loaded<ProductRow>, clock: MatchClock = NO_LIMIT): (text: AiField<string>) => AiMatch {
  const index = new NameIndex(list.rows, (p) => p.name, 'product', clock);
  const bySku = new Map<string, ProductRow[]>();
  for (const row of list.rows) {
    const key = skuKey(row.sku ?? '');
    if (key.length < 3) continue;
    const others = bySku.get(key);
    if (others) others.push(row);
    else bySku.set(key, [row]);
  }
  return ({ value, sure }) => {
    if (value === null) return NONE(null);
    const { hits, cut } = index.search(value);
    const found = new Map(hits.map((h) => [h.row.id, h]));
    const suggest = (row: ProductRow, score: number) => {
      if ((found.get(row.id)?.score ?? 0) < score) found.set(row.id, { row, score });
    };
    // A code decides only when no other product is even similar to the text. When one
    // is, the owner of the code comes first and the person picks.
    let doubt = false;
    for (const row of bySku.get(skuKey(value)) ?? []) {
      const sku = row.sku ?? '';
      const says = isWrittenAs(value, sku) && isTellingSku(sku);
      if (says && found.get(row.id)?.score !== EXACT && hits.some((h) => h.row.id !== row.id)) doubt = true;
      suggest(row, says ? EXACT : LIKELY);
    }
    // A code inside a longer text supports a product, no more.
    for (const word of value.split(/[\s,;:()[\]]+/)) {
      if (/\d/.test(word) && word.length >= 4) for (const row of bySku.get(skuKey(word)) ?? []) suggest(row, LIKELY);
    }
    const best = ranked(found.values());
    const match = decide(value, best, sure && !doubt && !list.partial && !cut, (p, twin) => {
      const name = p.name?.trim() || p.sku || 'Unnamed';
      return twin && p.sku ? `${name} (${p.sku})` : name;
    });
    return match.status === 'choose' ? { ...match, suggested: best[0].score >= ALIKE ? best[0].row.id : null } : match;
  };
}

// ------------------------------------------------------------ customers and leads

const partyLabel = (p: PartyRow, twin: boolean) => {
  const more = twin ? (p.person ?? (p.phone ? `...${p.phone.replace(/\D/g, '').slice(-4)}` : null)) : null;
  return more ? `${p.label} (${more})` : p.label;
};

function searchParties(list: Loaded<PartyRow>, name: string | null, clock: MatchClock): Found<PartyRow> {
  if (name === null) return { hits: [], cut: false };
  return new NameIndex(list.rows, (p) => p.label, 'party', clock).search(name);
}

function searchPeople(list: Loaded<PartyRow>, name: string, clock: MatchClock): Scored<PartyRow>[] {
  return new NameIndex(list.rows.filter((p) => p.person !== null), (p) => p.person, 'party', clock).search(name).hits;
}

/** Leads are only handed in for a quotation. An answer holds one kind of id, and the
 *  customers come first: leads are offered when no customer is similar, or when a lead
 *  has exactly the name and no customer has. A lead is confirmed only when the whole
 *  customer list was there to say that nobody in it fits. */
export function matchParty(contacts: Loaded<PartyRow>, leads: Loaded<PartyRow>, name: AiField<string>, phone: AiField<string>, clock: MatchClock = NO_LIMIT): AiPartyMatch {
  const text = name.value ?? phone.value;
  if (text === null) return { ...NONE(null), partyType: 'contact' };

  const wanted = phone.value === null ? null : tenDigits(phone.value);
  const withPhone = (list: Loaded<PartyRow>) => (wanted === null ? [] : list.rows.filter((p) => p.phone !== null && tenDigits(p.phone) === wanted));
  const contactOwners = withPhone(contacts);
  const leadOwners = withPhone(leads);
  const contactNames = searchParties(contacts, name.value, clock);
  const leadNames = searchParties(leads, name.value, clock);
  const cut = contactNames.cut || leadNames.cut;
  const isOwner = (id: string | null) => [...contactOwners, ...leadOwners].some((p) => p.id === id);

  /** The phone decides, except when the name is nothing like its owner, or fits somebody
   *  else better. Then one of the two was misread, and the person says which. */
  const byPhone = (list: Loaded<PartyRow>, owners: PartyRow[], names: Found<PartyRow>): AiMatch => {
    const others = names.hits.filter((h) => !owners.some((p) => p.id === h.row.id));
    const best = (hits: Scored<PartyRow>[]) => Math.max(0, ...hits.map((h) => h.score));
    let conflict = false;
    if (name.value !== null) {
      // Searched apart, so that a long list of similar names cannot hide the owner. The
      // person behind the owner is the owner too.
      const all = { rows: owners, partial: false };
      const ofOwner = Math.max(best(searchParties(all, name.value, clock).hits), best(searchPeople(all, name.value, clock)));
      const ofOthers = best([...contactNames.hits, ...leadNames.hits].filter((h) => !owners.some((p) => p.id === h.row.id)));
      conflict = ofOwner === 0 || ofOthers > ofOwner;
    }
    return decide(text, [...owners.map((row) => ({ row, score: EXACT })), ...(conflict ? others : [])], phone.sure && !list.partial && !conflict && !cut, partyLabel);
  };

  // The customers by name, and the people behind them: "5,000 from Ramesh". A person
  // only suggests, but a name that is one customer's and another one's person is a doubt.
  const customers = new Map(contactNames.hits.map((h) => [h.row.id, h]));
  let doubt = false;
  if (name.value !== null) {
    for (const { row, score } of searchPeople(contacts, name.value, clock)) {
      const known = customers.get(row.id)?.score ?? 0;
      if (score >= FULL && known < FULL) doubt = true;
      const capped = Math.min(score, LIKELY);
      if (known < capped) customers.set(row.id, { row, score: capped });
    }
  }
  /** An unsure phone cannot overrule a sure name, but it must not belong to another. */
  const byName = (found: Iterable<Scored<PartyRow>>, complete: boolean, owners: PartyRow[]): AiMatch => {
    const m = decide(text, ranked(found), name.sure && complete && !cut, partyLabel);
    return owners.length === 0 || (!phone.sure && isOwner(m.id)) ? m : { ...m, status: 'choose', id: null };
  };
  const customer = byName(customers.values(), !contacts.partial && !doubt, [...contactOwners, ...leadOwners]);
  if (contactOwners.length > 0) {
    return { ...(customer.status === 'matched' ? customer : byPhone(contacts, contactOwners, contactNames)), partyType: 'contact' };
  }

  const isExact = (h: Scored<PartyRow>) => h.score === EXACT;
  if (customers.size > 0) {
    if (!leadNames.hits.some(isExact) || contactNames.hits.some(isExact)) return { ...customer, partyType: 'contact' };
    const offered = new Map(leadNames.hits.map((h) => [h.row.id, h]));
    for (const row of leadOwners) offered.set(row.id, { row, score: EXACT });
    return { ...decide(text, ranked(offered.values()), false, partyLabel), partyType: 'lead' };
  }

  const complete = !contacts.partial && !leads.partial;
  let lead = byName(leadNames.hits, complete, leadOwners);
  if (leadOwners.length > 0 && lead.status !== 'matched') lead = byPhone({ rows: leads.rows, partial: !complete }, leadOwners, leadNames);
  return lead.status === 'none' ? { ...NONE(text), partyType: 'contact' } : { ...lead, partyType: 'lead' };
}

// ------------------------------------------------------------ expense and payment types

/** The same thing in other words. `general` words name the whole group: a "Fuel" type
 *  is right for petrol. Two different members are not the same: diesel is not petrol.
 *  `vague` words belong to the group and to much else, so they only suggest it. */
interface Group {
  general: string[];
  members: string[][];
  vague?: string[];
}
const EXPENSE_GROUPS: Group[] = [
  { general: ['fuel'], members: [['petrol'], ['diesel'], ['cng']] },
  { general: ['food', 'meal', 'meals', 'khana', 'jaman'], members: [['lunch'], ['dinner'], ['breakfast', 'nasta', 'nashta'], ['tea', 'chai'], ['snacks', 'snack']] },
  { general: ['travel', 'travelling', 'traveling', 'conveyance', 'transport', 'bhada', 'fare'], members: [['bus'], ['train', 'railway'], ['taxi', 'cab', 'ola', 'uber'], ['auto', 'rickshaw', 'riksha'], ['flight', 'air ticket']], vague: ['air', 'ticket'] },
  { general: ['hotel', 'lodging', 'lodge', 'accommodation', 'stay', 'guest house'], members: [] },
  { general: ['toll', 'fastag', 'toll tax'], members: [] },
  { general: ['parking'], members: [] },
  { general: ['mobile', 'mobile recharge', 'recharge', 'phone', 'telephone', 'internet'], members: [] },
  { general: ['repair', 'repairs', 'maintenance', 'puncture', 'servicing'], members: [] },
  { general: ['stationery', 'stationary', 'xerox', 'printing'], members: [] },
  { general: ['courier', 'parcel'], members: [] },
];
const PAYMENT_GROUPS: Group[] = [
  { general: ['cash', 'rokda', 'rokad', 'nakad', 'nagad'], members: [] },
  { general: ['cheque', 'check', 'chq', 'cheq'], members: [] },
  { general: ['upi', 'bhim', 'qr'], members: [['gpay', 'google pay', 'googlepay', 'g pay'], ['phonepe', 'phone pe', 'phonepay', 'phone pay'], ['paytm', 'pay tm']] },
  { general: ['bank transfer', 'net banking', 'netbanking', 'online transfer'], members: [['neft'], ['rtgs'], ['imps']], vague: ['online', 'bank'] },
  { general: ['card', 'swipe'], members: [['credit card'], ['debit card']], vague: ['credit', 'debit'] },
];
const TYPE_NOISE = /(?<![\p{L}\p{M}\p{N}])(expenses?|allowances?|charges?|bills?|kharch|kharcho|payments?|paid|by|amount|the)(?![\p{L}\p{M}\p{N}])/gu;

const plain = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(TYPE_NOISE, ' ').replace(/\s+/g, ' ').trim();

interface Subject {
  /** Which groups are spoken of, and which members of each (none: the group itself). */
  groups: Map<number, Set<number>>;
  /** One group, no vague word, and not a word that is unexplained. */
  clear: boolean;
}

function subjectOf(text: string, groups: Group[]): Subject {
  const words = groups.flatMap(({ general, members, vague = [] }, g) => [
    ...general.map((word) => ({ word, g, m: -1, vague: false })),
    ...members.flatMap((aliases, m) => aliases.map((word) => ({ word, g, m, vague: false }))),
    ...vague.map((word) => ({ word, g, m: -1, vague: true })),
  ]);
  // Longest first, so "bank transfer" is taken before "bank".
  words.sort((a, b) => b.word.length - a.word.length);
  let rest = ` ${plain(text)} `;
  let anyVague = false;
  const found = new Map<number, Set<number>>();
  for (const { word, g, m, vague } of words) {
    if (!rest.includes(` ${word} `)) continue;
    rest = rest.replace(` ${word} `, ' | ');
    const group = found.get(g) ?? new Set();
    if (m >= 0) group.add(m);
    found.set(g, group);
    anyVague ||= vague;
  }
  return { groups: found, clear: found.size === 1 && !anyVague && /^[\s|]*$/.test(rest) };
}

function matchType(list: Loaded<TypeRow>, text: AiField<string>, groups: Group[]): AiMatch {
  const { value, sure } = text;
  if (value === null) return NONE(null);
  const wanted = plain(value);
  const subject = subjectOf(value, groups);
  // "credit" may be a card or an unpaid bill, even when a type has just that name.
  const vague = groups.some((g) => g.vague?.includes(wanted));
  const similar = new NameIndex(list.rows, (t) => plain(t.name) || t.name, 'product').search(wanted || value).hits;
  const scores = new Map(similar.map((h) => [h.row.id, Math.min(h.score, LIKELY)]));

  const found: Scored<TypeRow>[] = [];
  for (const row of list.rows) {
    let score = scores.get(row.id) ?? 0;
    if (wanted && plain(row.name) === wanted) score = vague ? LIKELY : EXACT;
    else {
      const theirs = subjectOf(row.name, groups);
      for (const [g, members] of subject.groups) {
        const other = theirs.groups.get(g);
        if (!other) continue;
        const sameMember = members.size === 1 && other.size === 1 && [...members][0] === [...other][0];
        const wholeGroup = other.size === 0;
        const clear = subject.clear && theirs.clear && (sameMember || wholeGroup);
        score = Math.max(score, clear ? (sameMember ? 0.98 : 0.96) : 0.8);
      }
    }
    if (score > 0) found.push({ row, score });
  }
  return decide(value, ranked(found), sure && !list.partial, (t) => t.name);
}

export const matchExpenseType = (list: Loaded<TypeRow>, text: AiField<string>) => matchType(list, text, EXPENSE_GROUPS);
export const matchPaymentType = (list: Loaded<TypeRow>, text: AiField<string>) => matchType(list, text, PAYMENT_GROUPS);
