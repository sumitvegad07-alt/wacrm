// Turns the model's text into safe values: right shape, right range, or null.
// Whatever does not hold up is null or "please check", never a confident wrong value.

import { AI_LEAVE_PARTS, AI_MOODS, AI_PRIORITIES, type AiExtra, type AiField, type AiLeaveDay, type AiMood, type AiPriority, type AiRecordType } from './contract';
import type { RawField, RawResults } from './schemas';

export const MAX_LINES = 100;
const MAX_EXTRAS = 10;
export const MAX_ITEMS = 20;
const MAX_LEAVE_DAYS = 62;
const DAY_MS = 86_400_000;
const OLD_EXPENSE_DAYS = 60;
const FAR_PAYMENT_DAYS = 366;
const MAX_AMOUNT = 9_999_999_999.99;
const MAX_QUANTITY = 1_000_000;
const MAX_READING = 9_999_999;

const nothing = { value: null, sure: false } as const;

/** Gujarati and Hindi digits become 0 to 9. */
export function asciiDigits(text: string): string {
  return text.replace(/[०-९૦-૯]/g, (d) => String((d.charCodeAt(0) - 0x0966) % 0x80));
}

export function cleanText(raw: RawField, max: number): AiField<string> {
  const text = (raw.value ?? '')
    .normalize('NFC')
    // Control and invisible direction characters.
    .replace(/[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return nothing;
  const letters = [...text];
  // A cut value is not what was read, so the person must look at it.
  if (letters.length > max) return { value: letters.slice(0, max).join('').trim(), sure: false };
  return { value: text, sure: raw.sure };
}

/** What people write before the ten digits, alone or together: 0091, 91, 0, 910. */
const DIAL_PREFIX = /^(?:0091|091|91)?0?(?=[1-9]\d{9}$)/;

/** A plus that is not +91 starts the number of another country. A plus between two
 *  numbers does not. */
const FOREIGN = /(?<!\d\s?)\+(?!\s*91)\s*\d/;
const PHONE_LABEL = /^(ph|phone|m|mo|mob|mobile|tel|no)\d+$/i;

/** The digits, without those inside a code such as a GST number. */
function phoneDigits(text: string): string {
  return asciiDigits(text)
    .replace(/[\p{L}\p{M}\d]+/gu, (word) => (/\p{L}/u.test(word) && !PHONE_LABEL.test(word) ? ' ' : word))
    .replace(/\D/g, '');
}

/** Ten digits, or null when it is not an Indian mobile or landline number. */
export function tenDigits(text: string): string | null {
  if (FOREIGN.test(asciiDigits(text))) return null;
  const digits = phoneDigits(text).replace(DIAL_PREFIX, '');
  return /^[1-9]\d{9}$/.test(digits) ? digits : null;
}

/** The first number of two that were written one after the other. */
function firstOfTwo(digits: string): string | null {
  for (const length of [10, 11, 12, 13]) {
    const one = tenDigits(digits.slice(0, length));
    const start = digits.length - 10;
    if (one && /^[6-9]/.test(one) && start >= length && !(length === 10 && /^91/.test(one) && digits.length >= 22)) return one;
  }
  return null;
}

export function cleanPhone(raw: RawField): AiField<string> {
  const { value, sure } = cleanText(raw, 60);
  if (!value) return nothing;
  const digits = phoneDigits(value);
  const whole = tenDigits(value);
  // 91 and eight digits: a real number of ten, or +91 and a number with two missing.
  if (whole) return { value: whole, sure: sure && !(digits.length === 10 && digits.startsWith('91')) };
  // Two numbers in one field: the first good one, but the person looks.
  for (const piece of value.split(/[/,;|&]|\bor\b/i)) {
    const one = tenDigits(piece);
    if (one) return { value: one, sure: false };
  }
  const foreign = FOREIGN.test(asciiDigits(value));
  const first = foreign ? null : firstOfTwo(digits);
  if (first) return { value: first, sure: false };
  if (digits.length < 5 || digits.length > 15) return nothing;
  return { value: (foreign ? '+' : '') + digits, sure: false };
}

export function cleanEmail(raw: RawField): AiField<string> {
  const { value, sure } = cleanText(raw, 254);
  const email = value?.toLowerCase().replace(/^mailto:/, '') ?? '';
  return /^[^\s@,;<>()]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email) ? { value: email, sure } : nothing;
}

export function cleanPincode(raw: RawField): AiField<string> {
  const { value, sure } = cleanText(raw, 40);
  const digits = asciiDigits(value ?? '').replace(/[\s-]/g, '');
  return /^[1-9]\d{5}$/.test(digits) ? { value: digits, sure } : nothing;
}

/** "1/2", "1 1/2". Only fractions that are really used for sizes and amounts: 40/2 is
 *  the name of a thread and 6/2 the name of a cable. Otherwise null. */
export function commonFraction(text: string): number | null {
  const m = /^(?:(\d+)\s+)?(\d+)\/(2|3|4|8|16|32)$/.exec(text.trim());
  if (!m || Number(m[2]) === 0 || Number(m[2]) >= Number(m[3])) return null;
  return Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]);
}

/** A plain, Indian grouped or western grouped number. Anything else is null: "1,5"
 *  could be 1.5 or 15, and guessing between the two is how a wrong amount gets in. */
export function parseNumber(text: string): number | null {
  const bare = withoutCurrency(text);
  if (!/^(\d+|\d{1,2}(,\d{2})*,\d{3}|\d{1,3}(,\d{3})+)?(\.\d+)?$/.test(bare) || !/\d/.test(bare)) return null;
  const n = Number(bare.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function withoutCurrency(text: string): string {
  return asciiDigits(text)
    .toLowerCase()
    .trim()
    .replace(/^(₹|(rs|inr|rupees?)\b\.?|(rs|inr)\.?(?=\s*[\d.]))\s*/, '')
    .replace(/\s*\bonly\W*$/, '')
    // The ways to close an amount on an Indian bill: 5000/-  5000/=  5000=00  5000-
    .replace(/\s*(\/[-=]|=00|=|\.?-)$/, '')
    .replace(/\s*(₹|(rs|inr|rupees?)\.?)$/, '')
    .trim();
}

/** 5.000 on a bill is five thousand: nobody writes paise with three digits. */
const DOTTED_THOUSANDS = /^[1-9]\d{0,2}(\.\d{3})+$/;

export function cleanAmount(raw: RawField): AiField<number> {
  const { value, sure } = cleanText(raw, 40);
  if (value === null) return nothing;
  const bare = withoutCurrency(value);
  const dotted = DOTTED_THOUSANDS.test(bare);
  const n = dotted ? Number(bare.replace(/\./g, '')) : parseNumber(value);
  if (n === null) return nothing;
  const amount = Math.round(n * 100) / 100;
  if (amount <= 0 || amount > MAX_AMOUNT) return nothing;
  return { value: amount, sure: sure && !dotted && Math.abs(amount - n) < 1e-6 };
}

export function cleanQuantity(raw: RawField): AiField<number> {
  const { value, sure } = cleanText(raw, 40);
  if (value === null) return nothing;
  const written = asciiDigits(value).replace(/([½⅓⅔¼¾⅛⅜⅝⅞])/g, ' $1').normalize('NFKC').replace(/\s*\u2044\s*/g, '/');
  const n = parseNumber(value) ?? commonFraction(written);
  if (n === null) return nothing;
  const quantity = Math.round(n * 1000) / 1000;
  if (quantity <= 0 || quantity > MAX_QUANTITY) return nothing;
  // "10 rs" is a price that landed in the wrong field, or a pack of that price.
  const money = /₹|rs|inr|rupee|\/[-=]|=/i.test(value);
  return { value: quantity, sure: sure && !money && Math.abs(quantity - n) < 1e-6 };
}

const KM = String.raw`(?:k\.?\s?ms?\.?|kilomet(?:re|er)s?|कि\.?\s?मी\.?|किलोमीटर|કિ\.?\s?મી\.?|કિલોમીટર)`;
const KM_WORD = new RegExp(String.raw`(?<=^|[\s\p{N}])${KM}(?=\s|$)`, 'giu');
/** "KM: 10534" and "KM-10534". */
const KM_LABEL = new RegExp(String.raw`^${KM}\s*[:–-]\s*`, 'iu');

/** A kilometre reading. Zero is a real one: a new vehicle. */
export function cleanReading(raw: RawField): AiField<number> {
  const { value, sure } = cleanText(raw, 40);
  const text = (value ?? '').trim().replace(KM_LABEL, '').replace(KM_WORD, ' ').trim().replace(/\.$/, '');
  // "10 534" is one number, but it could be two, so the person looks at it.
  const split = /^\p{N}{1,3}( \p{N}{3})+$/u.test(text);
  const n = value === null ? null : parseNumber(split ? text.replace(/ /g, '') : text);
  if (n === null || n > MAX_READING) return nothing;
  const reading = Math.round(n * 10) / 10;
  return { value: reading, sure: sure && !split && Math.abs(reading - n) < 1e-6 };
}

/** An end below the start is kept as it was read, because the person must see it, but
 *  then one of the two is wrong and neither is sure. */
function cleanReadings(r: Pick<RawResults['expense'], 'odometerStart' | 'odometerEnd'>) {
  const odometerStart = cleanReading(r.odometerStart);
  const odometerEnd = cleanReading(r.odometerEnd);
  const wrong = odometerStart.value !== null && odometerEnd.value !== null && odometerEnd.value <= odometerStart.value;
  if (!wrong) return { odometerStart, odometerEnd };
  return { odometerStart: { ...odometerStart, sure: false }, odometerEnd: { ...odometerEnd, sure: false } };
}

function calendarDate(text: string): string | null {
  const t = asciiDigits(text);
  let year: number, month: number, day: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  // The last one is how the boxes of a cheque are filled in: 15012027.
  const indian = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t) ?? /^(\d\d)(\d\d)(20\d\d)$/.exec(t);
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (indian) [day, month, year] = [Number(indian[1]), Number(indian[2]), Number(indian[3])];
  else return null;
  if (year < 100) year += 2000;
  if (year < 2000 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

export function cleanDate(raw: RawField, rule: 'expense' | 'payment' | 'activity' | 'leave', today: string): AiField<string> {
  const { value, sure } = cleanText(raw, 40);
  const date = value === null ? null : calendarDate(value);
  if (!date) return nothing;
  const age = (Date.parse(today) - Date.parse(date)) / 86_400_000;
  if (rule === 'expense') {
    if (age < 0) return nothing;
    return { value: date, sure: sure && age <= OLD_EXPENSE_DAYS };
  }
  if (rule === 'activity' && age > 0) return nothing;
  return { value: date, sure: sure && Math.abs(age) <= FAR_PAYMENT_DAYS };
}

/** The model sometimes gives the date boxes of a cheque as its number. An Indian cheque
 *  number has six digits, so anything else on a cheque is for the person to look at. */
function dateAndReference(r: Pick<RawResults['payment'], 'date' | 'reference' | 'paymentType'>, today: string): { date: AiField<string>; reference: AiField<string> } {
  const date = cleanDate(r.date, 'payment', today);
  const reference = cleanText(r.reference, 60);
  if (reference.value === null || !/che(que|ck)/i.test(r.paymentType.value ?? '')) return { date, reference };
  const digits = asciiDigits(reference.value).replace(/\s/g, '');
  const boxes = /^\d{8}$/.test(digits) ? cleanDate({ value: digits, sure: true }, 'payment', today) : nothing;
  if (boxes.sure && date.value === null) return { date: { value: boxes.value, sure: false }, reference: nothing };
  if (boxes.sure && date.value === boxes.value) return { date, reference: nothing };
  return { date, reference: { value: reference.value, sure: reference.sure && /^\d{6}$/.test(digits) } };
}

function cleanExtras(raw: { label: string; value: string }[]): AiExtra[] {
  const extras: AiExtra[] = [];
  for (const one of raw) {
    if (extras.length === MAX_EXTRAS) break;
    const label = cleanText({ value: one.label, sure: true }, 40).value;
    const value = cleanText({ value: one.value, sure: true }, 200).value;
    if (label && value) extras.push({ label, value });
  }
  return extras;
}

export interface CleanLine {
  product: AiField<string>;
  quantity: AiField<number>;
  unit: AiField<string>;
}

/** Up to MAX_LINES, and whether there were more. */
function cleanLines(raw: RawResults['order']['lines']): { lines: CleanLine[]; more: boolean } {
  const lines: CleanLine[] = [];
  for (const one of raw) {
    const line = { product: cleanText(one.product, 150), quantity: cleanQuantity(one.quantity), unit: cleanText(one.unit, 30) };
    // A quantity without a product is kept: the person sees that a line was not read.
    if (line.product.value === null && line.quantity.value === null) continue;
    if (lines.length === MAX_LINES) return { lines, more: true };
    lines.push(line);
  }
  return { lines, more: false };
}

const order = (r: RawResults['order']) => {
  const { lines, more } = cleanLines(r.lines);
  const extras = cleanExtras(r.extras);
  if (more) extras.unshift({ label: 'Not read', value: `Only the first ${MAX_LINES} lines were read` });
  return {
    party: cleanText(r.party, 150),
    partyPhone: cleanPhone(r.partyPhone),
    lines,
    notes: cleanText(r.notes, 500),
    extras: extras.slice(0, MAX_EXTRAS),
  };
};

function cleanMood(raw: RawField): AiField<AiMood> {
  const { value, sure } = cleanText(raw, 40);
  const mood = AI_MOODS.find((m) => m.toLowerCase() === value?.toLowerCase());
  return mood ? { value: mood, sure } : nothing;
}

function cleanCreate(raw: RawField): 'deal' | 'quotation' | null {
  const word = (raw.value ?? '').trim().toLowerCase();
  return word === 'deal' || word === 'quotation' ? word : null;
}

/** "16:00", "4:30 pm", "9". Without am or pm the model was asked for 24 hours. */
export function cleanTime(raw: RawField): AiField<string> {
  const { value, sure } = cleanText(raw, 20);
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(am|pm)?$/i.exec(asciiDigits(value ?? '').trim());
  if (!m) return nothing;
  const half = m[3]?.toLowerCase();
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  if (minute > 59 || hour > 23 || (half && (hour < 1 || hour > 12))) return nothing;
  if (half) hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  return { value: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, sure };
}

/** Only a name that was offered, whatever the model says. */
export function oneOf(raw: RawField, choices: readonly string[]): AiField<string> {
  const { value, sure } = cleanText(raw, 100);
  const found = choices.find((c) => c.toLowerCase() === value?.toLowerCase());
  return found ? { value: found, sure } : nothing;
}

const cleanActivity = (r: RawResults['visit']['activities'][number], today: string, choices: readonly string[]) => ({
  type: oneOf(r.type, choices),
  what: cleanText(r.what, 500),
  date: cleanDate(r.date, 'activity', today),
  time: cleanTime(r.time),
  priority: oneOf(r.priority, AI_PRIORITIES).value as AiPriority | null,
  person: cleanText(r.person, 100).value,
});

/** A day, a time or a type alone is an activity too: "visit him on Monday" has little more. */
const isActivity = (a: ReturnType<typeof cleanActivity>) => a.what.value !== null || a.date.value !== null || a.time.value !== null || a.person !== null || a.type.sure;

/** The first MAX_ITEMS of a list. More than that is told, never dropped in silence. */
function firstItems<T>(items: T[], extras: AiExtra[]): { items: T[]; extras: AiExtra[] } {
  if (items.length <= MAX_ITEMS) return { items, extras };
  return { items: items.slice(0, MAX_ITEMS), extras: [{ label: 'Not read', value: `Only the first ${MAX_ITEMS} were read` }, ...extras].slice(0, MAX_EXTRAS) };
}

const expenseItem = (r: Omit<RawResults['expense'], 'extras'>, today: string) => ({
  expenseType: cleanText(r.expenseType, 80),
  amount: cleanAmount(r.amount),
  ...cleanReadings(r),
  date: cleanDate(r.date, 'expense', today),
  remarks: cleanText(r.remarks, 300),
});

const plusDays = (day: string, days: number) => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

/** The words a model may use for a part of a day. An unknown word is a full day to look at, never a sure one. */
function leavePart(raw: RawField): { part: AiLeaveDay['part']; sure: boolean } {
  const { value, sure } = cleanText(raw, 40);
  if (value === null) return { part: 'full', sure: true };
  const word = value.toLowerCase().replace(/[\s-]+/g, '_').replace(/_day$/, '');
  if (word === 'half') return { part: 'first_half', sure: false };
  const found = AI_LEAVE_PARTS.find((p) => p === word);
  return found ? { part: found, sure } : { part: 'full', sure: false };
}

/** Every day once. Days that were told twice take the later word and are for the person to look at. */
function leaveDays(spans: RawResults['leave']['spans'], today: string): { days: AiLeaveDay[]; more: boolean } {
  const days = new Map<string, AiLeaveDay>();
  let more = false;
  for (const span of spans) {
    const first = cleanDate(span.from, 'leave', today);
    const last = cleanDate(span.to, 'leave', today);
    const from = first.value ?? last.value;
    const to = last.value ?? first.value;
    if (!from || !to) continue;
    const back = to < from;
    const part = leavePart(span.part);
    const sure = first.sure && last.sure && !back && part.sure;
    const [a, b] = back ? [to, from] : [from, to];
    for (let day = a; day <= b; day = plusDays(day, 1)) {
      if (!days.has(day) && days.size >= MAX_LEAVE_DAYS) { more = true; break; }
      days.set(day, { date: day, part: part.part, sure: sure && !days.has(day) });
    }
  }
  return { days: [...days.values()].sort((x, y) => (x.date < y.date ? -1 : 1)), more };
}

const visit = (r: RawResults['visit'], today: string, choices: readonly string[]) => {
  const { lines, notes, extras: more } = order({ lines: r.lines, notes: r.notes, extras: r.extras, party: nothing, partyPhone: nothing });
  const { date, reference } = dateAndReference({ date: r.paymentDate, reference: r.paymentReference, paymentType: r.paymentType }, today);
  const { items: activities, extras } = firstItems(r.activities.map((a) => cleanActivity(a, today, choices)).filter(isActivity), more);
  return {
    lines,
    notes,
    create: cleanCreate(r.create),
    discount: cleanText(r.discount, 120),
    paymentAmount: cleanAmount(r.paymentAmount),
    paymentType: cleanText(r.paymentType, 80),
    paymentDate: date,
    paymentReference: reference,
    paymentNotes: cleanText(r.paymentNotes, 300),
    mood: cleanMood(r.mood),
    feedback: cleanText(r.feedback, 1000),
    activities,
    extras,
  };
};

const CLEANERS = {
  customer: (r: RawResults['customer']) => ({
    shopName: cleanText(r.shopName, 150),
    contactPerson: cleanText(r.contactPerson, 100),
    phone: cleanPhone(r.phone),
    email: cleanEmail(r.email),
    address: cleanText(r.address, 300),
    area: cleanText(r.area, 100),
    city: cleanText(r.city, 80),
    state: cleanText(r.state, 80),
    pincode: cleanPincode(r.pincode),
    extras: cleanExtras(r.extras),
  }),
  lead: (r: RawResults['lead']) => ({
    companyName: cleanText(r.companyName, 150),
    contactPerson: cleanText(r.contactPerson, 100),
    phone: cleanPhone(r.phone),
    email: cleanEmail(r.email),
    address: cleanText(r.address, 300),
    city: cleanText(r.city, 80),
    state: cleanText(r.state, 80),
    pincode: cleanPincode(r.pincode),
    extras: cleanExtras(r.extras),
  }),
  order,
  quotation: order,
  expense: (r: RawResults['expense'], today: string) => ({
    ...expenseItem(r, today),
    extras: cleanExtras(r.extras),
  }),
  payment: (r: RawResults['payment'], today: string) => ({
    party: cleanText(r.party, 150),
    partyPhone: cleanPhone(r.partyPhone),
    paymentType: cleanText(r.paymentType, 80),
    amount: cleanAmount(r.amount),
    ...dateAndReference(r, today),
    notes: cleanText(r.notes, 300),
    extras: cleanExtras(r.extras),
  }),
  visit,
  expenses: (r: RawResults['expenses'], today: string) => {
    // One whose amount could not be read is still an expense: the person fills it in.
    const items = r.items.filter((i) => cleanText(i.amount, 80).value !== null || cleanText(i.remarks, 300).value !== null
      || [i.expenseType, i.odometerStart, i.odometerEnd].some((x) => cleanText(x, 80).value !== null)).map((i) => expenseItem(i, today));
    return firstItems(items, cleanExtras(r.extras));
  },
  activity: (r: RawResults['activity'], today: string, choices: readonly string[]) => {
    const items = r.items.map((i) => ({ ...cleanActivity(i, today, choices), party: cleanText(i.party, 150), partyPhone: cleanPhone(i.partyPhone) }))
      .filter((i) => isActivity(i) || i.party.value !== null);
    return firstItems(items, cleanExtras(r.extras));
  },
  leave: (r: RawResults['leave'], today: string, choices: readonly string[]) => {
    const { days, more } = leaveDays(r.spans, today);
    const extras = cleanExtras(r.extras);
    return {
      leaveType: oneOf(r.leaveType, choices), days, reason: cleanText(r.reason, 500),
      extras: more ? [{ label: 'Not read', value: `Only ${MAX_LEAVE_DAYS} days were read` }, ...extras].slice(0, MAX_EXTRAS) : extras,
    };
  },
};

export type CleanResults = { [T in AiRecordType]: ReturnType<(typeof CLEANERS)[T]> };
/** The cleaned values with their record type, so the type can be told apart later. */
export type CleanRecord = { [T in AiRecordType]: { recordType: T; values: CleanResults[T] } }[AiRecordType];

export function cleanRecord<T extends AiRecordType>(recordType: T, raw: RawResults[T], today: string, choices: readonly string[] = []): CleanRecord {
  // One table lookup per type; TypeScript cannot follow that T picks a matching pair.
  const clean = CLEANERS[recordType] as unknown as (r: RawResults[T], today: string, choices: readonly string[]) => CleanResults[T];
  return { recordType, values: clean(raw, today, choices) } as unknown as CleanRecord;
}
