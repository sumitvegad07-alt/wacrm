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
  ['', []],
])('%j is read as %j', (text, words) => expect(read(text)).toEqual(words));

it('sounds', () => {
  expect(soundKey('butter')).not.toBe(soundKey('batter'));
  expect(soundKey('laxmi')).toBe(soundKey('lakshmi'));
  expect(soundKey('xxl')).not.toBe(soundKey('xl'));
  expect(similarity('colgate', 'colgaet')).toBeGreaterThan(0);
  expect(similarity('red', 'reed')).toBe(0);
});
