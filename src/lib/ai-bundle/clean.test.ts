import { describe, expect, it } from 'vitest';
import { cleanAmount, cleanDate, cleanEmail, cleanPhone, cleanPincode, cleanQuantity, cleanRecord, cleanText, tenDigits, cleanReading } from './clean';

const f = (value: string | null, sure = true) => ({ value, sure });
const none = { value: null, sure: false };
const TODAY = '2026-12-27';

describe('phone', () => {
  it.each(['9825012345', '+91 98250 12345', '098250-12345', '91-9825012345', '0091 9825012345', '(+91) 98250 12345', '૯૮૨૫૦૧૨૩૪૫', '९८२५०१२३४५'])('%s', (t) => {
    expect(cleanPhone(f(t))).toEqual({ value: '9825012345', sure: true });
  });
  it('keeps a landline with its area code', () => expect(cleanPhone(f('079-26401234'))).toEqual({ value: '7926401234', sure: true }));
  it.each([['98250 1234', '982501234'], ['982501234567', '982501234567'], ['+971 50 123 4567', '+971501234567'], ['+1 415 555 0100', '+14155550100'], ['+65 9123 4567', '+6591234567']])('%s is kept but unsure', (t, value) => {
    expect(cleanPhone(f(t))).toEqual({ value, sure: false });
  });
  it('takes the first of two numbers, unsure', () => expect(cleanPhone(f('98250 12345 / 98250 54321'))).toEqual({ value: '9825012345', sure: false }));
  it.each([['+91 0 98250 12345', '9825012345'], ['+91 079 2640 1234', '7926401234'], ['91 91982 50123', '9198250123']])('%s', (t, value) => {
    expect(cleanPhone(f(t))).toEqual({ value, sure: true });
  });
  it.each(['98250 12345 98250 54321', '+91-9825012345, 9825054321', '919825012345 919825054321', '9825012345 079-26401234'])('two numbers: %s', (t) => {
    expect(cleanPhone(f(t))).toEqual({ value: '9825012345', sure: false });
  });
  it('digits inside a code are not a phone, but a glued label is forgiven', () => {
    expect(cleanPhone(f('GST 24ABCDE1234F1Z567'))).toEqual(none);
    expect(cleanPhone(f('24ABCDE1234F1Z5, 98250 12345'))).toEqual({ value: '9825012345', sure: true });
    expect(cleanPhone(f('Ph9825012345'))).toEqual({ value: '9825012345', sure: true });
  });
  it('another country is another number', () => {
    expect(tenDigits('+65 9123 4567')).toBeNull();
    expect(tenDigits('Ph: +65 9123 4567')).toBeNull();
    expect(tenDigits('(+91) 98250 12345')).toBe('9825012345');
    expect(cleanPhone(f('+65 9123 4567, 9825012345'))).toEqual({ value: '9825012345', sure: false });
  });
  it('91 and eight digits may be a number with two missing', () => expect(cleanPhone(f('9198250123'))).toEqual({ value: '9198250123', sure: false }));
  it.each([null, '', 'none', '123'])('%s is nothing', (t) => expect(cleanPhone(f(t))).toEqual(none));
  it('stays unsure when the model was', () => expect(cleanPhone(f('9825012345', false)).sure).toBe(false));
});

it('email', () => {
  expect(cleanEmail(f(' Ganesh@Gmail.COM '))).toEqual({ value: 'ganesh@gmail.com', sure: true });
  expect(cleanEmail(f('a@b.com', false))).toEqual({ value: 'a@b.com', sure: false });
  for (const t of ['www.shop.com', 'a@b', 'a b@c.com', 'a@@c.com', 'a@c..com']) expect(cleanEmail(f(t))).toEqual(none);
});
it('pincode', () => {
  expect(cleanPincode(f('380 008'))).toEqual({ value: '380008', sure: true });
  expect(cleanPincode(f('380008', false))).toEqual({ value: '380008', sure: false });
  for (const t of ['38008', '3800081', '012345', 'x']) expect(cleanPincode(f(t))).toEqual(none);
});

describe('amount', () => {
  it.each([['350', 350], ['₹1,50,000.00', 150000], ['Rs. 5,000/-', 5000], ['1,234,567', 1234567], ['12.5', 12.5], ['૩૫૦', 350], ['INR 99.99', 99.99], ['5000 only', 5000],
    ['Rs. 1,50,000/- only', 150000], ['Rs5000', 5000], ['INR5000', 5000], ['5000=00', 5000], ['5,000-', 5000], ['5000/=', 5000], ['5000 Rs.', 5000], ['.5', 0.5]])('%s', (t, value) => {
    expect(cleanAmount(f(t))).toEqual({ value, sure: true });
  });
  it.each(['0', '-5', '1,5', '1.2.3', '5k', 'NaN', 'Infinity', '1e5', '99999999999', '0.001', '5 000 000 x'])('%s is nothing', (t) => expect(cleanAmount(f(t))).toEqual(none));
  it('stays unsure when the model was', () => expect(cleanAmount(f('350', false))).toEqual({ value: 350, sure: false }));
  it('rounds to paise and says please check', () => expect(cleanAmount(f('12.3456'))).toEqual({ value: 12.35, sure: false }));
  it.each([['5.000', 5000], ['12.500', 12500], ['Rs 5.000/-', 5000], ['1.250.000', 1250000]])('%s was meant with a dot for the thousands', (t, value) => {
    expect(cleanAmount(f(t))).toEqual({ value, sure: false });
  });
  it('0.500 is half', () => expect(cleanAmount(f('0.500'))).toEqual({ value: 0.5, sure: true }));
});
it('quantity', () => {
  expect(cleanQuantity(f('2.5'))).toEqual({ value: 2.5, sure: true });
  expect(cleanQuantity(f('2.5', false))).toEqual({ value: 2.5, sure: false });
  for (const [t, value] of [['1/2', 0.5], ['½', 0.5], ['.5', 0.5], ['1½', 1.5], ['1 1/2', 1.5], ['1\u20442', 0.5], ['3/4', 0.75]] as const) expect(cleanQuantity(f(t))).toEqual({ value, sure: true });
  for (const t of ['10 rs', '₹10', '10 rupees', 'INR 10', '10/-']) expect(cleanQuantity(f(t))).toEqual({ value: 10, sure: false });
  expect(cleanQuantity(f('1.500'))).toEqual({ value: 1.5, sure: true });
  for (const t of ['40/2', '6/2', '1/0', '0/2', '5/7'])  expect(cleanQuantity(f(t))).toEqual(none);
  for (const t of ['0', '-1', 'five', '5 box']) expect(cleanQuantity(f(t))).toEqual(none);
});

describe('date', () => {
  it('takes real days only', () => {
    expect(cleanDate(f('2026-12-26'), 'expense', TODAY)).toEqual({ value: '2026-12-26', sure: true });
    expect(cleanDate(f('05/12/2026'), 'expense', TODAY).value).toBe('2026-12-05');
    expect(cleanDate(f('5-12-26'), 'expense', TODAY).value).toBe('2026-12-05');
    for (const t of ['2026-02-30', '2026-13-01', 'yesterday', '2026-02-29', '1999-01-01', '0000-00-00']) expect(cleanDate(f(t), 'payment', TODAY)).toEqual(none);
  });
  it('an expense is never in the future, and an old one needs a look', () => {
    expect(cleanDate(f('2026-12-28'), 'expense', TODAY)).toEqual(none);
    expect(cleanDate(f(TODAY), 'expense', TODAY).sure).toBe(true);
    expect(cleanDate(f('2026-10-28'), 'expense', TODAY).sure).toBe(true);
    expect(cleanDate(f('2026-10-27'), 'expense', TODAY)).toEqual({ value: '2026-10-27', sure: false });
  });
  it('stays unsure when the model was', () => {
    for (const rule of ['expense', 'payment'] as const) expect(cleanDate(f(TODAY, false), rule, TODAY)).toEqual({ value: TODAY, sure: false });
  });
  it('a payment may be post-dated', () => {
    expect(cleanDate(f('2027-02-10'), 'payment', TODAY)).toEqual({ value: '2027-02-10', sure: true });
    expect(cleanDate(f('2062-02-10'), 'payment', TODAY).sure).toBe(false);
  });
});

it('text is trimmed, capped and never empty', () => {
  expect(cleanText(f('  a \n\t b\u0000 '), 10)).toEqual({ value: 'a b', sure: true });
  expect(cleanText(f(' \u200b '), 10)).toEqual(none);
  expect(cleanText(f(null), 10)).toEqual(none);
  expect(cleanText(f('abcdef'), 3)).toEqual({ value: 'abc', sure: false });
  expect(cleanText(f('મણિનગર'), 20).value).toBe('મણિનગર');
});

it('an order keeps at most 100 lines and drops empty ones', () => {
  const line = (p: string | null, q: string | null) => ({ product: f(p), quantity: f(q), unit: f('box') });
  const raw = { party: f(' '), partyPhone: f(null), notes: f(null), extras: [{ label: 'GST', value: '24ABC' }, { label: '', value: 'x' }], lines: [line(null, null), line(null, '5'), ...Array.from({ length: 150 }, () => line('Soap', '1'))] };
  const { values } = cleanRecord('order', raw, TODAY);
  if (!('party' in values) || !('lines' in values)) throw new Error('not an order');
  expect(values.lines).toHaveLength(100);
  expect(values.lines[0]).toEqual({ product: none, quantity: { value: 5, sure: true }, unit: { value: 'box', sure: true } });
  expect(values.party).toEqual(none);
  expect(values.extras).toEqual([{ label: 'Not read', value: 'Only the first 100 lines were read' }, { label: 'GST', value: '24ABC' }]);
  const full = cleanRecord('order', { ...raw, extras: [], lines: [...Array.from({ length: 100 }, () => line('Soap', '1')), line(null, null)] }, TODAY).values;
  expect(full.extras).toEqual([]);
  const many = cleanRecord('order', { ...raw, extras: Array.from({ length: 20 }, () => ({ label: 'a', value: 'b' })) }, TODAY).values;
  expect(many.extras).toHaveLength(10);
  expect(many.extras[0].label).toBe('Not read');
});

// Found with real replies on 27 December 2026: the date boxes of a cheque came back as its number.
describe('payment: the date boxes of a cheque are not its number', () => {
  const raw = { party: f(null), partyPhone: f(null), paymentType: f('cheque'), amount: f('24750'), date: f(null, false), reference: f('15012027'), notes: f(null), extras: [] };
  const read = (change: Partial<typeof raw>) => {
    const r = cleanRecord('payment', { ...raw, ...change }, TODAY);
    return r.recordType === 'payment' ? { date: r.values.date, reference: r.values.reference } : null;
  };
  it('moves the date to where it belongs, for the person to check', () => {
    expect(read({})).toEqual({ date: { value: '2027-01-15', sure: false }, reference: none });
    expect(read({ reference: f('15 01 2027') })).toEqual({ date: { value: '2027-01-15', sure: false }, reference: none });
  });
  it('drops it when the date was read as well', () => {
    expect(read({ date: f('2027-01-15') })).toEqual({ date: { value: '2027-01-15', sure: true }, reference: none });
  });
  it('is sure of a cheque number only when it has six digits', () => {
    expect(read({ date: f('2027-01-15'), reference: f('004518') })?.reference).toEqual({ value: '004518', sure: true });
    expect(read({ date: f('2027-01-15'), reference: f('360013004') })?.reference).toEqual({ value: '360013004', sure: false });
    expect(read({ date: f('2026-12-24'), reference: f('15012027') })?.reference).toEqual({ value: '15012027', sure: false });
  });
  it('leaves other references alone', () => {
    expect(read({ paymentType: f('UPI'), date: f('2026-12-26'), reference: f('636098214475') })?.reference).toEqual({ value: '636098214475', sure: true });
    expect(read({ paymentType: f('NEFT'), reference: f('99887766') })).toEqual({ date: none, reference: { value: '99887766', sure: true } });
  });
  it('reads a date written as eight digits', () => expect(cleanDate(f('15012027'), 'payment', TODAY)).toEqual({ value: '2027-01-15', sure: true }));
});

it('kilometre readings', () => {
  for (const [text, value] of [['10534', 10534], ['10,534 km', 10534], ['૧૦૫૩૪', 10534], ['0', 0], ['10534.4 KMs', 10534.4], ['10534 k.m.', 10534], ['KM 10534', 10534], ['10534km', 10534], ['10534 કિ.મી.', 10534], ['10534 कि.मी.', 10534], ['10534 કિમી', 10534], ['KM: 10534', 10534], ['KM-10534', 10534], ['10534.', 10534]] as const) expect(cleanReading(f(text))).toEqual({ value, sure: true });
  expect(cleanReading(f('10 534'))).toEqual({ value: 10534, sure: false });
  for (const text of ['ten', '-5', '99999999', '10534 10652', '10534 to 10652', 'km', null]) expect(cleanReading(f(text))).toEqual(none);
});
