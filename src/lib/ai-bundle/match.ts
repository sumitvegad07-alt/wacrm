// Finds the customer, product or type that was meant. Ordinary code, no AI.
//
// The one rule above all others: a wrong confident match ships the wrong goods, a
// missing match costs one tap. So `matched` needs every word on both sides to agree
// (spelling differences that come from writing Hindi and Gujarati in Latin letters
// are allowed), every size and number to agree, and nobody else to fit as well.
// Everything that is only similar is `choose`, and the person picks.

import type { AiCandidate, AiField, AiMatch, AiPartyMatch } from './contract';
import { asciiDigits, tenDigits } from './clean';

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
/** `partial`: the list was too long to load whole, so "nobody else fits" is unknown. */
export interface Loaded<T> {
  rows: T[];
  partial: boolean;
}

const MAX_CANDIDATES = 5;
/** Scores of a full match. Anything less stays at LIKELY or below, which is the gap. */
const EXACT = 1;
const FULL = 0.95;
const LIKELY = 0.85;
const REASONABLE = 0.5;
/** Of the names that are only similar, this many are compared in detail. */
const MAX_LOOKED_AT = 300;

const NONE = (text: string | null): AiMatch => ({ text, status: 'none', id: null, candidates: [] });

// ------------------------------------------------------------ normalising

const UNITS: [RegExp, string, number][] = [
  [/^(kgs?|kilos?|kilograms?)$/, 'g', 1000],
  [/^(g|gms?|grams?|grms?)$/, 'g', 1],
  [/^(mg|mgs)$/, 'g', 0.001],
  [/^(l|lts?|ltrs?|lits?|litres?|liters?)$/, 'ml', 1000],
  [/^(ml|mls|millilitres?|milliliters?)$/, 'ml', 1],
  [/^(mm)$/, 'mm', 1],
  [/^(cms?)$/, 'mm', 10],
  [/^(mtrs?|meters?|metres?)$/, 'mm', 1000],
  [/^(inch|inches)$/, 'inch', 1],
  [/^(ft|feet|foot)$/, 'ft', 1],
  [/^(w|watts?)$/, 'w', 1],
  [/^(v|volts?)$/, 'v', 1],
  [/^(hp)$/, 'hp', 1],
  [/^(pcs?|pieces?|nos)$/, 'pc', 1],
];
const UNIT_WORDS =
  'kgs?|kilos?|kilograms?|g|gms?|grams?|grms?|mgs?|l|lts?|ltrs?|lits?|litres?|liters?|mls?|millilitres?|milliliters?|mm|cms?|mtrs?|meters?|metres?|inch(?:es)?|ft|feet|foot|w|watts?|v|volts?|hp|pcs?|pieces?|nos';
const MEASURE = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT_WORDS})(?![\\p{L}\\p{M}])`, 'gu');

/** The x in "10x20" and "100g x 12". Any other x is a letter of the name. */
const BETWEEN_NUMBERS = new RegExp(`(\\d(?:\\s*(?:${UNIT_WORDS}))?)\\s*[x×*]\\s*(?=\\d)`, 'gu');

/** Words about packing or courtesy that do not tell two records apart. */
const NOISE = {
  product: new Set(['packet', 'pkt', 'pcs', 'pc', 'piece', 'pieces', 'nos', 'the', 'and', 'of']),
  party: new Set(['the', 'and', 'sri', 'mr', 'mrs', 'pvt', 'private', 'ltd', 'limited']),
};
type Noise = keyof typeof NOISE;

interface Name {
  words: string[];
  /** The words as they sound. */
  keys: string[];
  /** Sizes such as "100g", sorted, so "12 x 100g" is "100g x 12". */
  sizes: string[];
  /** Numbers without a unit, in the order they are written. */
  numbers: string[];
  /** The same sizes as plain numbers in their written unit: "100", "1". */
  sizeNumbers: string[];
}

const round = (n: number) => String(Math.round(n * 1000) / 1000);

export function readName(text: string, noise: Noise): Name {
  const sizes: string[] = [];
  const sizeNumbers: string[] = [];
  const rest = asciiDigits(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/\bm\s*\/\s*s\b\.?/g, ' ')
    .replace(/(\d)\s*["”]/g, '$1 inch ')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d+)\s*\/\s*(2|3|4|8|16)(?!\d)/g, (_, a: string, b: string) => round(Number(a) / Number(b)))
    .replace(BETWEEN_NUMBERS, '$1 ')
    .replace(/\+/g, ' plus ')
    .replace(MEASURE, (_, n: string, unit: string) => {
      const known = UNITS.find(([pattern]) => pattern.test(unit));
      if (!known) return ' ';
      sizes.push(round(Number(n) * known[2]) + known[1]);
      sizeNumbers.push(round(Number(n)));
      return ' ';
    });

  const words: string[] = [];
  const numbers: string[] = [];
  for (const token of rest.match(/\d+(?:\.\d+)?|[\p{L}\p{M}]+/gu) ?? []) {
    if (/^\d/.test(token)) numbers.push(round(Number(token)));
    else words.push(token);
  }
  const useful = words.filter((w) => !NOISE[noise].has(w) && !NOISE[noise].has(soundKey(w)));
  // "MR Enterprise" without its MR could be any enterprise, so it keeps all its words.
  const kept = useful.some((w) => weight(soundKey(w)) === 1) ? useful : words;
  return { words: kept, keys: kept.map(soundKey), sizes: sizes.sort(), numbers, sizeNumbers };
}

/** Only the differences of writing the same Indian word in Latin letters: long and
 *  short vowels, doubled letters, sh/s, v/w, z/j. Not a general sound code: "butter"
 *  and "batter" stay apart. One and two letter words ("G", "XL") are left alone. */
export function soundKey(word: string): string {
  if (word.length <= 2) return word;
  return word
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/sh/g, 's')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/(\p{L})\1+/gu, '$1');
}

function similarity(a: string, b: string, ka = soundKey(a), kb = soundKey(b)): number {
  if (a === b) return 1;
  if (ka === kb) return 0.95;
  const [short, long] = ka.length < kb.length ? [ka, kb] : [kb, ka];
  if (short.length >= 3 && long.startsWith(short)) return 0.7;
  const allowed = short.length >= 8 ? 2 : short.length >= 4 ? 1 : 0;
  return allowed && withinEdits(short, long, allowed) ? 0.75 : 0;
}

/** Levenshtein, also counting two swapped neighbours as one mistake. */
function withinEdits(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      row.push(cost);
    }
    if (row.every((cost) => cost > max)) return false;
    before = last;
    last = row;
  }
  return last[b.length] <= max;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const sorted = (list: string[]) => [...list].sort();

/** 1 when all sizes and numbers agree, otherwise how much the likeness is worth. */
function numbersAgree(text: Name, other: Name): number {
  if (same(text.sizes, other.sizes) && same(text.numbers, other.numbers)) return 1;
  const a = sorted([...text.sizeNumbers, ...text.numbers]);
  const b = sorted([...other.sizeNumbers, ...other.numbers]);
  // "Parle G 100" for "Parle G 100g": likely, but 100 could be a price or a count.
  // Only when one side left the unit out: "100g" and "100ml" are two products.
  if (same(a, b) && (text.sizes.length === 0 || other.sizes.length === 0)) return 0.98;
  if (a.length === 0) return 0.95; // the size was not said
  if (b.length === 0) return 0.85; // the size is not in the list
  return 0.7; // another size
}

// ------------------------------------------------------------ searching a list

/** Weak words are in half of all names, so sharing one says little. */
const WEAK = new Set(
  ('store stores trader traders trading enterprise enterprises agency agencies shop mart kirana general provision ' +
    'medical company co sons brothers bhai ben centre center distributor distributors sales marketing supermarket ' +
    'and new pack box bottle').split(' ').map(soundKey),
);
const weight = (key: string) => (key.length === 1 ? 0.4 : WEAK.has(key) ? 0.25 : 1);

const totalWeight = (keys: string[]) => keys.reduce((sum, k) => sum + weight(k), 0);
/** What was said counts more than what the list says on top of it. */
const likeness = (ofWanted: number, ofName: number) => 0.65 * ofWanted + 0.35 * ofName;

export interface Scored<T> {
  row: T;
  score: number;
}

/** A list prepared once and searched for every order line. */
export class NameIndex<T extends { id: string }> {
  private readonly entries: { row: T; name: Name; weight: number }[] = [];
  private readonly byWord = new Map<string, number[]>();
  /** The sound of each known word, worked out once. */
  private readonly sounds = new Map<string, string>();
  private readonly byJoined = new Map<string, number[]>();
  private readonly similar = new Map<string, { word: string; score: number }[]>();

  constructor(rows: T[], nameOf: (row: T) => string | null, private readonly noise: Noise) {
    for (const row of rows) {
      const name = readName(nameOf(row) ?? '', noise);
      if (name.words.length + name.numbers.length + name.sizes.length === 0) continue;
      const at = this.entries.push({ row, name, weight: totalWeight(name.keys) }) - 1;
      name.words.forEach((word, i) => {
        this.sounds.set(word, name.keys[i]);
        add(this.byWord, word, at);
      });
      add(this.byJoined, joined(name), at);
    }
  }

  /** Everything reasonable, best first. A score of FULL or more is a full match. */
  search(text: string): Scored<T>[] {
    const wanted = readName(text, this.noise);
    // How much of the wanted name each entry can cover at best. One pass over the
    // word lists, because "soap" alone may touch 20,000 products for 100 lines.
    const cover = new Float64Array(this.entries.length);
    const countedFor = new Int32Array(this.entries.length).fill(-1);
    const touched: number[] = [];
    wanted.words.forEach((word, i) => {
      const w = weight(wanted.keys[i]);
      for (const { word: known, score } of this.similarWords(word)) {
        for (const at of this.byWord.get(known) ?? []) {
          if (countedFor[at] === i) continue; // the better partner came first
          if (countedFor[at] === -1) touched.push(at);
          countedFor[at] = i;
          cover[at] += score * w;
        }
      }
    });
    const all = totalWeight(wanted.keys);
    // "ParleG" and "Parle G", "Goodday" and "Good Day", and names that are only a number.
    const toScore = new Set(this.byJoined.get(joined(wanted)) ?? []);
    const maybe: { at: number; best: number }[] = [];
    for (const at of touched) {
      const c = cover[at];
      const best = likeness(c / all, Math.min(1, c / this.entries[at].weight));
      // Whatever could be a full match is always looked at.
      if (best >= 0.9) toScore.add(at);
      else if (best >= REASONABLE) maybe.push({ at, best });
    }
    maybe.sort((a, b) => b.best - a.best);
    for (const { at } of maybe.slice(0, MAX_LOOKED_AT)) toScore.add(at);

    const found: Scored<T>[] = [];
    for (const at of toScore) {
      const { row, name } = this.entries[at];
      const score = this.score(wanted, name);
      if (score >= REASONABLE) found.push({ row, score });
    }
    return found.sort((a, b) => b.score - a.score);
  }

  private similarWords(word: string): { word: string; score: number }[] {
    let list = this.similar.get(word);
    if (!list) {
      list = [];
      const sound = soundKey(word);
      for (const [known, knownSound] of this.sounds) {
        const score = similarity(word, known, sound, knownSound);
        if (score > 0) list.push({ word: known, score });
      }
      list.sort((a, b) => b.score - a.score);
      this.similar.set(word, list);
    }
    return list;
  }

  private score(wanted: Name, name: Name): number {
    const numbers = numbersAgree(wanted, name);
    if (numbers === 1) {
      if (same(wanted.words, name.words)) return EXACT;
      if (same(sorted(wanted.keys), sorted(name.keys)) || joined(wanted) === joined(name)) return FULL;
    } else if (joined(wanted) === joined(name)) {
      return LIKELY * numbers;
    }

    // Pair each word with its best partner, best pairs first, each word used once.
    const pairs: { i: number; j: number; s: number }[] = [];
    wanted.words.forEach((a, i) =>
      name.words.forEach((b, j) => {
        const s = similarity(a, b, wanted.keys[i], name.keys[j]);
        if (s > 0) pairs.push({ i, j, s });
      }),
    );
    pairs.sort((a, b) => b.s - a.s);
    const usedI = new Set<number>();
    const usedJ = new Set<number>();
    let hitWanted = 0;
    let hitName = 0;
    let strongHit = false;
    for (const { i, j, s } of pairs) {
      if (usedI.has(i) || usedJ.has(j)) continue;
      usedI.add(i);
      usedJ.add(j);
      hitWanted += s * weight(wanted.keys[i]);
      hitName += s * weight(name.keys[j]);
      if (weight(name.keys[j]) === 1) strongHit = true;
    }
    if (!strongHit) return 0;
    const like = likeness(hitWanted / totalWeight(wanted.keys), hitName / totalWeight(name.keys));
    return Math.min(LIKELY, like * numbers);
  }
}

/** Letters as written: with sounds, "Gel L" would fall together with "Gel". */
const joined = (n: Name) => n.words.join('') || `#${[...n.sizes, ...n.numbers].join(' ')}`;

function add(map: Map<string, number[]>, key: string, at: number): void {
  const list = map.get(key);
  if (list) list.push(at);
  else map.set(key, [at]);
}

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

// ------------------------------------------------------------ products

export function productMatcher(list: Loaded<ProductRow>): (text: AiField<string>) => AiMatch {
  const index = new NameIndex(list.rows, (p) => p.name, 'product');
  const code = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const bySku = new Map<string, ProductRow[]>();
  for (const row of list.rows) {
    const key = code(row.sku ?? '');
    if (key.length >= 3) bySku.set(key, [...(bySku.get(key) ?? []), row]);
  }
  return ({ value, sure }) => {
    if (value === null) return NONE(null);
    const byCode = bySku.get(code(value)) ?? [];
    // A code that is written inside a longer text supports a product, no more.
    const codeWords = value.split(/[\s,;:()[\]]+/).map(code).filter((w) => /\d/.test(w) && w.length >= 4);
    const mentioned = codeWords.flatMap((w) => bySku.get(w) ?? []);
    const byName = index.search(value);
    const found = new Map<string, Scored<ProductRow>>();
    for (const row of byCode) found.set(row.id, { row, score: EXACT });
    for (const hit of byName) if (!found.has(hit.row.id)) found.set(hit.row.id, hit);
    for (const row of mentioned) if (!found.has(row.id)) found.set(row.id, { row, score: LIKELY });
    const ranked = [...found.values()].sort((a, b) => b.score - a.score);
    return decide(value, ranked, sure && !list.partial, (p, twin) => {
      const name = p.name?.trim() || p.sku || 'Unnamed';
      return twin && p.sku ? `${name} (${p.sku})` : name;
    });
  };
}

// ------------------------------------------------------------ customers and leads

function matchParties(list: Loaded<PartyRow>, name: AiField<string>, phone: AiField<string>): { match: AiMatch; score: number } {
  const text = name.value ?? phone.value;
  if (text === null) return { match: NONE(null), score: 0 };
  const label = (p: PartyRow, twin: boolean) => {
    const more = twin ? (p.person ?? (p.phone ? `...${p.phone.replace(/\D/g, '').slice(-4)}` : null)) : null;
    return more ? `${p.label} (${more})` : p.label;
  };

  const byName = name.value === null ? [] : new NameIndex(list.rows, (p) => p.label, 'party').search(name.value);
  const wanted = phone.value === null ? null : tenDigits(phone.value);
  const samePhone = wanted === null ? [] : list.rows.filter((p) => p.phone !== null && tenDigits(p.phone) === wanted);
  if (samePhone.length > 0) {
    // The phone decides, except when the name is clearly somebody else's: then one of
    // the two was misread, and the person has to say which.
    const others = byName.filter((f) => f.score >= FULL && !samePhone.some((p) => p.id === f.row.id));
    const nameFits = samePhone.some((p) => byName.some((f) => f.row.id === p.id && f.score >= FULL));
    const conflict = others.length > 0 && !nameFits;
    const found = [...samePhone.map((row) => ({ row, score: EXACT })), ...(conflict ? others.map((o) => ({ ...o, score: EXACT })) : [])];
    return { match: decide(text, found, phone.sure && !list.partial, label), score: 2 };
  }
  if (name.value === null) return { match: NONE(text), score: 0 };

  // The person behind a company: "5,000 from Ramesh". A suggestion only.
  const found = new Map(byName.map((f) => [f.row.id, f]));
  const people = list.rows.filter((p) => p.person !== null);
  for (const hit of new NameIndex(people, (p) => p.person, 'party').search(name.value)) {
    const score = Math.min(hit.score, LIKELY);
    if ((found.get(hit.row.id)?.score ?? 0) < score) found.set(hit.row.id, { row: hit.row, score });
  }
  const ranked = [...found.values()].sort((a, b) => b.score - a.score);
  return { match: decide(text, ranked, name.sure && !list.partial, label), score: ranked[0]?.score ?? 0 };
}

const RANK = { matched: 2, choose: 1, none: 0 } as const;

/** Leads are only handed in for a quotation. On a tie the customer wins. */
export function matchParty(contacts: Loaded<PartyRow>, leads: Loaded<PartyRow>, name: AiField<string>, phone: AiField<string>): AiPartyMatch {
  const contact = matchParties(contacts, name, phone);
  const lead = matchParties(leads, name, phone);
  const byRank = RANK[lead.match.status] - RANK[contact.match.status];
  const useLead = byRank > 0 || (byRank === 0 && lead.score > contact.score);
  return useLead ? { ...lead.match, partyType: 'lead' } : { ...contact.match, partyType: 'contact' };
}

// ------------------------------------------------------------ expense and payment types

/** The same thing in other words. `general` words name the whole group: a "Fuel" type
 *  is right for petrol. Two different members are not the same: diesel is not petrol. */
interface Group {
  general: string[];
  members: string[][];
}
const EXPENSE_GROUPS: Group[] = [
  { general: ['fuel'], members: [['petrol'], ['diesel'], ['cng']] },
  { general: ['food', 'meal', 'meals', 'khana', 'jaman'], members: [['lunch'], ['dinner'], ['breakfast', 'nasta', 'nashta'], ['tea', 'chai'], ['snacks', 'snack']] },
  { general: ['travel', 'travelling', 'traveling', 'conveyance', 'transport', 'ticket', 'bhada', 'fare'], members: [['bus'], ['train', 'railway'], ['taxi', 'cab', 'ola', 'uber'], ['auto', 'rickshaw', 'riksha'], ['flight', 'air']] },
  { general: ['hotel', 'lodging', 'lodge', 'accommodation', 'stay', 'guest house'], members: [] },
  { general: ['toll', 'fastag', 'toll tax'], members: [] },
  { general: ['parking'], members: [] },
  { general: ['mobile', 'recharge', 'phone', 'telephone', 'internet'], members: [] },
  { general: ['repair', 'repairs', 'maintenance', 'puncture', 'servicing'], members: [] },
  { general: ['stationery', 'stationary', 'xerox', 'printing'], members: [] },
  { general: ['courier', 'parcel'], members: [] },
];
const PAYMENT_GROUPS: Group[] = [
  { general: ['cash', 'rokda', 'rokad', 'nakad', 'nagad'], members: [] },
  { general: ['cheque', 'check', 'chq', 'cheq'], members: [] },
  { general: ['upi', 'bhim', 'qr'], members: [['gpay', 'google pay', 'googlepay', 'g pay'], ['phonepe', 'phone pe', 'phonepay', 'phone pay'], ['paytm', 'pay tm']] },
  { general: ['bank transfer', 'bank', 'online', 'net banking', 'netbanking', 'online transfer'], members: [['neft'], ['rtgs'], ['imps']] },
  { general: ['card', 'swipe'], members: [['credit card', 'credit'], ['debit card', 'debit']] },
];
const TYPE_NOISE = /\b(expenses?|allowances?|charges?|bills?|kharch|kharcho|payments?|paid|by|amount|the)\b/g;

const plain = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(TYPE_NOISE, ' ').replace(/\s+/g, ' ').trim();

/** Which groups a text speaks of, and which member of each (null: the group itself). */
function groupsOf(text: string, groups: Group[]): Map<number, Set<number>> {
  const padded = ` ${plain(text)} `;
  const found = new Map<number, Set<number>>();
  groups.forEach(({ general, members }, g) => {
    const inText = (word: string) => padded.includes(` ${word} `);
    const hit = members.flatMap((aliases, m) => (aliases.some(inText) ? [m] : []));
    if (hit.length > 0 || general.some(inText)) found.set(g, new Set(hit));
  });
  return found;
}

function matchType(list: Loaded<TypeRow>, text: AiField<string>, groups: Group[]): AiMatch {
  const { value, sure } = text;
  if (value === null) return NONE(null);
  const wanted = plain(value);
  const wantedGroups = groupsOf(value, groups);
  const found: Scored<TypeRow>[] = [];
  const byName = new Map(new NameIndex(list.rows, (t) => plain(t.name) || t.name, 'product').search(wanted || value).map((f) => [f.row.id, f.score]));

  for (const row of list.rows) {
    let score = byName.get(row.id) ?? 0;
    if (plain(row.name) === wanted && wanted) score = EXACT;
    else {
      const rowGroups = groupsOf(row.name, groups);
      for (const [g, members] of wantedGroups) {
        const theirs = rowGroups.get(g);
        if (!theirs) continue;
        const sameMember = members.size === 1 && theirs.size === 1 && [...members][0] === [...theirs][0];
        const wholeGroup = theirs.size === 0;
        // One subject on each side, and theirs is the same or the wider one.
        const clear = (sameMember || wholeGroup) && wantedGroups.size === 1 && rowGroups.size === 1;
        score = Math.max(score, clear ? (sameMember ? 0.98 : 0.96) : 0.8);
      }
    }
    if (score > 0) found.push({ row, score });
  }
  found.sort((a, b) => b.score - a.score);
  return decide(value, found, sure && !list.partial, (t) => t.name);
}

export const matchExpenseType = (list: Loaded<TypeRow>, text: AiField<string>) => matchType(list, text, EXPENSE_GROUPS);
export const matchPaymentType = (list: Loaded<TypeRow>, text: AiField<string>) => matchType(list, text, PAYMENT_GROUPS);
