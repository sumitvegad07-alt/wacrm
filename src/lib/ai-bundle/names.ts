// Reads a name into comparable words.
//
// Two names are THE SAME only when these words are equal one by one, in order. Only
// this is forgiven: capital letters, punctuation that says nothing, spaces, and an equal measure in
// another unit (500 g, 0.5 kg, 500 gm). Whatever is looser than that lives in `key`,
// which may suggest a candidate and must never confirm one.

import { asciiDigits, commonFraction } from './clean';

export interface Token {
  /** What has to be equal. A measure is written in one base unit, behind a mark. */
  text: string;
  /** How a word sounds, for finding candidates only. */
  key: string;
  /** Numbers and measures are compared apart from words when looking for candidates. */
  number: boolean;
  /** A measure's number as written: "100" for "100 g". */
  written: string;
}

const UNITS: [words: string, base: string, factor: number][] = [
  ['quintals?|qtl', 'mg', 100_000_000],
  ['kgs?|kilos?|kilograms?', 'mg', 1_000_000],
  ['g|gms?|grams?|grms?', 'mg', 1000],
  ['mgs?', 'mg', 1],
  ['mcg', 'mg', 0.001],
  ['l|lts?|ltrs?|lits?|litres?|liters?', 'ml', 1000],
  ['mls?|millilitres?|milliliters?', 'ml', 1],
  ['sq(?:uare|\\.)?\\s*mm', 'sqmm', 1],
  ['mm', 'mm', 1],
  ['cms?', 'mm', 10],
  ['m|mtrs?|meters?|metres?', 'mm', 1000],
  ['inch(?:es)?', 'inch', 1],
  ['ft|feet|foot', 'ft', 1],
  ['w|watts?', 'w', 1],
  ['v|volts?', 'v', 1],
  ['hp', 'hp', 1],
  ['pcs?|pieces?|nos', 'pc', 1],
  ['%|percent', '%', 1],
];
const UNIT = UNITS.map(([words]) => words).join('|');
const UNIT_OF = UNITS.map(([words, base, factor]) => ({ is: new RegExp(`^(?:${words})$`), base, factor }));

const PLAIN_NUMBER = '\\d+(?:\\.\\d+)?';
/** Not in the middle of a code, a decimal, a fraction or "1,5". */
const STARTS = '(?<![\\p{L}\\p{M}\\d.,/])';
const MEASURE = new RegExp(`${STARTS}((?:\\d+\\s+)?\\d+/\\d+|${PLAIN_NUMBER})\\s*(${UNIT})(?![\\p{L}\\p{M}\\d])`, 'gu');
/** The x in "10x20", "100g x 12" and "M8x20". Any other x is a letter of the name. */
const TIMES = new RegExp(`${STARTS}(m?${PLAIN_NUMBER}\\s*(?:${UNIT})?)\\s*[x×*]\\s*(?=\\d)`, 'gu');
const MARK = '\u0001';
const FRACTIONS = '½⅓⅔¼¾⅛⅜⅝⅞';
const FRACTION = new RegExp(`([${FRACTIONS}])`, 'g');
/** Every quote and prime that can stand behind a number, one stroke or two. */
const TWO_STROKES = '"”“„‟″';
const ONE_STROKE = "'’‘´`′";
const STROKES = new RegExp(`([\\d${FRACTIONS}])(\\s?)([${TWO_STROKES}${ONE_STROKE}]+)(?=(\\s?[x×*]\\s?\\.?\\d)?(\\p{L})?)`, 'giu');
/** Inch, foot, or a stroke that stays in the name because its meaning is not clear. */
function strokes(whole: string, digit: string, gap: string, marks: string, times?: string, letter?: string): string {
  const beforeLetter = !times && letter !== undefined;
  if (gap && beforeLetter) return whole; // the start of a quotation: Size 6 "Gold"
  const single = [...marks].filter((m) => ONE_STROKE.includes(m)).length;
  if (marks.length === 1 ? single === 0 : marks.length === 2 && single === 2) return `${digit} inch `;
  return marks.length === 1 && !beforeLetter ? `${digit} ft ` : `${digit} ′ `;
}

/** A dot, comma or slash between two digits belongs to the word: 1.5, 1,5, 40/2. A sign
 *  is a word of its own, so <5 is not >5 and 5* is not 5. Only | separates. */
const WORDS = /\u0001\S+|[&#*′]|(?!\|)\p{S}|(?:[\p{L}\p{M}\p{N}]|(?<=\d)[.,/](?=\d))+/gu;

export function readName(text: string): Token[] {
  const written: string[] = [];
  const line = asciiDigits(text)
    .replace(/[\p{Cc}™®©]/gu, ' ')
    .replace(/[\p{Cf}\ufe0e\ufe0f]/gu, '')
    .replace(/\s+/g, ' ')
    // What NFKC would change into something else: dots, small digits, double primes.
    .replace(/\.{2,}|…/g, ' ')
    .replace(/(\d ?)mm ?²/gi, '$1sqmm ')
    .replace(/²/g, ' ^2 ')
    .replace(/³/g, ' ^3 ')
    // A minus is a dash right before a number, or after a single letter: -2.5, A-.
    .replace(/(^|[\s(])[-−–](?=\.?\d)/g, '$1 − ')
    .replace(/(?<![\p{L}\p{M}\d])(\p{L})[-−–](?=$|[\s),])/gu, '$1 − ')
    .replace(/(?<=\S)−/g, '-')
    .replace(STROKES, strokes)
    .replace(FRACTION, ' $1 ')
    .normalize('NFKC')
    .replace(/\u2044/g, '/')
    .toLowerCase()
    .replace(/['’‘´`]/g, '')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    // ".5 kg" is half a kilo. In "No.5" the dot ends a word.
    .replace(/(?<![\p{L}\p{M}\d])\.(?=\d)/gu, '0.')
    .replace(TIMES, '$1 x ')
    .replace(TIMES, '$1 x ')
    .replace(MEASURE, (whole: string, amount: string, unit: string) => {
      // 5G is a network more often than five grams. Left as written, it only equals itself.
      if (/^[2-6]g$/.test(whole)) return whole;
      const n = amount.includes('/') ? commonFraction(amount) : Number(amount);
      const known = UNIT_OF.find((u) => u.is.test(unit));
      if (n === null || !known) return whole;
      written.push(String(n));
      // 12 digits: enough to keep 1/16 apart from 0.06, too few to show rounding errors.
      return ` ${MARK}${Number((n * known.factor).toPrecision(12))}${known.base} `;
    });

  let measures = 0;
  return (line.match(WORDS) ?? []).map((word) => {
    if (word.startsWith(MARK)) return { text: word, key: word, number: true, written: written[measures++] };
    if (/^[\d.,/]+$/.test(word)) return { text: word, key: word, number: true, written: word };
    return { text: word, key: soundKey(word), number: false, written: '' };
  });
}

/** Folds the many ways an Indian word is written in Latin letters. It also folds words
 *  that are different (Vest and West), which is why it only finds candidates. */
export function soundKey(word: string): string {
  if (word === '&') return 'and';
  if (word === '+') return 'plus';
  const size = /^([2-9])xl$/.exec(word);
  if (size) return `${'x'.repeat(Number(size[1]))}l`;
  if (word.length <= 2 || /^(x+[sl]|[ivx]+)$/.test(word)) return word;
  const key = word
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/x/g, 'ks')
    .replace(/sh/g, 's')
    .replace(/ph/g, 'f')
    .replace(/([bdgkt])h/g, '$1')
    .replace(/c(?!h)|q/g, 'k')
    .replace(/ee|y/g, 'i')
    .replace(/oo|ou/g, 'u')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/(\p{L})\1+/gu, '$1');
  return key.length >= 4 ? key.replace(/s$/, '') : key;
}

/** Everyday words that a salesperson says in Hindi or Gujarati while the product list has
 *  them in English, or the other way round. Like every key, they only find candidates. */
const SAME_THING: Record<string, string> = {
  soap: 'sabun sabu',
  salt: 'namak mithu',
  tea: 'chai chaa cha chay',
  oil: 'tel',
  cashew: 'kaju',
  almond: 'badam',
  milk: 'doodh dudh',
  butter: 'makkhan makhan',
  sugar: 'cheeni chini khand',
  rice: 'chawal chaval chokha',
  turmeric: 'haldi haldar',
  chilli: 'mirch mirchi marchu',
  cumin: 'jeera jiru',
  lite: 'light',
  white: 'safed safedo',
  red: 'lal laal',
  black: 'kala kalo',
  yellow: 'peela pila pilo',
  green: 'hara lilo',
};
const THING_OF = new Map(Object.entries(SAME_THING).flatMap(([word, others]) => others.split(' ').map((o) => [soundKey(o), soundKey(word)] as const)));

/** The same words with one key for both languages. For products, not for people. */
export function inOneLanguage(tokens: Token[]): Token[] {
  return tokens.map((t) => (t.number ? t : { ...t, key: THING_OF.get(t.key) ?? t.key }));
}

/** How alike two sounds are, 0 when not alike. */
export function similarity(a: string, b: string): number {
  if (a === b) return 0.95;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.length >= 3 && long.startsWith(short)) return 0.7;
  const allowed = short.length >= 8 ? 2 : short.length >= 4 ? 1 : 0;
  return allowed && withinEdits(short, long, allowed) ? 0.75 : 0;
}

/** Levenshtein, also counting two swapped neighbours as one mistake. */
function withinEdits(a: string, b: string, max: number): boolean {
  if (b.length - a.length > max) return false;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      row.push(cost);
      if (cost < least) least = cost;
    }
    if (least > max) return false;
    before = last;
    last = row;
  }
  return last[b.length] <= max;
}
