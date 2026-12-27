// A list of names, prepared once and searched for every order line.
//
// A score of FULL or more means the name is the same. Everything else is capped at
// LIKELY, so a similar name can be suggested but can never look like the same one.

import { inOneLanguage, readName, similarity, soundKey, type Token } from './names';

export const EXACT = 1;
/** The same after leaving out courtesy words. */
export const FULL = 0.95;
export const LIKELY = 0.85;
/** On the scale of LIKELY: about half of the name agrees. */
const REASONABLE = 0.42;
/** Only this many words of one line are used to look for similar names. */
const MAX_WORDS = 12;
/** Of the names that are only similar, this many are compared in detail. */
const MAX_LOOKED_AT = 200;
/** Characters read between two looks at the clock, a few milliseconds of work. */
const CLOCK_EVERY = 20_000;

/** Says when the time for matching is over. */
export interface MatchClock {
  late(): boolean;
}
export const NO_LIMIT: MatchClock = { late: () => false };

/** Words that people leave out, each at its own end of a business name. In the middle
 *  they are part of it: Raj Shree is not Raj. Mr and Mrs are not here: two people. */
const COURTESY_FRONT = new Set(['messrs', 'shree', 'shri', 'sri']);
const COURTESY_END = new Set(['pvt', 'private', 'ltd', 'limited']);

/** Weak words are in half of all names, so sharing one says little. */
const WEAK = new Set(
  ('store trader trading enterprise agency agencies shop mart kirana general provision medical company co sons bros ' +
    'brothers bhai ben centre center distributor sales marketing supermarket and plus new pack packet box bottle mr mrs ' +
    'x shree pvt private ltd limited messrs').split(' ').map(soundKey),
);
const weight = (t: Token) => (WEAK.has(t.key) ? 0.25 : t.text.length === 1 ? 0.4 : 1);
const totalWeight = (words: Token[]) => words.reduce((sum, w) => sum + weight(w), 0);
/** What was said counts more than what the list says on top of it. */
const likeness = (ofWanted: number, ofName: number) => 0.65 * ofWanted + 0.35 * ofName;

export interface Scored<T> {
  row: T;
  score: number;
}
export interface Found<T> {
  hits: Scored<T>[];
  /** Not everything was compared, so nothing here may be confirmed. */
  cut: boolean;
}

/** The sizes and numbers of a name, in an order that does not matter. */
interface Sizes {
  count: number;
  texts: string;
  written: string;
}

interface Entry<T> {
  row: T;
  words: Token[];
  numbers: Sizes;
  weight: number;
}
interface Known {
  key: string;
  letters: number;
  entries: number[];
}

const spell = (tokens: Token[]) => tokens.map((t) => t.text).join(' ');
const glue = (tokens: Token[]) => tokens.map((t) => t.text).join('');

export class NameIndex<T extends { id: string }> {
  private readonly entries: Entry<T>[] = [];
  private readonly bySpelling = new Map<string, number[]>();
  private readonly byCore = new Map<string, number[]>();
  private readonly byGlue = new Map<string, number[]>();
  private readonly byKey = new Map<string, Known>();
  /** The known words by first letter: a typo in the first letter is not looked for. */
  private readonly byFirst = new Map<string, Known[]>();
  private readonly similar = new Map<string, { known: Known; score: number }[]>();
  private incomplete = false;

  constructor(rows: T[], nameOf: (row: T) => string | null, private readonly kind: 'product' | 'party', private readonly clock: MatchClock = NO_LIMIT) {
    // The clock is looked at after so much text, because a name can be of any length.
    let unchecked = CLOCK_EVERY;
    for (let i = 0; i < rows.length; i++) {
      const name = nameOf(rows[i]) ?? '';
      unchecked += name.length + 50;
      if (unchecked >= CLOCK_EVERY) {
        unchecked = 0;
        if (clock.late()) {
          this.incomplete = true;
          return;
        }
      }
      const tokens = this.read(name);
      if (tokens.length === 0) continue;
      const words = tokens.filter((t) => !t.number);
      const at = this.entries.push({ row: rows[i], words, numbers: sizesOf(tokens), weight: totalWeight(words) }) - 1;
      add(this.bySpelling, spell(tokens), at);
      const core = this.core(tokens);
      if (core) add(this.byCore, core, at);
      add(this.byGlue, glue(tokens), at);
      if (words.length > 0 && words.length < tokens.length) add(this.byGlue, glue(words), at);
      for (const { key } of words) {
        let known = this.byKey.get(key);
        if (!known) {
          this.byKey.set(key, (known = { key, letters: letterBits(key), entries: [] }));
          const first = this.byFirst.get(key[0]);
          if (first) first.push(known);
          else this.byFirst.set(key[0], [known]);
        }
        if (known.entries.at(-1) !== at) known.entries.push(at);
      }
    }
  }

  private read(text: string): Token[] {
    if (this.kind === 'product') return inOneLanguage(readName(text));
    return readName(text.replace(/\bm\s*\/\s*s\b\.?/gi, ' messrs '));
  }

  /** The name without courtesy words, or null when too little is left: "Shree Traders"
   *  is not every "Traders". */
  private core(tokens: Token[]): string | null {
    if (this.kind !== 'party') return null;
    let from = 0;
    let to = tokens.length;
    while (from < to && COURTESY_FRONT.has(tokens[from].text)) from++;
    while (to > from && COURTESY_END.has(tokens[to - 1].text)) to--;
    const rest = tokens.slice(from, to);
    return rest.some((t) => !t.number && weight(t) === 1) ? spell(rest) : null;
  }

  search(text: string): Found<T> {
    const tokens = this.read(text);
    const found = new Map<number, number>();
    for (const at of this.bySpelling.get(spell(tokens)) ?? []) found.set(at, EXACT);
    const core = this.core(tokens);
    for (const at of (core && this.byCore.get(core)) || []) if (!found.has(at)) found.set(at, FULL);

    const cut = this.clock.late() || !this.findSimilar(tokens, found) || this.incomplete;
    const hits = [...found].map(([at, score]) => ({ row: this.entries[at].row, score }));
    return { hits: hits.sort((a, b) => b.score - a.score), cut };
  }

  /** Adds what is only alike. False when the time ran out. */
  private findSimilar(tokens: Token[], found: Map<number, number>): boolean {
    const words = tokens.filter((t) => !t.number).slice(0, MAX_WORDS);
    const numbers = sizesOf(tokens);

    // How much of the wanted name each entry can cover at best. One pass over the word
    // lists, because "soap" alone may touch 20,000 products for each of 100 lines.
    const cover = new Float64Array(this.entries.length);
    const countedFor = new Int32Array(this.entries.length).fill(-1);
    const touched: number[] = [];
    for (let i = 0; i < words.length; i++) {
      if (this.clock.late()) return false;
      const w = weight(words[i]);
      for (const { known, score } of this.similarWords(words[i].key)) {
        for (const at of known.entries) {
          if (countedFor[at] === i) continue; // the better partner came first
          if (countedFor[at] === -1) touched.push(at);
          countedFor[at] = i;
          cover[at] += score * w;
        }
      }
    }

    const all = totalWeight(words);
    const maybe: { at: number; best: number }[] = [];
    for (const at of touched) {
      const best = likeness(cover[at] / all, Math.min(1, cover[at] / this.entries[at].weight));
      if (LIKELY * best >= REASONABLE) maybe.push({ at, best: best * numbersAgree(numbers, this.entries[at].numbers) });
    }
    maybe.sort((a, b) => b.best - a.best);
    for (const { at } of maybe.slice(0, MAX_LOOKED_AT)) {
      if (found.has(at)) continue;
      if (this.clock.late()) return false;
      const score = this.score(words, numbers, this.entries[at]);
      if (score >= REASONABLE) found.set(at, score);
    }

    // "ParleG" and "Parle G", "7up" and "7 up": the same letters with other spaces.
    if (words.length > 0) {
      for (const at of new Set([...(this.byGlue.get(glue(tokens)) ?? []), ...(this.byGlue.get(glue(words)) ?? [])])) {
        const score = LIKELY * numbersAgree(numbers, this.entries[at].numbers);
        if ((found.get(at) ?? 0) < score) found.set(at, score);
      }
    }
    return true;
  }

  private similarWords(key: string): { known: Known; score: number }[] {
    let list = this.similar.get(key);
    if (!list) {
      list = [];
      const letters = letterBits(key);
      for (const known of this.byFirst.get(key[0]) ?? []) {
        // Two typos change at most four letters. This skips nearly every word for the
        // price of one comparison, except where one word is the start of the other.
        const near = Math.abs(known.key.length - key.length) <= 2 && bitCount(known.letters ^ letters) <= 4;
        if (!near && !known.key.startsWith(key) && !key.startsWith(known.key)) continue;
        const score = similarity(key, known.key);
        if (score > 0) list.push({ known, score });
      }
      list.sort((a, b) => b.score - a.score);
      this.similar.set(key, list);
    }
    return list;
  }

  private score(words: Token[], numbers: Sizes, entry: Entry<T>): number {
    // Pair each word with its best partner, best pairs first, each word used once.
    const pairs: { i: number; j: number; s: number }[] = [];
    words.forEach((a, i) =>
      entry.words.forEach((b, j) => {
        const s = a.text === b.text ? 1 : similarity(a.key, b.key);
        if (s > 0) pairs.push({ i, j, s });
      }),
    );
    pairs.sort((a, b) => b.s - a.s);
    const usedI = new Set<number>();
    const usedJ = new Set<number>();
    let ofWanted = 0;
    let ofName = 0;
    let strongHit = false;
    for (const { i, j, s } of pairs) {
      if (usedI.has(i) || usedJ.has(j)) continue;
      usedI.add(i);
      usedJ.add(j);
      ofWanted += s * weight(words[i]);
      ofName += s * weight(entry.words[j]);
      strongHit ||= weight(entry.words[j]) === 1;
    }
    if (!strongHit) return 0;
    return LIKELY * likeness(ofWanted / totalWeight(words), ofName / entry.weight) * numbersAgree(numbers, entry.numbers);
  }
}

function sizesOf(tokens: Token[]): Sizes {
  const numbers = tokens.filter((t) => t.number);
  const list = (of: (t: Token) => string) => numbers.map(of).sort().join(' ');
  return { count: numbers.length, texts: list((t) => t.text), written: list((t) => t.written) };
}

/** How well sizes and numbers fit, only to put the better candidate first. */
function numbersAgree(a: Sizes, b: Sizes): number {
  if (a.texts === b.texts) return 1;
  if (a.count === 0) return 0.95; // the size was not said
  if (a.written === b.written) return 0.93; // 100 for 100g
  if (b.count === 0) return 0.88; // the size is not in the list
  return 0.8; // another size
}

function letterBits(word: string): number {
  let bits = 0;
  for (let i = 0; i < word.length; i++) bits |= 1 << (word.charCodeAt(i) & 31);
  return bits;
}

function bitCount(n: number): number {
  let count = 0;
  for (; n !== 0; n &= n - 1) count++;
  return count;
}

function add(map: Map<string, number[]>, key: string, at: number): void {
  const list = map.get(key);
  if (list) list.push(at);
  else map.set(key, [at]);
}
