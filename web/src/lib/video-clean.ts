// Strip location, device and comment metadata from videos and animated pictures.
// Offsets stay put: metadata boxes become `free` / Void of the same size. Unreadable files are refused.

export class CleanError extends Error {
	constructor() {
		super('unclean');
	}
}

const MAX_DEPTH = 12;
const MAX_BOXES = 4096;
const MARK_FREE = [0x66, 0x72, 0x65, 0x65]; // free

function u32(b: Uint8Array, i: number): number {
	return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
}
function u64(b: Uint8Array, i: number): number {
	const hi = u32(b, i);
	const lo = u32(b, i + 4);
	if (hi > 0x1fffff) throw new CleanError();
	return hi * 0x1_0000_0000 + lo;
}
function four(b: Uint8Array, i: number): string {
	return String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
}
function write32(b: Uint8Array, i: number, n: number): void {
	b[i] = (n >>> 24) & 255;
	b[i + 1] = (n >>> 16) & 255;
	b[i + 2] = (n >>> 8) & 255;
	b[i + 3] = n & 255;
}

type Box = { start: number; size: number; head: number; type: string; end: number };

function readBox(b: Uint8Array, at: number, limit: number): Box {
	if (at + 8 > limit) throw new CleanError();
	let size = u32(b, at);
	const type = four(b, at + 4);
	let head = 8;
	if (size === 1) {
		if (at + 16 > limit) throw new CleanError();
		size = u64(b, at + 8);
		head = 16;
	} else if (size === 0) size = limit - at;
	if (size < head || at + size > limit) throw new CleanError();
	return { start: at, size, head, type, end: at + size };
}

function asFree(b: Uint8Array, box: Box): void {
	b[box.start + 4] = MARK_FREE[0];
	b[box.start + 5] = MARK_FREE[1];
	b[box.start + 6] = MARK_FREE[2];
	b[box.start + 7] = MARK_FREE[3];
	b.fill(0, box.start + box.head, box.end);
}

function zeroTimes(b: Uint8Array, box: Box): void {
	const ver = b[box.start + box.head];
	const base = box.start + box.head + 4;
	if (ver === 1) {
		if (base + 16 > box.end) throw new CleanError();
		b.fill(0, base, base + 16);
	} else {
		if (base + 8 > box.end) throw new CleanError();
		b.fill(0, base, base + 8);
	}
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'moof', 'traf', 'mvex', 'udta', 'meta']);
const DROP = new Set(['udta', 'meta', 'uuid', 'gps ', 'skip']);
const KEEP = new Set([
	'ftyp', 'moov', 'mdat', 'free', 'wide', 'moof', 'mfra', 'sidx', 'styp', 'ssix', 'prft', 'emsg',
	'mvhd', 'trak', 'tkhd', 'mdia', 'mdhd', 'hdlr', 'minf', 'vmhd', 'smhd', 'dinf', 'dref', 'stbl',
	'stsd', 'stts', 'stsc', 'stsz', 'stz2', 'stco', 'co64', 'stss', 'ctts', 'sdtp', 'edts', 'elst',
	'mvex', 'trex', 'mehd', 'mfhd', 'traf', 'tfhd', 'trun', 'tfdt', 'mfro', 'tfra',
	'avcC', 'hvcC', 'vpcC', 'av1C', 'esds', 'pasp', 'colr', 'clap', 'btrt', 'fiel', 'gama'
]);
const KEEP_HANDLER = new Set(['vide', 'soun']);

function walkMp4(b: Uint8Array, start: number, end: number, depth: number, parent: string, state: { boxes: number; metaTraks: Box[] }): void {
	if (depth > MAX_DEPTH) throw new CleanError();
	let at = start;
	while (at + 8 <= end) {
		if (++state.boxes > MAX_BOXES) throw new CleanError();
		const box = readBox(b, at, end);
		if (box.type === 'free' || box.type === 'skip') {
			b.fill(0, box.start + box.head, box.end);
			at = box.end;
			continue;
		}
		if ((DROP.has(box.type) || !KEEP.has(box.type)) && (parent === '' || parent === 'moov' || parent === 'trak' || parent === 'mdia' || parent === 'minf')) {
			asFree(b, box);
			at = box.end;
			continue;
		}
		if (box.type === 'mvhd' || box.type === 'tkhd' || box.type === 'mdhd') zeroTimes(b, box);
		if (box.type === 'hdlr' && parent === 'mdia') {
			const handler = box.start + box.head + 8;
			if (handler + 4 <= box.end) {
				let h = four(b, handler);
				if ((h === 'mhlr' || h === 'dhlr') && handler + 8 <= box.end) h = four(b, handler + 4);
				if (!KEEP_HANDLER.has(h)) state.metaTraks.push(box);
			}
		}
		if (CONTAINERS.has(box.type) && box.type !== 'udta' && box.type !== 'meta') {
			let inner = box.start + box.head;
			if (box.type === 'meta') inner += 4;
			walkMp4(b, inner, box.end, depth + 1, box.type, state);
		}
		at = box.end;
	}
	if (at !== end && at !== start) {
		// trailing bytes inside a container: refuse rather than guess
		if (end - at >= 8) throw new CleanError();
	}
}

function findChild(b: Uint8Array, start: number, end: number, type: string): Box | null {
	let at = start;
	while (at + 8 <= end) {
		const box = readBox(b, at, end);
		if (box.type === type) return box;
		at = box.end;
	}
	return null;
}

function zeroTrackSamples(b: Uint8Array, trak: Box): void {
	const mdia = findChild(b, trak.start + trak.head, trak.end, 'mdia');
	if (!mdia) return;
	const minf = findChild(b, mdia.start + mdia.head, mdia.end, 'minf');
	if (!minf) return;
	const stbl = findChild(b, minf.start + minf.head, minf.end, 'stbl');
	if (!stbl) return;
	const stsz = findChild(b, stbl.start + stbl.head, stbl.end, 'stsz');
	const stz2 = findChild(b, stbl.start + stbl.head, stbl.end, 'stz2');
	const stsc = findChild(b, stbl.start + stbl.head, stbl.end, 'stsc');
	const stco = findChild(b, stbl.start + stbl.head, stbl.end, 'stco');
	const co64 = findChild(b, stbl.start + stbl.head, stbl.end, 'co64');
	if (!stsz && !stz2) throw new CleanError();
	const sizes: number[] = [];
	if (stsz) {
		const verHead = stsz.start + stsz.head;
		if (verHead + 12 > stsz.end) throw new CleanError();
		const sampleSize = u32(b, verHead + 4);
		const count = u32(b, verHead + 8);
		if (count > 100_000) throw new CleanError();
		if (sampleSize) for (let i = 0; i < count; i++) sizes.push(sampleSize);
		else {
			if (verHead + 12 + count * 4 > stsz.end) throw new CleanError();
			for (let i = 0; i < count; i++) sizes.push(u32(b, verHead + 12 + i * 4));
		}
	} else if (stz2) {
		const verHead = stz2.start + stz2.head;
		if (verHead + 12 > stz2.end) throw new CleanError();
		const field = b[verHead + 7];
		const count = u32(b, verHead + 8);
		if (count > 100_000 || (field !== 4 && field !== 8 && field !== 16)) throw new CleanError();
		let bit = 0;
		const data = verHead + 12;
		for (let i = 0; i < count; i++) {
			let value = 0;
			for (let k = 0; k < field; k++) {
				const byte = data + ((bit + k) >> 3);
				if (byte >= stz2.end) throw new CleanError();
				value = (value << 1) | ((b[byte] >> (7 - ((bit + k) & 7))) & 1);
			}
			sizes.push(value);
			bit += field;
		}
	}
	const offsets: number[] = [];
	if (stco) {
		const n = u32(b, stco.start + stco.head + 4);
		if (n > 100_000 || stco.start + stco.head + 8 + n * 4 > stco.end) throw new CleanError();
		for (let i = 0; i < n; i++) offsets.push(u32(b, stco.start + stco.head + 8 + i * 4));
	} else if (co64) {
		const n = u32(b, co64.start + co64.head + 4);
		if (n > 100_000 || co64.start + co64.head + 8 + n * 8 > co64.end) throw new CleanError();
		for (let i = 0; i < n; i++) offsets.push(u64(b, co64.start + co64.head + 8 + i * 8));
	} else return;
	const runs: { first: number; per: number }[] = [];
	if (stsc) {
		const n = u32(b, stsc.start + stsc.head + 4);
		if (n > 100_000 || stsc.start + stsc.head + 8 + n * 12 > stsc.end) throw new CleanError();
		for (let i = 0; i < n; i++) {
			const at = stsc.start + stsc.head + 8 + i * 12;
			runs.push({ first: u32(b, at), per: u32(b, at + 4) });
		}
	}
	let si = 0;
	let wiped = 0;
	let ri = 0;
	for (let ci = 0; ci < offsets.length; ci++) {
		let per = 1;
		if (runs.length) {
			while (ri + 1 < runs.length && runs[ri + 1].first <= ci + 1) ri++;
			per = runs[ri].per;
		} else if (offsets.length === sizes.length) per = 1;
		let left = 0;
		for (let s = 0; s < per && si < sizes.length; s++) left += sizes[si++];
		const off = offsets[ci];
		if (off < 0 || off + left > b.length) throw new CleanError();
		wiped += left;
		if (wiped > b.length) throw new CleanError();
		b.fill(0, off, off + left);
	}
}

function enclosingTrak(b: Uint8Array, hdlr: Box, fileEnd: number): Box | null {
	let at = 0;
	while (at + 8 <= fileEnd) {
		const top = readBox(b, at, fileEnd);
		if (top.type === 'moov') {
			let inner = top.start + top.head;
			while (inner + 8 <= top.end) {
				const trak = readBox(b, inner, top.end);
				if (trak.type === 'trak' && hdlr.start >= trak.start && hdlr.end <= trak.end) return trak;
				inner = trak.end;
			}
		}
		at = top.end;
	}
	return null;
}

export function cleanMp4(input: Uint8Array): Uint8Array {
	const b = input.slice();
	if (b.length < 8) throw new CleanError();
	const state = { boxes: 0, metaTraks: [] as Box[] };
	walkMp4(b, 0, b.length, 0, '', state);
	for (const hdlr of state.metaTraks) {
		const trak = enclosingTrak(b, hdlr, b.length);
		if (!trak) continue;
		zeroTrackSamples(b, trak);
		asFree(b, trak);
	}
	return b;
}

// ── WebM / EBML ─────────────────────────────────────────────────────────────────────────

function ebmlId(b: Uint8Array, at: number): { id: number; len: number } {
	if (at >= b.length) throw new CleanError();
	const first = b[at];
	let len = 1;
	if (first & 0x80) len = 1;
	else if (first & 0x40) len = 2;
	else if (first & 0x20) len = 3;
	else if (first & 0x10) len = 4;
	else throw new CleanError();
	if (at + len > b.length) throw new CleanError();
	let id = 0;
	for (let i = 0; i < len; i++) id = (id << 8) | b[at + i];
	return { id, len };
}

function ebmlSize(b: Uint8Array, at: number): { size: number; len: number; unknown: boolean } {
	if (at >= b.length) throw new CleanError();
	const first = b[at];
	let len = 1;
	let mask = 0x80;
	while (len <= 8 && !(first & mask)) {
		len++;
		mask >>= 1;
	}
	if (len > 8 || at + len > b.length) throw new CleanError();
	let size = first & (mask - 1);
	let unknown = size === mask - 1;
	for (let i = 1; i < len; i++) {
		size = size * 256 + b[at + i];
		if (b[at + i] !== 0xff) unknown = false;
	}
	return { size, len, unknown };
}

const WEB_DROP = new Set([
	0x1254c367, // Tags
	0x4461, // DateUTC
	0x7ba9, // Title
	0x4d80, // MuxingApp
	0x5741, // WritingApp
	0x1941a469, // Attachments
	0x61a7 // AttachedFile
]);
const WEB_MASTER = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0x1c53bb6b, 0x1941a469, 0x1043a770, 0x1254c367]);
const WEB_CLUSTER = 0x1f43b675;

function voidElem(b: Uint8Array, start: number, end: number): void {
	const size = end - start;
	if (size < 2) throw new CleanError();
	b[start] = 0xec;
	const payload = size - 2;
	if (payload < 127) {
		b[start + 1] = 0x80 | payload;
		b.fill(0, start + 2, end);
	} else {
		let width = 1;
		while (width < 8 && size - 1 - width >= (1 << (7 * width)) - 1) width++;
		if (1 + width > size) throw new CleanError();
		const payload = size - 1 - width;
		b.fill(0, start, end);
		b[start] = 0xec;
		let v = payload;
		for (let i = width - 1; i >= 0; i--) {
			b[start + 1 + i] = v & 255;
			v = Math.floor(v / 256);
		}
		b[start + 1] |= 1 << (8 - width);
	}
}

function walkWebm(b: Uint8Array, start: number, end: number, depth: number, state: { n: number }): void {
	if (depth > MAX_DEPTH) throw new CleanError();
	let at = start;
	while (at < end) {
		if (++state.n > MAX_BOXES) throw new CleanError();
		const { id, len } = ebmlId(b, at);
		const sz = ebmlSize(b, at + len);
		const head = len + sz.len;
		const data = at + head;
		const stop = sz.unknown ? end : data + sz.size;
		if (stop > end || stop < data) throw new CleanError();
		if (WEB_DROP.has(id)) {
			voidElem(b, at, stop);
			at = stop;
			continue;
		}
		if (id === WEB_CLUSTER) {
			at = stop;
			continue;
		}
		if (WEB_MASTER.has(id)) walkWebm(b, data, stop, depth + 1, state);
		at = stop;
	}
}

export function cleanWebm(input: Uint8Array): Uint8Array {
	const b = input.slice();
	if (b.length < 4 || b[0] !== 0x1a || b[1] !== 0x45 || b[2] !== 0xdf || b[3] !== 0xa3) throw new CleanError();
	walkWebm(b, 0, b.length, 0, { n: 0 });
	return b;
}

// ── Animated GIF / PNG / WebP ───────────────────────────────────────────────────────────

function joinParts(parts: Uint8Array[]): Uint8Array {
	let n = 0;
	for (const p of parts) n += p.length;
	const out = new Uint8Array(n);
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

export function cleanGif(input: Uint8Array): Uint8Array {
	if (input.length < 13) throw new CleanError();
	const parts: Uint8Array[] = [];
	let at = 13;
	const gct = input[10] & 0x80 ? 3 * (1 << ((input[10] & 7) + 1)) : 0;
	parts.push(input.subarray(0, 13 + gct));
	at += gct;
	let steps = 0;
	while (at < input.length) {
		if (++steps > Math.max(MAX_BOXES, input.length)) throw new CleanError();
		const tag = input[at];
		if (tag === 0x3b) {
			parts.push(input.subarray(at, at + 1));
			break;
		}
		if (tag === 0x2c) {
			const start = at;
			at += 10;
			if (at > input.length) throw new CleanError();
			const lct = input[start + 9] & 0x80 ? 3 * (1 << ((input[start + 9] & 7) + 1)) : 0;
			at += lct;
			if (at >= input.length) throw new CleanError();
			at++; // LZW min
			while (at < input.length) {
				const n = input[at++];
				at += n;
				if (n === 0) break;
			}
			if (at > input.length) throw new CleanError();
			parts.push(input.subarray(start, at));
			continue;
		}
		if (tag === 0x21) {
			if (at + 1 >= input.length) throw new CleanError();
			const label = input[at + 1];
			const start = at;
			at += 2;
			while (at < input.length) {
				const n = input[at++];
				at += n;
				if (n === 0) break;
			}
			if (at > input.length) throw new CleanError();
			if (label === 0xfe || label === 0x01) continue; // comment, plain text
			if (label === 0xff) {
				const app = String.fromCharCode(...input.subarray(start + 3, start + 14));
				if (!app.startsWith('NETSCAPE') && !app.startsWith('ANIMEXTS')) continue;
			}
			parts.push(input.subarray(start, at));
			continue;
		}
		throw new CleanError();
	}
	return joinParts(parts);
}

export function cleanPng(input: Uint8Array): Uint8Array {
	if (input.length < 8) throw new CleanError();
	const drop = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
	const parts: Uint8Array[] = [input.subarray(0, 8)];
	let at = 8;
	let n = 0;
	while (at + 12 <= input.length) {
		if (++n > Math.max(MAX_BOXES, input.length)) throw new CleanError();
		const len = u32(input, at);
		if (len > input.length || at + 12 + len > input.length) throw new CleanError();
		const type = four(input, at + 4);
		if (!drop.has(type)) parts.push(input.subarray(at, at + 12 + len));
		at += 12 + len;
		if (type === 'IEND') break;
	}
	return joinParts(parts);
}

export function cleanWebp(input: Uint8Array): Uint8Array {
	if (input.length < 12) throw new CleanError();
	const drop = new Set(['EXIF', 'XMP ', 'ICCP']);
	const chunks: Uint8Array[] = [];
	let at = 12;
	let n = 0;
	while (at + 8 <= input.length) {
		if (++n > MAX_BOXES) throw new CleanError();
		const type = four(input, at);
		const len = input[at + 4] | (input[at + 5] << 8) | (input[at + 6] << 16) | (input[at + 7] << 24);
		const pad = len & 1;
		if (len < 0 || at + 8 + len + pad > input.length) throw new CleanError();
		if (!drop.has(type)) {
			const chunk = input.subarray(at, at + 8 + len + pad);
			if (type === 'VP8X' && len >= 1) {
				const copy = chunk.slice();
				copy[8] &= ~0x2c; // drop ICC, EXIF and XMP flags
				chunks.push(copy);
			} else chunks.push(chunk);
		}
		at += 8 + len + pad;
	}
	let size = 4;
	for (const c of chunks) size += c.length;
	const out = new Uint8Array(8 + size);
	out.set(input.subarray(0, 8), 0);
	out[8] = 0x57;
	out[9] = 0x45;
	out[10] = 0x42;
	out[11] = 0x50;
	let o = 12;
	for (const c of chunks) {
		out.set(c, o);
		o += c.length;
	}
	const riff = out.length - 8;
	out[4] = riff & 255;
	out[5] = (riff >> 8) & 255;
	out[6] = (riff >> 16) & 255;
	out[7] = (riff >> 24) & 255;
	return out;
}

export function cleanMedia(bytes: Uint8Array, mime: string): Uint8Array {
	if (mime === 'video/mp4') return cleanMp4(bytes);
	if (mime === 'video/webm') return cleanWebm(bytes);
	if (mime === 'image/gif') return cleanGif(bytes);
	if (mime === 'image/png') return cleanPng(bytes);
	if (mime === 'image/webp') return cleanWebp(bytes);
	return bytes;
}

export function hasMarker(bytes: Uint8Array, marker: string): boolean {
	const m = new TextEncoder().encode(marker);
	outer: for (let i = 0; i + m.length <= bytes.length; i++) {
		for (let j = 0; j < m.length; j++) if (bytes[i + j] !== m[j]) continue outer;
		return true;
	}
	return false;
}
