// Which Claude models read the entry, and what a call costs us.

export const DEFAULT_FIRST_MODEL = 'claude-haiku-5-5';
export const DEFAULT_STRONG_MODEL = 'claude-sonnet-5-6';

/** Fixed on purpose: the cost is an estimate for the founder, not an invoice. */
export const USD_TO_INR = 90;

interface Price {
  /** USD per million tokens. */
  input: number;
  output: number;
}

const STRONG_PRICE: Price = { input: 2, output: 10 };
const PRICES: Record<string, Price> = {
  [DEFAULT_FIRST_MODEL]: { input: 0.1, output: 0.5 },
  [DEFAULT_STRONG_MODEL]: STRONG_PRICE,
};

type Env = Record<string, string | undefined>;

export function modelIds(env: Env = process.env): { first: string; strong: string } {
  return {
    first: env.AI_BUNDLE_MODEL?.trim() || DEFAULT_FIRST_MODEL,
    strong: env.AI_BUNDLE_STRONG_MODEL?.trim() || DEFAULT_STRONG_MODEL,
  };
}

/** An unknown model is counted at the strong price, so a new id never looks free. */
export function modelCostPaise(model: string, inputTokens: number, outputTokens: number): number {
  const price = Object.hasOwn(PRICES, model) ? PRICES[model] : STRONG_PRICE;
  const usd = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  return usd * USD_TO_INR * 100;
}
