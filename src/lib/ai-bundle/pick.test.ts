import { describe, expect, it, vi } from 'vitest';
import type { AiLine, AiMatchStatus } from './contract';
import { suggestProducts } from './pick';
import type { AskClaude } from './reader';

const line = (text: string | null, status: AiMatchStatus, ...ids: string[]): AiLine => ({
  product: { text, status, id: status === 'matched' ? ids[0] : null, candidates: ids.map((id) => ({ id, label: `Name of ${id}` })), ...(status === 'choose' ? { suggested: ids[0] } : {}) },
  quantity: { value: 5, sure: true }, unit: { value: 'kg', sure: true },
});
const asking = (lines: unknown, stopReason = 'end_turn') => vi.fn<AskClaude>(async () => ({ stopReason, text: JSON.stringify({ lines }), inputTokens: 100, outputTokens: 10 }));
const go = (lines: AiLine[], ask: AskClaude, left = 20_000) => suggestProducts(lines, ask, left, () => 0, 'claude-haiku-5-5');
const LINES = [line('Lux', 'matched', 'lux'), line('Apples', 'choose', 'nectar', 'pie'), line('Zzz', 'none'), line('Maggi', 'choose', 'atta', 'noodles')];
const suggestions = (r: { lines: AiLine[] }) => r.lines.map((l) => l.product.suggested);

describe('suggestProducts', () => {
  it('asks only about the open lines, and sends names but no ids', async () => {
    const ask = asking([{ line: 1, choice: null }, { line: 2, choice: 2 }]);
    const r = await go(LINES, ask);
    expect(suggestions(r)).toEqual([undefined, null, undefined, 'noodles']);
    expect(r.lines.map((l) => l.product.status)).toEqual(['matched', 'choose', 'none', 'choose']);
    expect(r).toMatchObject({ inputTokens: 100, outputTokens: 10 });
    const sent = JSON.parse(ask.mock.calls[0][0].text);
    expect(sent[0]).toEqual({ line: 1, read: 'Apples', quantity: 5, unit: 'kg', products: ['1. Name of nectar', '2. Name of pie'] });
    expect(sent).toHaveLength(2);
    expect(suggestions({ lines: LINES })[1]).toBe('nectar'); // the lines it was given stay as they were
  });
  it('keeps the suggestion there was for a line without a usable answer', async () => {
    expect(suggestions(await go(LINES, asking([{ line: 1, choice: 9 }, { line: 7, choice: 1 }])))).toEqual([undefined, 'nectar', undefined, 'atta']);
    for (const ask of [asking([], 'max_tokens'), asking('x'), vi.fn(async () => { throw new Error('529'); })]) {
      expect(suggestions(await go(LINES, ask))).toEqual([undefined, 'nectar', undefined, 'atta']);
    }
  });
  it('asks nothing when nothing is open or the time is over', async () => {
    const ask = asking([]);
    await go([LINES[0], LINES[2]], ask);
    await go(LINES, ask, 2_000);
    expect(ask).not.toHaveBeenCalled();
  });
});
