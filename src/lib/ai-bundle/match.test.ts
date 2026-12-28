import { describe, expect, it } from 'vitest';
import { matchExpenseType, matchParty, matchPaymentType, productMatcher, type Loaded, type PartyRow } from './match';

const f = (value: string | null, sure = value !== null) => ({ value, sure });
const all = <T>(rows: T[], partial = false): Loaded<T> => ({ rows, partial });
/** The id is the name, so a failing test reads by itself. */
const products = (...names: (string | [string, string])[]) =>
  all(names.map((n) => (typeof n === 'string' ? { id: n, name: n, sku: null } : { id: n[0], name: n[0], sku: n[1] })));
const find = (text: string, ...names: (string | [string, string])[]) => {
  const m = productMatcher(products(...names))(f(text));
  return m.status === 'matched' ? m.id : m.status === 'none' ? 'none' : m.candidates.map((c) => c.id);
};

describe('products: matched, only when the spelling is the same', () => {
  it.each([
    ['Parle G 100g', 'Parle-G 100 gm'],
    ['parle g 100 gram', 'Parle G 100G'],
    ['Surf Excel 1 kg', 'Surf Excel 1000 g'],
    ['Fortune Oil 1/2 ltr', 'Fortune Oil 500ml'],
    ['Oil ½ ltr', 'Oil 500 ml'],
    ['Oil 1½ ltr', 'Oil 1.5 L'],
    ['Oil 1\u20442 ltr', 'Oil 500 ml'],
    ['Oil .5 ltr', 'Oil 0.5 ltr'],
    ['Amul Ghee 0.5 litre', 'Amul Ghee 500 ml'],
    ['Coca-Cola 2L', 'Coca Cola 2 Litre'],
    ['Sugar 1 quintal', 'Sugar 100 kg'],
    ['Tablet 0.5 mg', 'Tablet 500 mcg'],
    ['Cable 1.5 sq mm', 'Cable 1.5sqmm'],
    ['PVC Pipe 1/2"', 'PVC Pipe 0.5 inch'],
    ['Oil 1,000 ml', 'Oil 1 L'],
    ['Nut Bolt 10 x 50 mm', 'Nut Bolt 10x50mm'],
    ['Thread 40/2', 'thread 40/2'],
    ['Bolt M8 x 20', 'Bolt M8x20'], ['Pipe 6″', 'Pipe 6 inch'], ['Pipe 6’’', 'Pipe 6"'], ["Ply 8'x4'", 'Ply 8 ft x 4 ft'], ['Wire 1.5 mm²', 'Wire 1.5 sqmm'], ['Lens −2.5', 'Lens -2.5'],
    ['Wire 90 m', 'Wire 90 metre'], ['Motor 2 HP', 'Motor 2hp'],
  ])('%s is %s', (text, name) => {
    expect(find(text, name, 'Some Other Thing 100g')).toBe(name);
  });
  it('a code wins when it is written as it is', () => {
    expect(find(' pg-100 ', ['Parle G 100g', 'PG-100'], ['Parle G 250g', 'PG250'])).toBe('Parle G 100g');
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
    ['T-Shirt XXL Blue', 'T-Shirt XL Blue'], ['T-Shirt XXXL', 'T-Shirt XL'], ['T-Shirt XXXL', 'T-Shirt XXL'],
    ['Notebook Class VII', 'Notebook Class VI'], ['Notebook Class VIII', 'Notebook Class VI'], ['Notebook Class III', 'Notebook Class I'],
    ['Battery AAA', 'Battery A'], ['Battery AAA', 'Battery AA'],
    ['Oil .5 ltr', 'Oil 5 ltr'], ['Ghee .5 kg', 'Ghee 5 kg'], ['Pipe 5 inch', 'Pipe .5 inch'], ['Pen .7', 'Pen 7'], ['Oil ½ ltr', 'Oil 2 ltr'], ['Oil 1½ ltr', 'Oil 2 ltr'],
    ['Clonazepam 0.5 mg', 'Clonazepam 1 mg'], ['Warfarin 2.5 mg', 'Warfarin 3 mg'], ['Tab 0.25 mg', 'Tab 0.1 mg'], ['Drill 1/16 inch', 'Drill 0.06 inch'],
    ['Thread 40/2', 'Thread 60/3'], ['Thread 40/2', 'Thread 20'], ['Cable 6/2', 'Cable 3'], ['Resistor 1/8', 'Resistor 0.13'],
    ['Milk Chocolate 40g', 'Chocolate Milk 40g'], ['Oil Filter', 'Filter Oil'], ['Filter B12', 'Filter 12B'], ['Shade 5 Size 10', 'Size 5 Shade 10'],
    ['Bearing 6205 ZZ', 'Bearing 6205 Z'], ['Bearing 6205 ZZ', 'Bearing 6205 2RS'], ['Vest 90', 'West 90'], ['Wood Planer', 'Wood Planner'],
    ['Sheet Metal', 'Seat Metal'], ['Ship Matchbox', 'Sip Matchbox'], ['Deep Tray', 'Dip Tray'], ['Pen Red', 'Pen Reed'],
    ['Lux 12x100g', 'Lux 10x120g'], ['Lux 12 x 100g', 'Lux 100g'], ['Bulb 9W', 'Bulb 9V'], ['Bolt 10mm x 50mm', 'Bolt 50mm x 10mm'],
    ['Cello Pen Blue Black', 'Cello Pen Black Blue'], ["Pipe 6'", 'Pipe 6 inch'], ["Pipe 6'", 'Pipe 6'], ['Fevicol SH', 'Fevicol S H'], ['Super B', 'Superb'],
    ['Milk 6%', 'Milk 6'], ['Tape 007', 'Tape 7'], ['Engine oil 20W40 1L', 'Engine oil 20W50 1L'], ['5G Router', '5 gram Router'], ['Sensor +5', 'Sensor 5'],
    ['Wire 1.5 sqmm Red', 'Wire 15 sqmm Red'],
    ['Pipe 6″', 'Pipe 6 ft'], ['Pipe 6’’', 'Pipe 6 ft'], ['Pipe 6′′', 'Pipe 6 ft'], ['Pipe 6“', 'Pipe 6'], ['Pipe 6‘‘', 'Pipe 6'], ["Mat 6'x4", 'Mat 6x4'], ["Tube 6'A", 'Tube 6A'], ["Pipe 6'''", 'Pipe 6'],
    ["Pipe 6'''", 'Pipe 6 inch'], ['Size 6 "Gold"', 'Size 6 inch Gold'], ['Wire 90 m', 'Wire 90 mm'], ['Wire 1 m', 'Wire 1 cm'], ['Motor 2 hp', 'Motor 2 pcs'],
    ['Diaper <5 kg', 'Diaper >5 kg'], ['Diaper <5 kg', 'Diaper 5 kg'], ['Lens -2.5', 'Lens 2.5'], ['Lens −2.5', 'Lens 2.5'], ['Vim ₹10', 'Vim 10'], ['Vim $10', 'Vim 10'], ['Tile #5', 'Tile 5'], ['Tile =5', 'Tile 5'],
    ['Pen...7', 'Pen 0.7'], ['Pen…7', 'Pen 0.7'], ['Grade A-', 'Grade A'], ['Grade A-', 'Grade A+'], ['Size 10²', 'Size 102'], ['Size 10²', 'Size 10³'], ['Wire 1.5 mm²', 'Wire 1.5 mm'], ['Chocolate 5*', 'Chocolate 5'],
    ['Pen 🔴', 'Pen 🟢'], ['Bolt M8x20', 'Bolt M8x200'], ['Rope Ltd', 'Rope'], ['Shree Agarbatti', 'Agarbatti'], ['Sugar 1,5 kg', 'Sugar 5 kg 1'],
  ])('%s is not %s', (text, name) => {
    expect(find(text, name)).not.toBe(name);
    expect(find(name, text)).not.toBe(text);
  });
  it('the right size is found beside the wrong one', () => {
    expect(find('Ghee .5 kg', 'Ghee 5 kg', 'Ghee 500 g')).toBe('Ghee 500 g');
    expect(find('T-Shirt XXL', 'T-Shirt XL', 'T-Shirt XXL')).toBe('T-Shirt XXL');
  });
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
  it.each([
    ['no digit in the code', 'Parle G', [['Parle G 100g', 'PARLEG'], ['Parle G 250g', 'PG250']]],
    ['an ordinary word', 'Soap', [['Lifebuoy Soap 100g', 'SOAP']]],
    ['only a quantity', '500 g', [['Sugar 500g', '500G']]],
    ['only a size', '2XL', [['Red Shirt', '2XL']]],
    ['only a short number', '1500', [['Red Shirt', '1500']]],
    ['a dot counts', 'Pipe 1.5', [['Pipe 15 mm', 'PIPE15']]],
    ['not written like the code', 'B12', [['Red Shirt', 'B-12']]],
    ['spaces count', '7 Up', [['7UP 250ml', '7UP'], ['7UP 500ml', '7UP500']]],
    ['hyphens count', 'A1-12', [['Red Pump', 'A11-2']]],
    ['the words of a product', 'Rice 5 kg', [['India Gate Basmati Rice 5 kg', 'RICE5KG'], ['Kolam Rice 5 kg', 'KR5']]],
    ['another product is like it', '7UP', [['7UP 250ml', '7UP'], ['7UP 500ml', '7UP500']]],
    ['another product is like it, the owner is not', 'Soap 100 g', [['Lifebuoy 100g', 'Soap 100 g'], ['Lux Soap 100g', 'LX1']]],
  ] as [string, string, [string, string][]][])('code: %s', (_why, text, rows) => {
    expect(find(text, ...rows)).toContain(rows[0][0]);
    expect(find(text, ...rows)).toBeInstanceOf(Array);
  });
  it('a barcode confirms, with spaces too', () => {
    expect(find('8901234 567890', ['Lux', '8901234567890'], ['Rin', '8901234567891'])).toBe('Lux');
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
  it.each([
    ['ParleG 100g', 'Parle G 100g'], ['7 up 250 ml', '7UP 250ml'], ['Goodday butter 75 g', 'Good Day Butter 75g'], ['Tshirt XL', 'T-Shirt XL'],
    ['zeera powder 100g', 'Jeera Powder 100 g'], ['jira powder 100g', 'Jeera Powder 100 g'], ['wim bar', 'Vim Bar'], ['Shakkar', 'Sakkar'],
    ['Loose Sooji 500g', 'Loose Suji 500g'], ['Mung dal 1kg', 'Moong Dal 1 Kg'], ['Atta 5 kg', 'Aata 5kg'], ['Agarbatti', 'Agarbathi'],
    ['12 x 100g Lux', 'Lux 100g x 12'], ['Lux 100g x 12 pcs', 'Lux 100g x 12'], ['T-Shirt 2XL', 'T-Shirt XXL'], ['Parle-G Biscuit 100g', 'Parle G Biscuits 100g'],
    ['Lux Soap 100g pkt', 'Lux Soap 100g'], ['Nescafé 50g', 'Nescafe 50g'], ['Horlicks + 1kg', 'Horlicks Plus 1 kg'], ['Chocolate', 'Choclate'],
  ])('another spelling is offered, not taken: %s for %s', (text, name) => {
    expect(find(text, 'Some Other Thing 100g', name)).toEqual([name]);
  });
});

describe('products: time', () => {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  /** A different word for each number, seven letters long. */
  const word = (n: number) => {
    let x = (n + 1) * 2_654_435_761;
    let s = '';
    for (let i = 0; i < 7; i++) {
      s += letters[x % 26];
      x = Math.floor(x / 26);
    }
    return s;
  };
  const many = products(...Array.from({ length: 20_000 }, (_, i) => `${word(i % 4000)} ${word(4000 + ((i * 7) % 4000))} ${(i % 10) + 1}00g`));
  const unseen = (line: number, words: number) => Array.from({ length: words }, (_, k) => word(50_000 + line * 20 + k)).join(' ');

  it('100 lines of words nobody has seen, against 20,000 products and 8,000 words', () => {
    const start = Date.now();
    const match = productMatcher(many);
    for (let i = 0; i < 100; i++) match(f(unseen(i, 18)));
    expect(Date.now() - start).toBeLessThan(6000);
  }, 20_000);
  it('past the limit nothing is confirmed and nothing takes long', () => {
    let late = false;
    const match = productMatcher(products('Lux', 'Rin'), { late: () => late });
    expect(match(f('Lux')).status).toBe('matched');
    late = true;
    expect(match(f('Lux'))).toMatchObject({ status: 'choose', id: null, candidates: [{ id: 'Lux' }] });
    expect(match(f('Lax')).status).toBe('none');
  });
  it('building the list watches the clock', () => {
    const looks = { n: 0, late: () => ++looks.n > 3 };
    productMatcher(many, looks);
    expect(looks.n).toBe(4); // stopped at the first look that said late
  });
  it('very long names do not get past the limit', () => {
    const long = products(...Array.from({ length: 300 }, (_, i) => Array.from({ length: 3000 }, (_, k) => word(k < 12 ? k : 1000 + k + i)).join(' ')));
    const start = Date.now();
    const match = productMatcher(long, { late: () => Date.now() - start > 500 });
    for (let i = 0; i < 100; i++) match(f(Array.from({ length: 12 }, (_, k) => word(k)).join(' ')));
    expect(Date.now() - start).toBeLessThan(1200);
  }, 20_000);
  it('a list that was only read in part confirms nothing', () => {
    let looks = 0;
    const match = productMatcher(many, { late: () => ++looks === 2 });
    expect(match(f(many.rows[0].name!))).toMatchObject({ status: 'choose', id: null });
  });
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
  it.each(['Shree Ganesh Store', 'ganesh store', 'Shri Ganesh Store', 'M/s. Ganesh Store', 'Shree Ganesh Store Pvt. Ltd.'])('%s', (t) => {
    expect(who(t)).toMatchObject({ status: 'matched', id: 'ganesh', partyType: 'contact' });
  });
  it.each([
    ['Mr Patel', 'Mrs Patel'], ['Shri Gannesh Store', 'Ganesh Store'], ['Laxmi Store', 'Lakshmi Store'], ['Jay Ambe Store', 'Jai Ambe Stores'], ['Patel Ramesh', 'Ramesh Patel'],
    ['New Ganesh Store', 'Ganesh Store'], ['Ganesh Store (Naroda)', 'Ganesh Store (Maninagar)'], ['Shell Agency', 'Sell Agency'], ['Shah Sons', 'Shah & Son'], ['Sri Traders 1', 'Sri Traders'],
  ])('%s is offered %s, not given it', (text, name) => {
    expect(matchParty(all([party('c', name)]), noLeads, f(text), f(null))).toMatchObject({ status: 'choose', id: null, candidates: [{ id: 'c' }] });
  });
  it('courtesy words decide when they are all that differs', () => {
    const list = all([party('shree', 'Shree Ganesh Store'), party('plain', 'Ganesh Store'), party('ltd', 'Ganesh Store Pvt Ltd')]);
    expect(matchParty(list, noLeads, f('Ganesh Store'), f(null))).toMatchObject({ status: 'matched', id: 'plain' });
    expect(matchParty(list, noLeads, f('M/s Ganesh Store'), f(null)).status).toBe('choose');
  });
  it('the phone does not decide when the name fits another one better, a lead too', () => {
    expect(who('Mahesh', '9825012345')).toMatchObject({ status: 'choose', id: null });
    expect(who('Mahesh Trader', '9825012345')).toMatchObject({ status: 'choose', id: null });
    const leads = all([party('l', 'Balaji Store', '9111111111')]);
    expect(who('Balaji Store', '9825012345', true, leads)).toMatchObject({ status: 'choose', id: null, partyType: 'contact', candidates: [{ id: 'ganesh' }] });
    // The person behind the phone's owner is not somebody else.
    expect(who('Ramesh Patel', '9825012345')).toMatchObject({ status: 'matched', id: 'ganesh' });
  });
  it('a lead is not confirmed while a customer list is missing, or a customer is similar', () => {
    const leads = all([party('l1', 'Balaji Store', '9111111111')]);
    const half = all<PartyRow>([], true);
    expect(matchParty(half, leads, f('Balaji Store'), f(null))).toMatchObject({ status: 'choose', id: null, partyType: 'lead', candidates: [{ id: 'l1' }] });
    expect(matchParty(half, leads, f(null), f('9111111111'))).toMatchObject({ status: 'choose', id: null, partyType: 'lead' });
    expect(matchParty(noLeads, leads, f(null), f('9111111111'))).toMatchObject({ status: 'matched', id: 'l1', partyType: 'lead' });
    const similar = all([party('c1', 'Balaji Kirana Store')]);
    expect(matchParty(similar, leads, f('Balaji Store'), f(null))).toMatchObject({ status: 'choose', id: null, partyType: 'lead', candidates: [{ id: 'l1' }] });
    expect(matchParty(similar, leads, f('Balaji Stores'), f(null))).toMatchObject({ status: 'choose', id: null, partyType: 'contact', candidates: [{ id: 'c1' }] });
  });
  it('past the time limit nobody is confirmed', () => {
    expect(matchParty(contacts, noLeads, f('Mahesh Traders'), f(null), { late: () => true }).status).not.toBe('matched');
  });
  it.each([
    ['Raj Shree Traders', 'Raj Traders'], ['Jay Shree Store', 'Jay Store'], ['Bhagya Shri Saree Centre', 'Bhagya Saree Centre'], ['Limited Edition Fashion', 'Edition Fashion'],
    ['Ganesh Shree', 'Ganesh'], ['Pvt Ganesh', 'Ganesh'], ['Ganesh M/s', 'Ganesh'],
  ])('courtesy words count in the wrong place: %s is not %s', (text, name) => {
    expect(matchParty(all([party('c', name)]), noLeads, f(text), f(null)).status).not.toBe('matched');
    expect(matchParty(all([party('c', text)]), noLeads, f(name), f(null)).status).not.toBe('matched');
  });
  it('a phone does not overrule a name that is nothing like its owner', () => {
    for (const name of ['Balaji Kirana', 'Balaji Store', 'G Store']) {
      const m = who(name, '9825012345');
      expect(m).toMatchObject({ status: 'choose', id: null, partyType: 'contact' });
      expect(m.candidates[0].id).toBe('ganesh');
    }
    const leads = all([party('l1', 'Balaji Store', '9111111111')]);
    expect(matchParty(noLeads, leads, f('Mahesh Kirana'), f('9111111111'))).toMatchObject({ status: 'choose', partyType: 'lead', candidates: [{ id: 'l1' }] });
  });
  it('an unsure phone does not stand in the way of a sure name', () => {
    const go = (name: string, phone: string, sure = true) => matchParty(contacts, noLeads, f(name, sure), f(phone, false));
    expect(go('Mahesh Traders', '9825054321')).toMatchObject({ status: 'matched', id: 'mahesh' });
    expect(go('Mahesh Traders', '9898989898')).toMatchObject({ status: 'matched', id: 'mahesh' });
    expect(go('Mahesh Traders', '9825054321', false).status).toBe('choose');
    expect(go('Mahesh Traders', '9825012345').status).toBe('choose');
    expect(go('Mahesh', '9825054321').status).toBe('choose');
    const leads = all([party('l1', 'Balaji Store', '9111111111')]);
    expect(matchParty(noLeads, leads, f('Balaji Store'), f('9111111111', false))).toMatchObject({ status: 'matched', id: 'l1' });
  });
  it('a lead with exactly the name is offered before a customer who only comes close', () => {
    const leads = all([party('l1', 'Shree Ganesh Store Pvt Ltd')]);
    const m = matchParty(all([party('c1', 'Ganesh Store')]), leads, f('Shree Ganesh Store Pvt Ltd'), f(null));
    expect(m).toMatchObject({ status: 'choose', id: null, partyType: 'lead', candidates: [{ id: 'l1' }] });
    const both = matchParty(all([party('c1', 'Shree Ganesh Store Pvt Ltd')]), leads, f('Shree Ganesh Store Pvt Ltd'), f(null));
    expect(both).toMatchObject({ status: 'matched', id: 'c1', partyType: 'contact' });
  });
  it('one customer\'s name and another one\'s contact person is a choice', () => {
    const list = all([party('p', 'Ramesh Patel'), party('q', 'Patel Traders', null, 'Ramesh Patel')]);
    const m = matchParty(list, noLeads, f('Ramesh Patel'), f(null));
    expect(m.status).toBe('choose');
    expect(m.candidates.map((c) => c.id)).toEqual(['p', 'q']);
  });
  it('a customer is not confirmed when a lead owns the phone', () => {
    const leads = all([party('l1', 'Balaji Store', '9111111111')]);
    expect(who('Mahesh Traders', '9111111111', true, leads)).toMatchObject({ status: 'choose', id: null, partyType: 'contact', candidates: [{ id: 'mahesh' }] });
  });
  it('a list that was cut confirms nobody', () => {
    const half = { ...contacts, partial: true };
    expect(matchParty(half, noLeads, f('Mahesh Traders'), f(null))).toMatchObject({ status: 'choose', candidates: [{ id: 'mahesh' }] });
    expect(matchParty(half, noLeads, f(null), f('9825054321'))).toMatchObject({ status: 'choose', candidates: [{ id: 'mahesh' }] });
    const leads = all([party('l1', 'Balaji Store', '9111111111')], true);
    expect(matchParty(noLeads, leads, f('Balaji Store'), f(null)).status).toBe('choose');
    expect(matchParty(noLeads, leads, f(null), f('9111111111')).status).toBe('choose');
  });
  it('a foreign number is not an Indian one with the same digits', () => {
    const list = all([party('sg', 'Singapore Co', '+65 9123 4567')]);
    expect(matchParty(list, noLeads, f(null), f('6591234567')).status).toBe('none');
  });
  it('phone wins, however short the name', () => {
    expect(who('Ganesh', '9825012345')).toMatchObject({ status: 'matched', id: 'ganesh' });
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
    expect(who('Ganesh Traders', null, true, leads)).toMatchObject({ status: 'choose', partyType: 'lead' });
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
    ['air filter', ['Travel', 'Repair'], ['Travel']],
    ['air', ['Travel'], ['Travel']],
    ['mobile cover', ['Mobile Recharge', 'Other'], ['Mobile Recharge']],
    ['auto parts', ['Travel', 'Vehicle'], ['Travel']],
    ['phone stand', ['Telephone'], ['Telephone']],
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
  it.each([
    ['credit', ['Cash', 'Credit Card']], ['credit', ['Cash', 'Credit']], ['credit', ['Cash', 'Card']], ['online', ['Cash', 'Bank Transfer']], ['online', ['Cash', 'Online']],
    ['HDFC Bank cheque', ['Cheque', 'Bank Transfer']], ['bank', ['Cash', 'Bank Transfer']],
  ])('%s in %j is not confirmed', (text, names) => {
    expect(matchPaymentType(types(...names), f(text))).toMatchObject({ status: 'choose', id: null });
  });
  it('a list that was cut confirms nothing', () => {
    expect(matchPaymentType({ ...usual, partial: true }, f('cash'))).toMatchObject({ status: 'choose', id: null });
    expect(matchExpenseType({ ...types('Fuel'), partial: true }, f('petrol'))).toMatchObject({ status: 'choose', id: null });
  });
  it('is a choice when it is not clear', () => {
    expect(got(matchPaymentType(types('PhonePe', 'Paytm'), f('upi')))).toEqual(['PhonePe', 'Paytm']);
    expect(got(matchPaymentType(types('PhonePe'), f('gpay')))).toEqual(['PhonePe']);
    expect(matchPaymentType(usual, f('cash', false))).toMatchObject({ status: 'choose', id: null });
  });
});

// Found with real voice notes on 27 December 2026: "Lux sabun 150 g" offered nothing at all.
describe('products: everyday Hindi and Gujarati words', () => {
  it.each([
    ['Lux sabun 150 g', 'Lux Soap 150g', 'Lux Soap 100g'],
    ['Tata namak light 1 kg', 'Tata Salt Lite 1kg', 'Tata Salt 1kg'],
    ['Tata mithu 1 kg', 'Tata Salt 1kg', 'Tata Salt Lite 1kg'],
    ['Red Label chai 500 g', 'Red Label Tea 500g', 'Red Label Tea 250g'],
    ['Fortune sunflower tel 5 liter', 'Fortune Sunflower Oil 5L', 'Fortune Sunflower Oil 1L'],
    ['Good Day kaju 75 gram', 'Good Day Cashew 75g', 'Good Day Butter 75g'],
    ['Amul doodh 1 l', 'Amul Milk 1L', 'Amul Lassi 1L'],
    ['Lux Soap 150 g', 'Lux Sabun 150g', 'Lux Sabun 100g'],
  ])('%s offers %s first, and the person confirms', (text, first, other) => {
    const found = find(text, other, first);
    expect(Array.isArray(found)).toBe(true);
    expect(found?.[0]).toBe(first);
  });
  it('does not change customer names', () => {
    const rows: PartyRow[] = [{ id: 'Red Traders', label: 'Red Traders', person: null, phone: null }];
    expect(matchParty(all(rows), all([]), f('Lal Traders'), f(null)).status).toBe('none');
  });
  it('square mm is sq mm', () => expect(find('cable 2.5 square mm', 'Cable 2.5 sq mm', 'Cable 4 sq mm')).toBe('Cable 2.5 sq mm'));
});

// Reported on 28 December 2026: "Apples 5 KG" became "Apple nectar".
describe('products: which similar one is put in the form', () => {
  const suggested = (text: string, ...names: string[]) => productMatcher(products(...names))(f(text)).suggested;
  it('the closest one, when everything that was said is in its name', () => {
    expect(suggested('Parle G', 'Parle G 100g', 'Parle Monaco')).toBe('Parle G 100g');
    expect(suggested('Balaji Wafers', 'Balaji Wafers Masala 40g')).toBe('Balaji Wafers Masala 40g');
    expect(suggested('Parle G 200g', 'Parle G 100g', 'Lux')).not.toBeUndefined();
  });
  it('none, when it only shares a word', () => {
    for (const [text, name] of [['Apples', 'Apple Nectar'], ['Apple', 'Apple Nectar 1 L'], ['Tomato', 'Tomato Ketchup'], ['Milk', 'Milk Chocolate 40g']]) {
      const m = productMatcher(products(name))(f(text));
      expect(m).toMatchObject({ status: 'choose', suggested: null, candidates: [{ id: name }] });
    }
  });
  it('is not there for a clear match or for none', () => {
    expect(suggested('Lux', 'Lux')).toBeUndefined();
    expect(suggested('Bucket', 'Lux')).toBeUndefined();
  });
});
