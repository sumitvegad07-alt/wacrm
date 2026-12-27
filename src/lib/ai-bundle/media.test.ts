import { describe, expect, it } from 'vitest';
import { AI_MAX_MEDIA_BYTES } from './contract';
import { MediaError, openMedia, type Voice } from './media';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

function code(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    if (e instanceof MediaError) return e.code;
    throw e;
  }
  return 'ok';
}

function adtsFrame({ mpeg2 = false, rateIndex = 8, size = 40, crc = false, blocks = 1, fill = 0x55 } = {}): Buffer {
  const f = Buffer.alloc(size, fill);
  f[0] = 0xff;
  f[1] = 0xf0 | (mpeg2 ? 8 : 0) | (crc ? 0 : 1);
  f[2] = (1 << 6) | (rateIndex << 2);
  f[3] = (1 << 6) | ((size >> 11) & 3);
  f[4] = (size >> 3) & 0xff;
  f[5] = ((size & 7) << 5) | 0x1f;
  f[6] = 0xfc | (blocks - 1);
  return f;
}
const adts = (n: number, o = {}) => Buffer.concat(Array.from({ length: n }, () => adtsFrame(o)));
const voice = (b: Uint8Array) => openMedia('voice', b64(b)) as Voice;

interface WavOptions { rate?: number; channels?: number; bits?: number; tag?: number; dataSize?: number; before?: Buffer[]; after?: Buffer[]; /** The format inside WAVE_FORMAT_EXTENSIBLE. */ real?: number }
function chunk(id: string, body: Buffer, size = body.length): Buffer {
  const h = Buffer.alloc(8);
  h.write(id, 0, 'latin1');
  h.writeUInt32LE(size, 4);
  return Buffer.concat([h, body, Buffer.alloc(body.length % 2)]);
}
function wav(pcm: Buffer, { rate = 8000, channels = 1, bits = 16, tag = 1, dataSize, before = [], after = [], real }: WavOptions = {}): Buffer {
  const fmt = Buffer.alloc(real === undefined ? 16 : 40);
  if (real !== undefined) fmt.writeUInt16LE(real, 24);
  fmt.writeUInt16LE(tag, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE((rate * channels * bits) / 8, 8);
  fmt.writeUInt16LE((channels * bits) / 8, 12);
  fmt.writeUInt16LE(bits, 14);
  const body = Buffer.concat([Buffer.from('WAVE'), ...before, chunk('fmt ', fmt), chunk('data', pcm, dataSize), ...after]);
  return chunk('RIFF', body);
}
/** Loud noise, silent between the given seconds. */
function noise(seconds: number, quiet: [number, number][] = [], rate = 8000): Buffer {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    if (!quiet.some(([a, z]) => t >= a && t < z)) b.writeInt16LE(i % 2 ? 9000 : -9000, i * 2);
  }
  return b;
}

describe('photo', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  it('goes by the first bytes', () => {
    expect(openMedia('photo', b64(jpeg))).toMatchObject({ mimeType: 'image/jpeg' });
    expect(openMedia('photo', b64(Buffer.from('89504e470d0a1a0a0000', 'hex')))).toMatchObject({ mimeType: 'image/png' });
    expect(openMedia('photo', b64(Buffer.from('RIFFxxxxWEBPVP8 ')))).toMatchObject({ mimeType: 'image/webp' });
  });
  it('refuses other files, and sound sent as a photo', () => {
    expect(code(() => openMedia('photo', b64(Buffer.from('%PDF-1.7 hello'))))).toBe('bad_media');
    expect(code(() => openMedia('photo', b64(Buffer.from('GIF89a......'))))).toBe('bad_media');
    expect(code(() => openMedia('photo', b64(adts(3))))).toBe('bad_media');
    expect(code(() => openMedia('voice', b64(jpeg)))).toBe('bad_media');
  });
});

describe('base64', () => {
  it.each(['', 'abc', '/9j/\n4AA', 'data:image/jpeg;base64,/9j/4AAQ', '/9j/4A-_', '====', '/9j/4AAB=AAA', '/9j/4B=='])('refuses %j', (text) => {
    expect(code(() => openMedia('photo', text))).toBe('bad_media');
  });
  it('takes the largest allowed file and refuses one byte more', () => {
    const file = Buffer.alloc(AI_MAX_MEDIA_BYTES);
    file.set([0xff, 0xd8, 0xff, 0xe0]);
    expect(code(() => openMedia('photo', b64(file)))).toBe('ok');
    expect(code(() => openMedia('photo', b64(Buffer.concat([file, Buffer.alloc(1)]))))).toBe('too_large');
  });
});

describe('ADTS AAC', () => {
  // 16 kHz: one frame is 1024 / 16000 = 0.064 s
  it.each([false, true])('measures frames, MPEG-2 id %s', (mpeg2) => {
    expect(voice(adts(100, { mpeg2 })).seconds).toBeCloseTo(6.4);
  });
  it('knows the checksum header, other rates and several blocks in one frame', () => {
    expect(voice(adts(10, { crc: true })).seconds).toBeCloseTo(0.64);
    expect(voice(adts(10, { rateIndex: 4 })).seconds).toBeCloseTo(10240 / 44100);
    expect(voice(adts(10, { blocks: 4 })).seconds).toBeCloseTo(2.56);
  });
  it('drops a cut-off last frame, also inside its header', () => {
    for (const keep of [3, 20]) {
      const v = voice(Buffer.concat([adts(5), adtsFrame().subarray(0, keep)]));
      expect(v.seconds).toBeCloseTo(0.32);
      expect(v.split()[0].bytes.length).toBe(200);
    }
  });
  it.each([
    ['zeros', Buffer.alloc(64)], ['a tag at the end', Buffer.concat([Buffer.from('TAG'), Buffer.alloc(125)])],
    ['another rate', adts(2, { rateIndex: 4 })], ['an impossible length', Buffer.from([0xff, 0xf1, 0x60, 0x40, 0, 0x1f, 0xfc, 0, 0])],
  ])('after good frames, %s end the file', (_name, junk) => {
    const v = voice(Buffer.concat([adts(5), junk]));
    expect(v.seconds).toBeCloseTo(0.32);
    expect(Buffer.concat(v.split().map((p) => p.bytes)).equals(adts(5))).toBe(true);
  });
  it('skips an ID3 header, and does not send it on', () => {
    const id3 = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 1, 2]), Buffer.alloc(130, 0xff)]);
    const v = voice(Buffer.concat([id3, adts(5)]));
    expect(v.seconds).toBeCloseTo(0.32);
    expect(Buffer.from(v.split()[0].bytes).equals(adts(5))).toBe(true);
    expect(code(() => voice(id3))).toBe('bad_media');
  });
  it('refuses a wrong first sync, MP3, an impossible length and no whole frame', () => {
    const wrong = adts(5);
    wrong[0] = 0;
    const mp3 = adts(3);
    mp3[1] = 0xfb;
    const short = adts(3);
    short.set([0x40, 0, 0xbf], 3);
    for (const file of [wrong, mp3, short, adtsFrame().subarray(0, 30), adts(3, { rateIndex: 14 })]) {
      expect(code(() => voice(file))).toBe('bad_media');
    }
  });
  it('splits on frame borders, at most 28 seconds each, losing nothing', () => {
    const file = adts(1000); // 64 s
    const parts = voice(file).split();
    expect(parts).toHaveLength(3);
    expect(Buffer.concat(parts.map((p) => p.bytes)).equals(file)).toBe(true);
    for (const p of parts) {
      expect(p.seconds).toBeLessThanOrEqual(28);
      expect(p.bytes.length % 40).toBe(0);
      expect([p.bytes[0], p.bytes[1]]).toEqual([0xff, 0xf1]);
    }
  });
  it('leaves no sliver at the end', () => {
    const parts = voice(adts(438)).split(); // 28.03 s
    expect(parts).toHaveLength(2);
    expect(parts[1].seconds).toBeGreaterThanOrEqual(1);
  });
  it('keeps a short note whole', () => expect(voice(adts(100)).split()).toHaveLength(1));
});

describe('WAV', () => {
  it('measures, also with other chunks around and in stereo', () => {
    expect(voice(wav(noise(3))).seconds).toBeCloseTo(3);
    expect(voice(wav(noise(3), { channels: 2 })).seconds).toBeCloseTo(1.5);
    const v = voice(wav(noise(3), { before: [chunk('FLLR', Buffer.alloc(4001))], after: [chunk('LIST', Buffer.alloc(500))] }));
    expect(v.seconds).toBeCloseTo(3);
  });
  it('knows WAVE_FORMAT_EXTENSIBLE by the format inside it', () => {
    expect(voice(wav(noise(3), { tag: 0xfffe, real: 1 })).seconds).toBeCloseTo(3);
    expect(code(() => voice(wav(noise(3), { tag: 0xfffe, real: 3 })))).toBe('bad_media');
  });
  it('accepts an odd chunk with and without its padding byte', () => {
    const odd = chunk('LIST', Buffer.alloc(27, 65));
    expect(voice(wav(noise(3), { before: [odd] })).seconds).toBeCloseTo(3);
    expect(voice(wav(noise(3), { before: [odd.subarray(0, -1)] })).seconds).toBeCloseTo(3);
  });
  it.each([0, 0xffffffff, 99_999_999])('reads to the end when the data size says %d', (dataSize) => {
    expect(voice(wav(noise(3), { dataSize })).seconds).toBeCloseTo(3);
  });
  it('cannot be tricked by a header that claims less than the sound it has', () => {
    // Only the declared part is used, so only that part is ever sent on.
    const v = voice(wav(noise(10), { dataSize: 16000 }));
    expect(v.seconds).toBeCloseTo(1);
    expect(v.split().reduce((n, p) => n + p.bytes.length, 0)).toBe(16044);
  });
  it('refuses 8-bit, float, compressed, no sound and no format', () => {
    for (const file of [wav(noise(1), { bits: 8 }), wav(noise(1), { tag: 3 }), wav(noise(1), { tag: 85 }), wav(Buffer.alloc(0)),
      chunk('RIFF', Buffer.concat([Buffer.from('WAVE'), chunk('data', noise(1))])), Buffer.from('RIFF1234AVI ')]) {
      expect(code(() => voice(file))).toBe('bad_media');
    }
  });
  it('cuts in the pause and writes a right header for each part', () => {
    const pcm = noise(60, [[27, 27.2], [53.5, 53.7]]);
    const parts = voice(wav(pcm)).split();
    expect(parts).toHaveLength(3);
    expect(parts[0].seconds).toBeGreaterThan(27);
    expect(parts[0].seconds).toBeLessThan(27.2);
    expect(parts[0].seconds + parts[1].seconds).toBeGreaterThan(53.5);
    expect(parts[0].seconds + parts[1].seconds).toBeLessThan(53.7);
    expect(Buffer.concat(parts.map((p) => Buffer.from(p.bytes).subarray(44))).equals(pcm)).toBe(true);
    for (const p of parts) {
      const again = voice(p.bytes);
      expect(again.seconds).toBeCloseTo(p.seconds);
      expect(Buffer.from(p.bytes).readUInt32LE(4)).toBe(p.bytes.length - 8);
      expect(Buffer.from(p.bytes).readUInt32LE(40)).toBe(p.bytes.length - 44);
    }
  });
  it('never goes over 28 seconds without a pause, and leaves no sliver', () => {
    const parts = voice(wav(noise(56.02))).split();
    for (const p of parts) {
      expect(p.seconds).toBeLessThanOrEqual(28);
      expect(p.seconds).toBeGreaterThan(0.9);
    }
  });
});
