// Voice messages. See docs/PROTOCOL.md, "Voice messages".
// Whatever the browser's recorder writes (WebM in Chromium, WebM or Ogg in Firefox) is unpacked to its bare Opus packets and
// packed again as the same minimal Ogg Opus file: every client gets one format with a length and seeking, and nothing in the
// file tells which browser, system or time it came from. Cutting an end off only leaves packets out.
import { VOICE_MIME, cleanVoice, type Att } from './attach.ts';

/** Longest recording. */
export const VOICE_MAX_MS = 5 * 60_000;
/** Shorter ones are a slip of the finger. */
export const VOICE_MIN_MS = 500;
/** Speech is clear at this rate, and a minute is about 125 KB. */
export const VOICE_BPS = 16_000;
/** Low-data mode loads voice messages up to this size by itself. */
export const VOICE_AUTO = 150_000;

/** Samples (48 kHz) in one Opus packet, from its first byte(s) (RFC 6716, 3.1). 0 when it is not a valid packet. */
export function opusSamples(p: Uint8Array): number {
	if (!p.length) return 0;
	const config = p[0] >> 3;
	const code = p[0] & 3;
	const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
	const count = code === 0 ? 1 : code < 3 ? 2 : p.length > 1 ? p[1] & 63 : 0;
	const total = frame * count;
	return total <= 5760 ? total : 0; // never more than 120 ms
}

type Opus = { packets: Uint8Array[]; preSkip: number };

const preSkipOf = (head: Uint8Array): number =>
	head.length >= 19 && ascii(head, 0, 8) === 'OpusHead' ? head[10] | (head[11] << 8) : 312;
const ascii = (b: Uint8Array, at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));

// Elements whose content is read; everything else (app names, dates, cues) is skipped.
const MASTERS = new Set([0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0]);

/** The Opus packets of a WebM file with one audio track. Recorders write "unknown" sizes, so masters are simply walked into. */
function fromWebm(b: Uint8Array): Opus | null {
	const packets: Uint8Array[] = [];
	let preSkip = 312;
	let at = 0;
	while (at < b.length) {
		const idLen = Math.clz32(b[at]) - 23;
		if (idLen > 4 || at + idLen >= b.length) break;
		let id = 0;
		for (let i = 0; i < idLen; i++) id = id * 256 + b[at + i];
		at += idLen;
		const sizeLen = Math.clz32(b[at]) - 23;
		if (sizeLen > 8 || at + sizeLen > b.length) break;
		let size = b[at] & (0xff >> sizeLen);
		for (let i = 1; i < sizeLen; i++) size = size * 256 + b[at + i];
		at += sizeLen;
		if (MASTERS.has(id)) continue;
		if (at + size > b.length) break; // cut off: keep what is whole
		const data = b.subarray(at, at + size);
		at += size;
		if (id === 0x86 && ascii(data, 0, data.length).replace(/\0+$/, '') !== 'A_OPUS') return null;
		if (id === 0x63a2) preSkip = preSkipOf(data);
		if (id === 0xa3 || id === 0xa1) {
			const head = Math.clz32(data[0]) - 23 + 3; // track number, 16-bit time, flags
			if (data[head - 1] & 0x06) return null; // laced blocks: no recorder writes them for Opus
			if (data.length > head) packets.push(data.subarray(head));
		}
	}
	return packets.length ? { packets, preSkip } : null;
}

/** The Opus packets of an Ogg file with one stream. */
function fromOgg(b: Uint8Array): Opus | null {
	const all: Uint8Array[] = [];
	let part: Uint8Array[] = [];
	let at = 0;
	while (at + 27 <= b.length && ascii(b, at, 4) === 'OggS') {
		const segs = b[at + 26];
		let data = at + 27 + segs;
		for (let i = 0; i < segs; i++) {
			const n = b[at + 27 + i];
			if (data + n > b.length) return finish();
			part.push(b.subarray(data, data + n));
			data += n;
			if (n < 255) {
				all.push(join(part));
				part = [];
			}
		}
		at = data;
	}
	return finish();

	function finish(): Opus | null {
		if (all.length < 3 || ascii(all[0], 0, 8) !== 'OpusHead') return null;
		return { packets: all.slice(2).filter((p) => p.length), preSkip: preSkipOf(all[0]) };
	}
}

function join(parts: Uint8Array[]): Uint8Array {
	if (parts.length === 1) return parts[0];
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
	let r = i << 24;
	for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
	return r >>> 0;
});

function page(flags: number, samples: number, seq: number, packets: Uint8Array[]): Uint8Array {
	const lacing: number[] = [];
	for (const p of packets) {
		for (let n = p.length; ; n -= 255) {
			lacing.push(Math.min(n, 255));
			if (n < 255) break;
		}
	}
	const head = new Uint8Array(27 + lacing.length);
	const v = new DataView(head.buffer);
	head.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
	v.setUint32(6, samples, true); // five minutes fit in 32 bits many times over
	v.setUint32(14, 1, true); // stream number: always the same, it would only be a fingerprint
	v.setUint32(18, seq, true);
	head[26] = lacing.length;
	head.set(lacing, 27);
	const out = join([head, ...packets]);
	let crc = 0;
	for (const x of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ x) & 0xff]) >>> 0;
	new DataView(out.buffer).setUint32(22, crc, true);
	return out;
}

/** The samples a decoder needs before its output is right again (80 ms, RFC 7845, 4.6). */
const PRE_ROLL = 3840;

/**
 * Turns a recording into the file that is sent; null when it holds no Opus sound. `ms` is the exact length. A recording made
 * with pauses is one part per stretch. `cut` keeps only that stretch (milliseconds). Nothing is decoded or encoded again.
 */
export function toVoiceFile(parts: Uint8Array[], cut?: { from: number; to: number }): { data: Uint8Array; ms: number } | null {
	const packets: Uint8Array[] = [];
	let skip = -1;
	for (const part of parts) {
		const opus = ascii(part, 0, 4) === 'OggS' ? fromOgg(part) : fromWebm(part);
		if (!opus) continue;
		if (skip < 0) skip = opus.preSkip;
		for (const p of opus.packets) if (opusSamples(p)) packets.push(p);
	}
	const whole = packets.reduce((n, p) => n + opusSamples(p), 0);
	const begin = Math.max(0, skip) + Math.round((cut?.from ?? 0) * 48);
	const end = cut ? Math.min(whole, skip + Math.round(cut.to * 48)) : whole;
	if (end - begin < 48) return null;

	// The first packet to keep, with room for the decoder to settle.
	let first = 0;
	let start = 0;
	while (start + opusSamples(packets[first]) <= begin - PRE_ROLL) start += opusSamples(packets[first++]);
	const preSkip = begin - start;
	const head = new Uint8Array(19);
	head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 1, preSkip & 255, preSkip >> 8, 0x80, 0xbb]); // "OpusHead", mono, 48000 Hz
	const tags = new Uint8Array(16);
	tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]); // "OpusTags", no program name, no comments
	const pages = [page(2, 0, 0, [head]), page(0, 0, 1, [tags])];
	const last = end - start;
	let total = 0;
	let group: Uint8Array[] = [];
	let segs = 0;
	let since = 0;
	const flush = (flags: number) => {
		pages.push(page(flags, Math.min(total, last), pages.length, group));
		group = [];
		segs = since = 0;
	};
	for (let i = first; total < last; i++) {
		const p = packets[i];
		const need = Math.floor(p.length / 255) + 1;
		if (group.length && (since >= 48_000 || segs + need > 255)) flush(0);
		group.push(p);
		segs += need;
		since += opusSamples(p);
		total += opusSamples(p);
	}
	flush(4);
	return { data: join(pages), ms: Math.round((end - begin) / 48) };
}

/** Bars of the small waveform. */
export const WAVE_BARS = 48;

/** Loudness readings (0..1, evenly spaced) to the waveform that travels inside the message: 5 bits per bar, as one of 0-9a-v. */
export function packWave(levels: number[], bars = WAVE_BARS): string {
	if (!levels.length) return '';
	const peaks = Array.from({ length: bars }, (_, i) => {
		const from = Math.floor((i * levels.length) / bars);
		const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / bars));
		return Math.max(...levels.slice(from, to));
	});
	const top = Math.max(0.05, ...peaks); // a silent recording stays flat
	return peaks.map((p) => Math.round(Math.min(1, Math.max(0, p / top)) * 31).toString(32)).join('');
}

/** Bar heights 0..1. */
export const unpackWave = (wave: string | undefined): number[] => [...(wave || '0'.repeat(WAVE_BARS))].map((c) => parseInt(c, 32) / 31);

/** 65000 → "1:05" */
export function clock(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const isVoice = (att: Att | null | undefined): boolean => att?.mime === VOICE_MIME;

/**
 * What a client without voice messages (0.10.10 and older) shows. It drops a message whose `att` it does not know, so a voice
 * message travels as `voice` next to a normal text. The sender cannot know the reader's language: all three are in it.
 */
export function voiceFallback(ms: number): string {
	return `🎤 Voice message (${clock(ms)}). Update MIGA to listen. · Sesli mesaj: dinlemek için MIGA'yı güncelle. · Ses habary: diňlemek üçin MIGA-ny täzele.`;
}

type Carrier = { text: string; att?: Att; voice?: unknown };

/** The form that leaves this device (to a chat, a group or a linked device): `att` becomes `voice` plus the readable text. */
export function voiceOut<T extends { text: string; att?: Att }>(m: T, withDelete = false): T {
	if (!m.att || !isVoice(m.att)) return m;
	const { att, ...rest } = m;
	return { ...rest, text: voiceFallback(att.dur ?? 0), voice: withDelete ? att : { ...att, del: undefined } } as unknown as T;
}

/** The same for what goes to a linked device: one message, or a page of the history. */
export function voiceSync<M extends object>(m: M): M {
	const s = m as { message?: Carrier; chats?: Record<string, Carrier[]> };
	if (s.message) return { ...m, message: voiceOut(s.message, true) };
	if (s.chats) return { ...m, chats: Object.fromEntries(Object.entries(s.chats).map(([k, list]) => [k, list.map((x) => voiceOut(x, true))])) };
	return m;
}

/** The other way round. A `voice` this version cannot read stays a text message. */
export function voiceIn<T extends object>(m: T, withDelete = false): T {
	const raw = (m as Partial<Carrier>).voice;
	if (raw === undefined) return m;
	const { voice: _, ...rest } = m as Carrier;
	const att = cleanVoice(raw, withDelete);
	return (att ? { ...rest, text: '', att } : rest) as T;
}
