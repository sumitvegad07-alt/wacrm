import { expect, it } from 'vitest';
import { readName, similarity, soundKey } from './names';

const read = (text: string) => readName(text).map((t) => t.text.replace('\u0001', '#'));

it.each([
  ['Parle-G  100 gm (Pkt)', ['parle', 'g', '#100000mg', 'pkt']],
  ['0.5 mg', ['#0.5mg']],
  ['.5 kg', ['#500000mg']],
  ['No.5', ['no', '5']],
  ['1½ L', ['#1500ml']],
  ['1\u20444 inch', ['#0.25inch']],
  ['40/2', ['40/2']],
  ['40/2 mm', ['40/2', 'mm']],
  ['B12 12B', ['b12', '12b']],
  ['5G', ['5g']],
  ['5 g', ['#5000mg']],
  ['10x20 mm', ['10', 'x', '#20mm']],
  ['Lux 1,000', ['lux', '1000']],
  ['પારલે જી ૧૦૦', ['પારલે', 'જી', '100']],
  ['6′ 6’ 6‘', ['#6ft', '#6ft', '#6ft']],
  ['6″ 6” 6“ 6′′ ½"', ['#6inch', '#6inch', '#6inch', '#6inch', '#0.5inch']],
  ["6'x4", ['#6ft', 'x', '4']],
  ["Haldiram's 10's", ['haldirams', '10', '′', 's']],
  ['A- B+ T-Shirt', ['a', '−', 'b', '+', 't', 'shirt']],
  ['-2.5 5-10 Tea - 20', ['−', '2.5', '5', '10', 'tea', '20']],
  ['A | B™', ['a', 'b']],
  ['m8x20', ['m8', 'x', '20']],
  ['', []],
])('%j is read as %j', (text, words) => expect(read(text)).toEqual(words));

it('long runs of spaces cost nothing', () => {
  const start = Date.now();
  readName(`1${' '.repeat(50_000)}z`);
  expect(Date.now() - start).toBeLessThan(1000);
});

it('sounds', () => {
  expect(soundKey('butter')).not.toBe(soundKey('batter'));
  expect(soundKey('laxmi')).toBe(soundKey('lakshmi'));
  expect(soundKey('xxl')).not.toBe(soundKey('xl'));
  expect(similarity('colgate', 'colgaet')).toBeGreaterThan(0);
  expect(similarity('red', 'reed')).toBe(0);
});
