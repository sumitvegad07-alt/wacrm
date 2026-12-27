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
  /** Matching the names stops here, or MAX_MATCH_MS after it began. */
  match: 55_000,
  finish: 57_000,
} as const;

/** Matching is ordinary computing that nothing can interrupt, so it watches the clock
 *  itself. 20,000 products and 100 lines take one to two seconds; past the limit the
 *  names that are left are offered as a choice or not at all. */
export const MAX_MATCH_MS = 4_000;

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
