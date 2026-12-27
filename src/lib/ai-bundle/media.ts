// Opens the photo or recording the phone sent. The declared type is ignored: the
// first bytes decide. Audio is measured from its own frames, so a wrong header or a
// wrong claim by the phone cannot get a long recording past the limit.

import { AI_MAX_MEDIA_BYTES, type AiKind } from './contract';

export class MediaError extends Error {
  constructor(readonly code: 'bad_media' | 'too_large') {
    super(code);
    this.name = 'MediaError';
  }
}

export type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type VoiceMime = 'audio/aac' | 'audio/wav';

export interface Photo {
  kind: 'photo';
  mimeType: PhotoMime;
  /** The checked base64, sent on as it came. */
  base64: string;
}

export interface VoicePart {
  bytes: Uint8Array;
  mimeType: VoiceMime;
  seconds: number;
}

export interface Voice {
  kind: 'voice';
  mimeType: VoiceMime;
  seconds: number;
  /** Cut into parts the speech service accepts. Nothing is re-encoded. */
  split(): VoicePart[];
}

export type Media = Photo | Voice;

/** The speech service takes 30 seconds. Two are kept as a margin. */
export const MAX_PART_SECONDS = 28;
/** A last part shorter than this is avoided by cutting the one before it earlier. */
const MIN_LAST_PART_SECONDS = 1;
const QUIET_SEARCH_SECONDS = 2;

const bad = () => new MediaError('bad_media');

export function decodeBase64(base64: string): Buffer {
  if (base64.length === 0 || base64.length % 4 !== 0) throw bad();
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if ((base64.length / 4) * 3 - padding > AI_MAX_MEDIA_BYTES) throw new MediaError('too_large');
  // Buffer skips characters it does not know, so the way back must give the same text.
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.toString('base64') !== base64) throw bad();
  return bytes;
}

export function openMedia(kind: AiKind, base64: string): Media {
  const bytes = decodeBase64(base64);
  if (kind === 'photo') {
    const mimeType = photoType(bytes);
    if (!mimeType) throw bad();
    return { kind, mimeType, base64 };
  }
  if (ascii(bytes, 0, 4) === 'RIFF') return openWav(bytes);
  return openAdts(bytes);
}

/** Where the sound starts: some recorders put an ID3 tag in front of it. */
function afterId3(b: Buffer): number {
  if (b.length < 10 || ascii(b, 0, 3) !== 'ID3') return 0;
  // The size is written in 7-bit bytes. Bit 4 of the flags means a footer of 10 more.
  const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  return 10 + size + (b[5] & 0x10 ? 10 : 0);
}

function ascii(bytes: Buffer, from: number, to: number): string {
  return bytes.toString('latin1', from, to);
}

function photoType(b: Buffer): PhotoMime | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png';
  if (b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** How long the next part may be, so that no part is a useless sliver. */
function partLimit(remaining: number): number {
  return Math.min(MAX_PART_SECONDS, remaining - MIN_LAST_PART_SECONDS);
}

// ---------------------------------------------------------------- ADTS AAC

const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

interface Frame {
  start: number;
  end: number;
  samples: number;
}

function openAdts(b: Buffer): Voice {
  const frames: Frame[] = [];
  let rate = 0;
  let at = afterId3(b);
  let samples = 0;

  // The first frame must be right. After that, whatever is no frame ends the sound:
  // zeros or a tag at the end are no reason to lose a whole voice note. Fewer than 7 bytes left is a cut-off header: the recorder was stopped mid-frame.
  while (at + 7 <= b.length) {
    // 12 sync bits, then the MPEG version bit (either is fine), then a layer of 00.
    // Anything else is not AAC. MP3 has the same sync but another layer.
    if (b[at] !== 0xff || (b[at + 1] & 0xf6) !== 0xf0) break;
    const frameRate = SAMPLE_RATES[(b[at + 2] >> 2) & 0x0f];
    if (!frameRate || (rate && frameRate !== rate)) break;

    const headerBytes = b[at + 1] & 1 ? 7 : 9;
    const length = ((b[at + 3] & 0x03) << 11) | (b[at + 4] << 3) | (b[at + 5] >> 5);
    if (length <= headerBytes || at + length > b.length) break; // cut-off last frame
    rate = frameRate;

    const frameSamples = 1024 * ((b[at + 6] & 0x03) + 1);
    frames.push({ start: at, end: at + length, samples: frameSamples });
    samples += frameSamples;
    at += length;
  }
  if (frames.length === 0) throw bad();

  return {
    kind: 'voice',
    mimeType: 'audio/aac',
    seconds: samples / rate,
    split() {
      const parts: VoicePart[] = [];
      let first = 0;
      let left = samples;
      while (first < frames.length) {
        const limit = left / rate <= MAX_PART_SECONDS ? left : partLimit(left / rate) * rate;
        let next = first;
        let taken = 0;
        while (next < frames.length && (next === first || taken + frames[next].samples <= limit)) {
          taken += frames[next].samples;
          next++;
        }
        parts.push({
          bytes: b.subarray(frames[first].start, frames[next - 1].end),
          mimeType: 'audio/aac',
          seconds: taken / rate,
        });
        first = next;
        left -= taken;
      }
      return parts;
    },
  };
}

// ---------------------------------------------------------------- 16-bit PCM WAV

const PCM = 1;
const EXTENSIBLE = 0xfffe;
const WAV_CHUNKS = new Set(['fmt ', 'data', 'LIST', 'fact', 'FLLR', 'JUNK', 'bext', 'id3 ']);

function openWav(b: Buffer): Voice {
  if (b.length < 12 || ascii(b, 8, 12) !== 'WAVE') throw bad();

  let format: { channels: number; rate: number } | null = null;
  let data: Buffer | null = null;

  for (let at = 12; at + 8 <= b.length; ) {
    const id = ascii(b, at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + size > b.length) throw bad();
      let tag = b.readUInt16LE(body);
      if (tag === EXTENSIBLE && size >= 26) tag = b.readUInt16LE(body + 24);
      const channels = b.readUInt16LE(body + 2);
      const rate = b.readUInt32LE(body + 4);
      if (
        tag !== PCM ||
        b.readUInt16LE(body + 14) !== 16 ||
        channels < 1 ||
        channels > 2 ||
        b.readUInt16LE(body + 12) !== channels * 2 ||
        rate < 8000 ||
        rate > 96000
      ) {
        throw bad();
      }
      format = { channels, rate };
    } else if (id === 'data') {
      // A recorder that was stopped early leaves 0 or 0xFFFFFFFF here. The sound is
      // then everything up to the end of the file.
      const end = size === 0 || body + size > b.length ? b.length : body + size;
      data = b.subarray(body, end);
      if (format || size === 0 || end === b.length) break;
    }
    at = body + size + (size % 2);
    // Some writers forget the padding byte after an odd chunk.
    if (size % 2 && WAV_CHUNKS.has(ascii(b, at - 1, at + 3))) at -= 1;
  }
  if (!format || !data) throw bad();

  const { channels, rate } = format;
  const frameBytes = channels * 2;
  const pcm = data;
  const total = Math.floor(pcm.length / frameBytes);
  if (total === 0) throw bad();

  return {
    kind: 'voice',
    mimeType: 'audio/wav',
    seconds: total / rate,
    split() {
      const parts: VoicePart[] = [];
      let start = 0;
      while (start < total) {
        const left = total - start;
        const end =
          left / rate <= MAX_PART_SECONDS
            ? total
            : quietestPoint(pcm, frameBytes, rate, start + Math.floor(partLimit(left / rate) * rate));
        parts.push({
          bytes: wavFile(pcm.subarray(start * frameBytes, end * frameBytes), channels, rate),
          mimeType: 'audio/wav',
          seconds: (end - start) / rate,
        });
        start = end;
      }
      return parts;
    },
  };
}

/** The middle of the quietest 50 ms in the two seconds before `latest`. */
function quietestPoint(pcm: Buffer, frameBytes: number, rate: number, latest: number): number {
  const window = Math.floor(rate / 20);
  const step = Math.floor(rate / 100);
  let best = latest;
  let bestLoudness = Infinity;
  for (let at = latest - QUIET_SEARCH_SECONDS * rate; at + window <= latest; at += step) {
    let loudness = 0;
    for (let i = at * frameBytes; i < (at + window) * frameBytes; i += 2) {
      loudness += Math.abs(pcm.readInt16LE(i));
    }
    // `<=` prefers the later of two equal places, which gives fewer parts.
    if (loudness <= bestLoudness) {
      bestLoudness = loudness;
      best = at + Math.floor(window / 2);
    }
  }
  return best;
}

function wavFile(pcm: Buffer, channels: number, rate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(PCM, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
