// Speech to text behind one small interface, so the service can be swapped.
// Sarvam: https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe
// Nothing that was said, and no error text from the service, is ever logged.

import type { AiLanguage } from './contract';
import { withDeadline } from './deadline';
import type { VoicePart } from './media';

export interface SpeechToText {
  name: string;
  /** Rs 0.49 a minute is 49 / 60 paise a second. */
  paisePerSecond: number;
  transcribe(part: Pick<VoicePart, 'bytes' | 'mimeType'>, language: AiLanguage, signal?: AbortSignal): Promise<{ text: string }>;
}

/** `heardSeconds`: what the service did hear before it failed, because that is paid. */
export class SpeechError extends Error {
  constructor(readonly heardSeconds = 0) {
    super('speech');
    this.name = 'SpeechError';
  }
}

const SARVAM_URL = 'https://api.sarvam.ai/speech-to-text';
const TRY_TIMEOUT_MS = 15_000;
const RETRY_AFTER_MS = 500;
const RETRY_STATUS = new Set([429, 500, 503]);
const LANGUAGE_CODES: Record<AiLanguage, string> = { auto: 'unknown', hi: 'hi-IN', gu: 'gu-IN', en: 'en-IN' };

export class SarvamSpeech implements SpeechToText {
  readonly name = 'sarvam';
  readonly paisePerSecond = 49 / 60;

  constructor(
    private readonly key: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly retryAfterMs = RETRY_AFTER_MS,
  ) {}

  async transcribe(part: Pick<VoicePart, 'bytes' | 'mimeType'>, language: AiLanguage, signal?: AbortSignal): Promise<{ text: string }> {
    for (let attempt = 0; ; attempt++) {
      const answer = await this.once(part, language, signal);
      if (typeof answer === 'string') return { text: answer };
      if (!answer.retry || attempt > 0 || signal?.aborted) throw new SpeechError();
      await new Promise((resolve) => setTimeout(resolve, this.retryAfterMs));
    }
  }

  private async once(part: Pick<VoicePart, 'bytes' | 'mimeType'>, language: AiLanguage, signal?: AbortSignal): Promise<string | { retry: boolean }> {
    const form = new FormData();
    const fileName = part.mimeType === 'audio/wav' ? 'note.wav' : 'note.aac';
    form.append('file', new Blob([new Uint8Array(part.bytes)], { type: part.mimeType }), fileName);
    form.append('model', 'saaras:v4');
    form.append('mode', 'codemix');
    form.append('language_code', LANGUAGE_CODES[language]);

    const timeout = AbortSignal.timeout(TRY_TIMEOUT_MS);
    let response: Response;
    let body: unknown;
    try {
      response = await this.fetchFn(SARVAM_URL, {
        method: 'POST',
        headers: { 'api-subscription-key': this.key },
        body: form,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) return { retry: RETRY_STATUS.has(response.status) };
      body = await response.json();
    } catch {
      return { retry: true };
    }
    const transcript = (body as { transcript?: unknown } | null)?.transcript;
    return typeof transcript === 'string' ? transcript.trim() : { retry: false };
  }
}

export function speechFromEnv(env: Record<string, string | undefined> = process.env): SpeechToText | null {
  const key = env.SARVAM_API_KEY?.trim();
  return key ? new SarvamSpeech(key) : null;
}

/** All parts at once, joined in the order they were spoken. One missing part would
 *  silently lose order lines, so it fails the whole note. */
export async function transcribeAll(speech: SpeechToText, parts: VoicePart[], language: AiLanguage, deadline: number): Promise<{ text: string; seconds: number }> {
  const stop = new AbortController();
  const heard: (string | null)[] = parts.map(() => null);
  const heardSeconds = () => parts.reduce((sum, p, i) => (heard[i] === null ? sum : sum + p.seconds), 0);
  try {
    const results = await withDeadline(
      Promise.allSettled(
        parts.map(async (part, i) => {
          heard[i] = (await speech.transcribe(part, language, stop.signal)).text;
        }),
      ),
      deadline,
    );
    if (results.some((r) => r.status === 'rejected')) throw new SpeechError(heardSeconds());
  } catch {
    throw new SpeechError(heardSeconds());
  } finally {
    stop.abort();
  }
  return { text: heard.filter(Boolean).join(' '), seconds: heardSeconds() };
}
