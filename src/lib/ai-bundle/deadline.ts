// One clock for the whole request. The route may live 60 seconds, so every slow
// step is given a point in time by which it must be over, instead of its own
// timeout that adds up with the others.

export class DeadlineError extends Error {
  constructor() {
    super('deadline');
    this.name = 'DeadlineError';
  }
}

/** Milliseconds after the request arrived. */
export const BUDGET = {
  /** Who is it, and the body has been read. */
  prepare: 15_000,
  reserve: 20_000,
  /** Speech must be over by here, so that the first model still gets its turn. */
  speech: 38_000,
  /** The last model answer that can still be used. */
  models: 52_000,
  /** The customer and product lists. They load beside the models. */
  lookups: 53_000,
  finish: 57_000,
} as const;

/** Not worth starting a model call with less time than this. */
export const MIN_MODEL_MS = 6_000;

/** Settles when `work` does, or rejects with DeadlineError at `deadline`. The work
 *  itself is not stopped: pass it an AbortSignal where it can take one. */
export async function withDeadline<T>(work: PromiseLike<T>, deadline: number, now: () => number = Date.now): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DeadlineError()), Math.max(0, deadline - now()));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
