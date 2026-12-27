import { describe, expect, it } from 'vitest';
import { matchExpenseType, matchParty, matchPaymentType, productMatcher, readName, soundKey, type Loaded, type PartyRow } from './match';

const f = (value: string | null, sure = value !== null) => ({ value, sure });
const all = <T>(rows: T[], partial = false): Loaded<T> => ({ rows, partial });
/** The id is the name, so a failing test reads by itself. */
const products = (...names: (string | [string, string])[]) =>
  all(names.map((n) => (typeof n === 'string' ? { id: n, name: n, sku: null } : { id: n[0], name: n[0], sku: n[1] })));
const find = (text: string, ...names: (string | [string, string])[]) => {
  const m = productMatcher(products(...names))(f(text));
  return m.status === 'matched' ? m.id : m.status === 'none' ? 'none' : m.candidates.map((c) => c.id);
};

describe('products: matched', () => {
  it.each([
    ['Parle G 100g', 'Parle-G 100 gm'],
    ['parle g 100 gram', 'Parle G 100G'],
    ['ParleG 100g', 'Parle G 100g'],
    ['Goodday butter 75 g', 'Good Day Butter 75g'],
    ['Surf Excel 1 kg', 'Surf Excel 1000 g'],
    ['Fortune Oil 1/2 ltr', 'Fortune Oil 500ml'],
    ['Amul Ghee 0.5 litre', 'Amul Ghee 500 ml'],
    ['zeera powder 100g', 'Jeera Powder 100 g'],
    ['jira powder 100g', 'Jeera Powder 100 g'],
    ['wim bar', 'Vim Bar'],
    ['Shakkar', 'Sakkar'],
    ['Loose Sooji 500g', 'Loose Suji 500g'],
    ['7 up 250 ml', '7UP 250ml'],
    ['12 x 100g Lux', 'Lux 100g x 12'],
    ['PVC Pipe 1/2"', 'PVC Pipe 0.5 inch'],
    ['Oil 1,000 ml', 'Oil 1 L'],
    ['Nescafé 50g', 'Nescafe 50g'],
    ['Lux Soap 100g pkt', 'Lux Soap 100g'],
    ['Horlicks + 1kg', 'Horlicks Plus 1 kg'],
    ['Nut Bolt 10 x 50 mm', 'Nut Bolt 10x50mm'],
  ])('%s is %s', (text, name) => {
    expect(find(text, name, 'Some Other Thing 100g')).toBe(name);
  });
  it('a code wins over everything', () => {
    expect(find('pg-100', ['Parle G 100g', 'PG100'], ['Parle G 250g', 'PG250'])).toBe('Parle G 100g');
  });
  it('an exact name wins over longer ones', () => {
    expect(find('Parle G', 'Parle G Gold', 'Parle G', 'Parle G 250g')).toBe('Parle G');
  });
  it('the exact spelling wins over one that only sounds the same', () => {
    expect(find('Sona 1kg', 'Shona 1kg', 'Sona 1kg')).toBe('Sona 1kg');
  });
});

describe('products: never confidently wrong', () => {
  it.each([
    ['another size', 'Parle G 100g', ['Parle G 250g']],
    ['another size, both ways', 'Parle G 250g', ['Parle G 100g', 'Parle G 25g']],
    ['g is not ml', 'Dettol 100g', ['Dettol 100ml']],
    ['kg is not g', 'Sugar 5kg', ['Sugar 5g']],
    ['size not said', 'Parle G', ['Parle G 100g']],
    ['size not said, two sizes', 'Parle G', ['Parle G 100g', 'Parle G 250g']],
    ['size not in the list', 'Parle G 100g', ['Parle G']],
    ['a number without unit', 'Parle G 100', ['Parle G 100g', 'Parle G 250g']],
    ['a variant that was not said', 'Parle G 100g', ['Parle G Gold 100g']],
    ['a variant that is not in the list', 'Parle G Gold 100g', ['Parle G 100g']],
    ['one letter of another word', 'Amul Batter 500g', ['Amul Butter 500g']],
    ['one letter variant', 'Vitamin B 10', ['Vitamin D 10']],
    ['pack count', 'Lux 100g x 6', ['Lux 100g x 12']],
    ['two that sound the same', 'Soona 1kg', ['Shona 1kg', 'Sona 1kg']],
    ['the same name twice', 'Lux', ['Lux', 'LUX']],
    ['model numbers swapped', 'Bearing 62 05', ['Bearing 05 62']],
    ['a letter that is a size, doubled by chance', 'Gel L', ['Gel']],
    ['X is a model here', 'Galaxy X 10', ['Galaxy 10']],
    ['a plus is a variant', 'Crocin+', ['Crocin']],
    ['ten pieces or ten rupees', 'Pen 10 pcs', ['Pen 10']],
    ['decimal sizes', 'Pipe 1.5 inch', ['Pipe 15 inch', 'Pipe 1 5 inch']],
  ])('%s', (_why, text, names) => {
    expect(find(text, ...names)).toEqual(expect.arrayContaining(names));
  });
  it('a code inside other words only suggests', () => {
    expect(find('PG100 Monaco', ['Parle G 100g', 'PG100'])).toEqual(['Parle G 100g']);
  });
  it('a code that is another product\'s name is a choice', () => {
    expect(find('A200', ['Blue Pump', 'A200'], ['A200', 'X-9'])).toHaveLength(2);
  });
  it('unsure text and a half-loaded list are always a choice', () => {
    expect(productMatcher(products('Lux'))(f('Lux', false))).toMatchObject({ status: 'choose', id: null, candidates: [{ id: 'Lux' }] });
    expect(productMatcher({ ...products('Lux'), partial: true })(f('Lux'))).toMatchObject({ status: 'choose', id: null });
  });
});

describe('products: choice and none', () => {
  it('puts the best first and gives at most five', () => {
    const names = Array.from({ length: 9 }, (_, i) => `Colgate Strong Teeth ${i + 1}00g`);
    const got = find('Colgate Strong Teeth 300', ...names);
    expect(got).toHaveLength(5);
    expect(got?.[0]).toBe('Colgate Strong Teeth 300g');
  });
  it('finds a misspelt brand', () => expect(find('Colgete 100g', 'Colgate 100g', 'Pepsodent 100g')).toEqual(['Colgate 100g']));
  it.each(['Hammer', 'xyz', '100g', '!!!', 'box'])('%s is nothing', (text) => expect(find(text, 'Parle G 100g', 'Lux Soap 100g')).toBe('none'));
  it('no text and no list are nothing', () => {
    expect(productMatcher(products('Lux'))(f(null))).toEqual({ text: null, status: 'none', id: null, candidates: [] });
    expect(find('Lux')).toBe('none');
  });
  it('twins show their code', () => {
    const list = all([{ id: '1', name: 'Lux', sku: 'L1' }, { id: '2', name: 'Lux', sku: 'L2' }]);
    expect(productMatcher(list)(f('Lux')).candidates.map((c) => c.label)).toEqual(['Lux (L1)', 'Lux (L2)']);
  });
  it('stays quick with 20,000 products and 100 lines', () => {
    const brands = Array.from({ length: 2000 }, (_, i) => `brand${String.fromCharCode(97 + (i % 26), 97 + ((i / 26) % 26), 97 + ((i / 676) % 26))}`);
    const match = productMatcher(products(...Array.from({ length: 20_000 }, (_, i) => `${brands[i % 2000]} soap ${(i % 10) + 1}00g item`)));
    const start = Date.now();
    for (let i = 0; i < 100; i++) match(f(`${brands[i]} soap 100g`));
    expect(Date.now() - start).toBeLessThan(5000);
  });
});

it('reads names', () => {
  expect(readName('Parle-G  100 gm (Pkt)', 'product')).toMatchObject({ words: ['parle', 'g'], sizes: ['100g'], numbers: [] });
  expect(readName('પારલે જી ૧૦૦', 'product')).toMatchObject({ words: ['પારલે', 'જી'], numbers: ['100'] });
  expect(soundKey('butter')).not.toBe(soundKey('batter'));
});

const party = (id: string, label: string, phone: string | null = null, person: string | null = null): PartyRow => ({ id, label, phone, person });
const noLeads = all<PartyRow>([]);
const contacts = all([
  party('ganesh', 'Shree Ganesh Store', '+919825012345', 'Ramesh Patel'),
  party('mahesh', 'Mahesh Traders', '98250 54321'),
  party('krishna1', 'Krishna Kirana', '9000000001'),
  party('krishna2', 'Krishna Kirana', '9000000001', 'Suresh'),
]);
const who = (name: string | null, phone: string | null = null, sure = true, leads = noLeads) => matchParty(contacts, leads, f(name, sure), f(phone));

describe('parties', () => {
  it.each(['Shree Ganesh Store', 'ganesh store', 'Shri Gannesh Store', 'M/s. Ganesh Store'])('%s', (t) => {
    expect(who(t)).toMatchObject({ status: 'matched', id: 'ganesh', partyType: 'contact' });
  });
  it('phone wins, whatever the name', () => {
    expect(who('G Store', '9825012345')).toMatchObject({ status: 'matched', id: 'ganesh' });
    expect(who(null, '9825012345')).toMatchObject({ status: 'matched', id: 'ganesh', text: '9825012345' });
  });
  it('one phone, two parties is a choice that can be told apart', () => {
    const m = who('Krishna Kirana', '9000000001');
    expect(m).toMatchObject({ status: 'choose', id: null });
    expect(m.candidates.map((c) => c.label)).toEqual(['Krishna Kirana (...0001)', 'Krishna Kirana (Suresh)']);
  });
  it('a phone of one and the full name of another is a choice', () => {
    const m = who('Mahesh Traders', '9825012345');
    expect(m.status).toBe('choose');
    expect(m.candidates.map((c) => c.id).sort()).toEqual(['ganesh', 'mahesh']);
  });
  it('an unsure phone does not decide', () => {
    expect(matchParty(contacts, noLeads, f(null), f('9825012345', false)).status).toBe('choose');
  });
  it('another kind of shop, a person, or an unsure name is a choice', () => {
    for (const t of ['Ganesh Traders', 'Ramesh Patel', 'Ganesh', 'Ganesh Store 2']) expect(who(t)).toMatchObject({ status: 'choose', candidates: [{ id: 'ganesh' }] });
    expect(who('Ganesh Store', null, false).status).toBe('choose');
  });
  it('a title is not dropped when little else is left', () => {
    const list = all([party('mr', 'MR Enterprise'), party('t', 'Traders')]);
    for (const t of ['MS Enterprise', 'Shree Enterprise', 'Shree Traders']) expect(matchParty(list, noLeads, f(t), f(null)).status).not.toBe('matched');
  });
  it('sharing only "Store" is nothing', () => {
    expect(who('Balaji Store')).toEqual({ text: 'Balaji Store', status: 'none', id: null, candidates: [], partyType: 'contact' });
    expect(who(null).status).toBe('none');
  });
  it('a lead is found when no customer fits, and a customer wins a tie', () => {
    const leads = all([party('l1', 'Balaji Store'), party('l2', 'Shree Ganesh Store'), party('l3', 'Ganesh Traders')]);
    expect(who('Balaji Store', null, true, leads)).toMatchObject({ status: 'matched', id: 'l1', partyType: 'lead' });
    expect(who('Shree Ganesh Store', null, true, leads)).toMatchObject({ status: 'matched', id: 'ganesh', partyType: 'contact' });
    expect(who('Ganesh Traders', null, true, leads)).toMatchObject({ status: 'matched', id: 'l3', partyType: 'lead' });
  });
});

const types = (...names: string[]) => all(names.map((name) => ({ id: name, name })));
const got = (m: { status: string; id: string | null; candidates: { id: string }[] }) => (m.status === 'matched' ? m.id : m.status === 'none' ? 'none' : m.candidates.map((c) => c.id));

describe('expense types', () => {
  it.each([
    ['petrol', ['Fuel', 'Food'], 'Fuel'],
    ['petrol', ['Petrol', 'Diesel', 'Fuel'], 'Petrol'],
    ['Petrol', ['Petrol Expense', 'Food'], 'Petrol Expense'],
    ['lunch', ['Food Allowance', 'Travel'], 'Food Allowance'],
    ['chai', ['Tea', 'Food'], 'Tea'],
    ['bus', ['Travelling', 'Hotel'], 'Travelling'],
    ['diesel', ['Petrol', 'Food'], ['Petrol']],
    ['fuel', ['Petrol', 'Diesel'], ['Petrol', 'Diesel']],
    ['petrol', ['Fuel & Food', 'Hotel'], ['Fuel & Food']],
    ['hammer', ['Food', 'Fuel'], 'none'],
  ] as const)('%s in %j', (text, names, wanted) => {
    expect(got(matchExpenseType(types(...names), f(text)))).toEqual(wanted);
  });
});

describe('payment types', () => {
  const usual = types('Cash', 'UPI', 'Cheque', 'NEFT', 'RTGS', 'Bank Transfer');
  it.each([
    ['gpay', 'UPI'], ['Google Pay', 'UPI'], ['PhonePe', 'UPI'], ['paytm', 'UPI'], ['upi', 'UPI'],
    ['check', 'Cheque'], ['chq', 'Cheque'], ['cash payment', 'Cash'], ['rokda', 'Cash'],
    ['neft', 'NEFT'], ['imps', 'Bank Transfer'], ['online transfer', 'Bank Transfer'], ['barter', 'none'],
  ])('%s is %s', (text, wanted) => expect(got(matchPaymentType(usual, f(text)))).toBe(wanted));
  it('is a choice when it is not clear', () => {
    expect(got(matchPaymentType(types('PhonePe', 'Paytm'), f('upi')))).toEqual(['PhonePe', 'Paytm']);
    expect(got(matchPaymentType(types('PhonePe'), f('gpay')))).toEqual(['PhonePe']);
    expect(matchPaymentType(usual, f('cash', false))).toMatchObject({ status: 'choose', id: null });
  });
});
