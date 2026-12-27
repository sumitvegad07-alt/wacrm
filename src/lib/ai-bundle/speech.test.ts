import { describe, expect, it, vi } from 'vitest';
import type { VoicePart } from './media';
import { SarvamSpeech, SpeechError, speechFromEnv, transcribeAll, type SpeechToText } from './speech';

const part = (seconds = 10, first = 1): VoicePart => ({ bytes: new Uint8Array([first, 2, 3]), mimeType: 'audio/aac', seconds });
const ok = (transcript: unknown) => new Response(JSON.stringify({ transcript }), { status: 200 });
const sarvam = (fetchFn: unknown) => new SarvamSpeech('test-key', fetchFn as typeof fetch, 0);

describe('SarvamSpeech', () => {
  it('sends what the documentation asks for', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ok(' do box Parle G '));
    expect(await sarvam(fetchFn).transcribe(part(), 'gu')).toEqual({ text: 'do box Parle G' });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.sarvam.ai/speech-to-text');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'api-subscription-key': 'test-key' });
    const form = init.body as FormData;
    expect([form.get('model'), form.get('mode'), form.get('language_code')]).toEqual(['saaras:v4', 'codemix', 'gu-IN']);
    const file = form.get('file') as File;
    expect([file.name, file.type, file.size]).toEqual(['note.aac', 'audio/aac', 3]);
  });
  it.each([['auto', 'unknown'], ['hi', 'hi-IN'], ['en', 'en-IN']] as const)('language %s is %s', async (language, wanted) => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ok('x'));
    await sarvam(fetchFn).transcribe(part(), language);
    expect((fetchFn.mock.calls[0][1].body as FormData).get('language_code')).toBe(wanted);
  });
  it.each([429, 500, 503])('tries once more after %d', async (status) => {
    const fetchFn = vi.fn().mockResolvedValueOnce(new Response('', { status })).mockResolvedValueOnce(ok('yes'));
    expect((await sarvam(fetchFn).transcribe(part(), 'auto')).text).toBe('yes');
  });
  it('tries once more after a network error, and only once', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(sarvam(fetchFn).transcribe(part(), 'auto')).rejects.toBeInstanceOf(SpeechError);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
  it.each([400, 402, 403])('does not repeat %d', async (status) => {
    const fetchFn = vi.fn(async () => new Response('secret detail', { status }));
    await expect(sarvam(fetchFn).transcribe(part(), 'auto')).rejects.toThrow(/^speech$/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
  it('refuses an answer without a transcript', async () => {
    await expect(sarvam(async () => ok(null)).transcribe(part(), 'auto')).rejects.toBeInstanceOf(SpeechError);
  });
});

it('has no service without a key', () => {
  expect(speechFromEnv({})).toBeNull();
  expect(speechFromEnv({ SARVAM_API_KEY: '  ' })).toBeNull();
  expect(speechFromEnv({ SARVAM_API_KEY: 'k' })?.name).toBe('sarvam');
});

describe('transcribeAll', () => {
  const fake = (transcribe: SpeechToText['transcribe']): SpeechToText => ({ name: 'fake', paisePerSecond: 1, transcribe });
  it('runs together and joins in the spoken order', async () => {
    const speech = fake(async (p) => {
      await new Promise((r) => setTimeout(r, p.bytes[0] === 1 ? 20 : 1));
      return { text: `part${p.bytes[0]}` };
    });
    expect(await transcribeAll(speech, [part(28, 1), part(5, 2)], 'auto', Date.now() + 1000)).toEqual({ text: 'part1 part2', seconds: 33 });
  });
  it('fails as a whole and says how much was heard', async () => {
    const speech = fake(async (p) => {
      if (p.bytes[0] === 2) throw new SpeechError();
      return { text: 'a' };
    });
    await expect(transcribeAll(speech, [part(28, 1), part(5, 2)], 'auto', Date.now() + 1000)).rejects.toMatchObject({ heardSeconds: 28 });
  });
  it('stops at the deadline and cancels the calls', async () => {
    let signal: AbortSignal | undefined;
    const speech = fake((_p, _l, s) => {
      signal = s;
      return new Promise(() => {});
    });
    await expect(transcribeAll(speech, [part()], 'auto', Date.now() + 10)).rejects.toBeInstanceOf(SpeechError);
    expect(signal?.aborted).toBe(true);
  });
});
