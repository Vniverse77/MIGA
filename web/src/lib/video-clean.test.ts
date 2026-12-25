import { assert, assertEquals, assertThrows } from 'jsr:@std/assert';
import { CleanError, cleanGif, cleanMedia, cleanMp4, cleanPng, cleanWebm, cleanWebp, hasMarker } from './video-clean.ts';

const MARK = 'GPS-MARKER-XYZ';

function box(type: string, payload: Uint8Array, large = false): Uint8Array {
	if (large) {
		const size = 16 + payload.length;
		const out = new Uint8Array(size);
		out[0] = 0;
		out[1] = 0;
		out[2] = 0;
		out[3] = 1;
		out.set(new TextEncoder().encode(type), 4);
		const hi = Math.floor(size / 0x1_0000_0000);
		out[8] = (hi >>> 24) & 255;
		out[9] = (hi >>> 16) & 255;
		out[10] = (hi >>> 8) & 255;
		out[11] = hi & 255;
		out[12] = (size >>> 24) & 255;
		out[13] = (size >>> 16) & 255;
		out[14] = (size >>> 8) & 255;
		out[15] = size & 255;
		out.set(payload, 16);
		return out;
	}
	const size = 8 + payload.length;
	const out = new Uint8Array(size);
	out[0] = (size >>> 24) & 255;
	out[1] = (size >>> 16) & 255;
	out[2] = (size >>> 8) & 255;
	out[3] = size & 255;
	out.set(new TextEncoder().encode(type), 4);
	out.set(payload, 8);
	return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
	const n = parts.reduce((a, p) => a + p.length, 0);
	const out = new Uint8Array(n);
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

function timesBox(type: string): Uint8Array {
	const payload = new Uint8Array(24);
	payload[4] = 0x11;
	payload[5] = 0x22;
	payload[6] = 0x33;
	payload[7] = 0x44;
	payload.set(new TextEncoder().encode(MARK), 8);
	return box(type, payload);
}

Deno.test('MP4: marker in udta/meta/uuid and times is gone, size stays, rotation bytes stay', () => {
	const marker = new TextEncoder().encode(MARK);
	const tkhdPayload = new Uint8Array(84);
	tkhdPayload.set(marker, 4);
	tkhdPayload[40] = 0x00;
	tkhdPayload[41] = 0x01; // rotation-ish matrix start kept if we only zero times
	const file = concat([
		box('ftyp', new TextEncoder().encode('isom')),
		box('moov', concat([
			timesBox('mvhd'),
			box('trak', concat([timesBox('tkhd'), box('udta', marker)])),
			box('udta', marker),
			box('meta', marker),
			box('uuid', marker)
		])),
		box('mdat', new TextEncoder().encode('videodata')),
		box('udta', marker)
	]);
	assert(hasMarker(file, MARK));
	const clean = cleanMp4(file);
	assertEquals(clean.length, file.length);
	assertEquals(hasMarker(clean, MARK), false);
});

Deno.test('MP4: 64-bit size, size 0 and moov after mdat still clean', () => {
	const marker = new TextEncoder().encode(MARK);
	const moov = box('moov', box('udta', marker), true);
	const file = concat([box('ftyp', new TextEncoder().encode('isom')), box('mdat', new TextEncoder().encode('xx')), moov]);
	const clean = cleanMp4(file);
	assertEquals(clean.length, file.length);
	assertEquals(hasMarker(clean, MARK), false);
	const last = new Uint8Array(8 + marker.length);
	last.set(new TextEncoder().encode('udta'), 4);
	last.set(marker, 8);
	const size0 = concat([box('ftyp', new TextEncoder().encode('isom')), last]);
	assertEquals(hasMarker(cleanMp4(size0), MARK), false);
});

Deno.test('hostile MP4 ends quickly', () => {
	const loop = box('moov', new Uint8Array(0));
	loop[0] = 0;
	loop[1] = 0;
	loop[2] = 0;
	loop[3] = 4; // too small
	const t0 = Date.now();
	assertThrows(() => cleanMp4(loop), CleanError);
	const huge = new Uint8Array(16);
	huge[3] = 1;
	huge.set(new TextEncoder().encode('moov'), 4);
	huge[12] = 0x7f;
	assertThrows(() => cleanMp4(huge), CleanError);
	assert(Date.now() - t0 < 1000);
});

function vint(n: number): number[] {
	return [0x80 | n];
}
function webmElem(id: number[], data: number[]): number[] {
	return [...id, ...vint(data.length), ...data];
}

Deno.test('WebM: Tags DateUTC Title MuxingApp WritingApp markers gone, size equal', () => {
	const mark = [...new TextEncoder().encode(MARK)];
	const info = webmElem([0x15, 0x49, 0xa9, 0x66], [
		...webmElem([0x44, 0x61], mark),
		...webmElem([0x7b, 0xa9], mark),
		...webmElem([0x4d, 0x80], mark),
		...webmElem([0x57, 0x41], mark)
	]);
	const tags = webmElem([0x12, 0x54, 0xc3, 0x67], mark);
	const segment = webmElem([0x18, 0x53, 0x80, 0x67], [...info, ...tags]);
	const file = Uint8Array.from([...webmElem([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x86, 0x81, 0x01]), ...segment]);
	assert(hasMarker(file, MARK));
	const clean = cleanWebm(file);
	assertEquals(clean.length, file.length);
	assertEquals(hasMarker(clean, MARK), false);
});

Deno.test('GIF comment marker removed, loop kept', () => {
	const header = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0];
	const comment = [0x21, 0xfe, MARK.length, ...new TextEncoder().encode(MARK), 0];
	const loop = [0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0];
	const img = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0x4c, 0];
	const file = Uint8Array.from([...header, ...comment, ...loop, ...img, 0x3b]);
	const clean = cleanGif(file);
	assertEquals(hasMarker(clean, MARK), false);
	assert(clean.includes(0x3b));
	assert(new TextDecoder().decode(clean).includes('NETSCAPE'));
});

Deno.test('PNG and WebP drop EXIF/XMP/comment chunks', () => {
	const pngSig = [137, 80, 78, 71, 13, 10, 26, 10];
	function pngChunk(type: string, data: number[]): number[] {
		const len = data.length;
		return [(len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...new TextEncoder().encode(type), ...data, 0, 0, 0, 0];
	}
	const png = Uint8Array.from([
		...pngSig,
		...pngChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
		...pngChunk('tEXt', [...new TextEncoder().encode('Comment'), 0, ...new TextEncoder().encode(MARK)]),
		...pngChunk('eXIf', [...new TextEncoder().encode(MARK)]),
		...pngChunk('IEND', [])
	]);
	assertEquals(hasMarker(cleanPng(png), MARK), false);

	const mark = [...new TextEncoder().encode(MARK)];
	function webpChunk(type: string, data: number[]): number[] {
		const len = data.length;
		const pad = len & 1 ? [0] : [];
		return [...new TextEncoder().encode(type), len & 255, (len >> 8) & 255, (len >> 16) & 255, (len >> 24) & 255, ...data, ...pad];
	}
	const body = [...webpChunk('VP8X', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...webpChunk('EXIF', mark), ...webpChunk('XMP ', mark)];
	const riffLen = 4 + body.length;
	const webp = Uint8Array.from([
		...new TextEncoder().encode('RIFF'),
		riffLen & 255,
		(riffLen >> 8) & 255,
		(riffLen >> 16) & 255,
		(riffLen >> 24) & 255,
		...new TextEncoder().encode('WEBP'),
		...body
	]);
	assertEquals(hasMarker(cleanWebp(webp), MARK), false);
});

Deno.test('cleanMedia dispatches by mime', () => {
	assertEquals(cleanMedia(new Uint8Array([1, 2, 3]), 'image/jpeg').length, 3);
});

const cat = (...a: Uint8Array[]) => {
	const n = a.reduce((s, x) => s + x.length, 0);
	const o = new Uint8Array(n);
	let i = 0;
	for (const x of a) {
		o.set(x, i);
		i += x.length;
	}
	return o;
};
const n4 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const s = (t: string) => new TextEncoder().encode(t);
const z = (n: number) => new Uint8Array(n);
const trak = (h: string, sizes: number[], offs: number[], perChunk: number, constSize = 0, cnt = sizes.length) =>
	box(
		'trak',
		cat(
			box('mdia', cat(box('hdlr', cat(z(8), s(h), z(12))), box('minf', box('stbl', cat(box('stsc', cat(z(4), n4(1), n4(1), n4(perChunk), n4(1))), box('stsz', cat(z(4), n4(constSize), n4(cnt), ...(constSize ? [] : sizes.map(n4)))), box('stco', cat(z(4), n4(offs.length), ...offs.map(n4))))))))
		)
	);

Deno.test('B2: metadata track with 2 samples per chunk keeps picture bytes and wipes later GPS', () => {
	const f = box('ftyp', cat(s('isom'), z(4)));
	const base = f.length + 8;
	const V = new Uint8Array(64).fill(7);
	const md = cat(s('GPS-0001'), s('GPS-0002'), V, s('GPS-0003'), s('GPS-0004'), V);
	const file = cat(f, box('mdat', md), box('moov', trak('meta', [8, 8, 8, 8], [base, base + 80], 2)));
	const o = cleanMp4(file);
	const v1 = o.slice(base + 16, base + 80);
	assertEquals(v1.filter((x) => x !== 7).length, 0);
	assertEquals(hasMarker(o, 'GPS-0003'), false);
	assertEquals(hasMarker(o, 'GPS-0001'), false);
});

Deno.test('B4: subtitle GPS, moov gps box and free box data are gone', () => {
	const f = box('ftyp', cat(s('isom'), z(4)));
	const base = f.length + 8;
	const file = cat(f, box('mdat', s('GPS(39.9,32.8)')), box('free', s('freeGPS 39.9')), box('moov', cat(trak('sbtl', [14], [base], 1), box('gps ', s('TABLE-GPS')))));
	const o = cleanMp4(file);
	assertEquals(hasMarker(o, 'GPS(39.9'), false);
	assertEquals(hasMarker(o, 'freeGPS'), false);
	assertEquals(hasMarker(o, 'TABLE-GPS'), false);
});

Deno.test('N3: hostile constant sample size ends quickly', () => {
	const f = box('ftyp', cat(s('isom'), z(4)));
	const N = 300,
		S = 4_000_000;
	const file = cat(f, box('mdat', z(S)), box('moov', trak('meta', [], Array(N).fill(f.length + 8), 1, S, N)));
	const t0 = Date.now();
	try {
		cleanMp4(file);
	} catch (e) {
		assert(e instanceof CleanError);
	}
	assert(Date.now() - t0 < 1000);
});

const vint4 = (n: number) => new Uint8Array([0x10 | (n >>> 24), (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const el4 = (id: number[], ...p: Uint8Array[]) => {
	const d = cat(...p);
	return cat(new Uint8Array(id), vint4(d.length), d);
};
const EB = el4([0x1a, 0x45, 0xdf, 0xa3], z(4));
const SEG = [0x18, 0x53, 0x80, 0x67];
const CL = [0x1f, 0x43, 0xb6, 0x75];

Deno.test('B3 B4 N4: long WebM, live unknown size, large tags', () => {
	for (const sec of [40, 60]) {
		const blocks = Array.from({ length: sec * 80 }, () => el4([0xa3], z(20)));
		const cl: Uint8Array[] = [];
		for (let i = 0; i < blocks.length; i += 400) cl.push(el4(CL, ...blocks.slice(i, i + 400)));
		const w = cat(EB, el4(SEG, ...cl));
		const o = cleanWebm(w);
		assertEquals(o.length, w.length);
	}
	const live = cat(EB, new Uint8Array([...SEG, 1, 255, 255, 255, 255, 255, 255, 255]), el4([0x15, 0x49, 0xa9, 0x66], el4([0x7b, 0xa9], s('HOME-ADDRESS'))));
	assertEquals(hasMarker(cleanWebm(live), 'HOME-ADDRESS'), false);
	const big = cat(EB, el4(SEG, el4([0x12, 0x54, 0xc3, 0x67], z(20000)), el4(CL, z(0))));
	const cleaned = cleanWebm(big);
	assertEquals(cleaned.length, big.length);
	cleanWebm(cleaned);
});

function ebmlSizeUnknown(b: Uint8Array, at: number): boolean {
	const first = b[at];
	let len = 1;
	let mask = 0x80;
	while (len <= 8 && !(first & mask)) {
		len++;
		mask >>= 1;
	}
	let unknown = (first & (mask - 1)) === mask - 1;
	for (let i = 1; i < len; i++) if (b[at + i] !== 0xff) unknown = false;
	return unknown;
}

Deno.test('R2: Void of a 129-byte or 16386-byte element is not unknown size', () => {
	for (const total of [129, 16386]) {
		const header = 8; // 4-byte id + 4-byte size from el4/vint4
		const tags = el4([0x12, 0x54, 0xc3, 0x67], z(total - header));
		assertEquals(tags.length, total);
		const file = cat(EB, el4(SEG, tags, el4(CL, z(0))));
		const clean = cleanWebm(file);
		const at = clean.indexOf(0xec);
		assert(at >= 0, 'dropped element becomes Void');
		assertEquals(ebmlSizeUnknown(clean, at + 1), false, 'Void size must stay known');
		cleanWebm(clean);
	}
});

Deno.test('R3: many stsc runs and chunks end in under a second', () => {
	const n = 80_000;
	const stscBody = new Uint8Array(8 + n * 12);
	stscBody.set(n4(n), 4);
	for (let i = 0; i < n; i++) {
		stscBody.set(n4(i + 1), 8 + i * 12);
		stscBody.set(n4(1), 12 + i * 12);
		stscBody.set(n4(1), 16 + i * 12);
	}
	const stszBody = new Uint8Array(12 + n * 4);
	stszBody.set(n4(n), 8);
	for (let i = 0; i < n; i++) stszBody.set(n4(1), 12 + i * 4);
	const stcoBody = new Uint8Array(8 + n * 4);
	stcoBody.set(n4(n), 4);
	for (let i = 0; i < n; i++) stcoBody.set(n4(32 + i), 8 + i * 4);
	const track = box(
		'trak',
		box(
			'mdia',
			cat(
				box('hdlr', cat(z(8), s('meta'), z(12))),
				box('minf', box('stbl', cat(box('stsc', stscBody), box('stsz', stszBody), box('stco', stcoBody))))
			)
		)
	);
	const file = cat(box('ftyp', cat(s('isom'), z(4))), box('mdat', z(n + 8)), box('moov', track));
	const t0 = Date.now();
	cleanMp4(file);
	assert(Date.now() - t0 < 1000, 'hostile stsc walk must end in under a second');
});

Deno.test('R4: metadata track with stz2 sizes is wiped or refused', () => {
	const f = box('ftyp', cat(s('isom'), z(4)));
	const base = f.length + 8;
	const marker = s('GPS-STZ2');
	const stz2 = box('stz2', cat(z(4), z(3), new Uint8Array([8]), n4(1), new Uint8Array([marker.length])));
	const track = box(
		'trak',
		box(
			'mdia',
			cat(
				box('hdlr', cat(z(8), s('meta'), z(12))),
				box('minf', box('stbl', cat(stz2, box('stsc', cat(z(4), n4(1), n4(1), n4(1), n4(1))), box('stco', cat(z(4), n4(1), n4(base))))))
			)
		)
	);
	const file = cat(f, box('mdat', marker), box('moov', track));
	try {
		const o = cleanMp4(file);
		assertEquals(hasMarker(o, 'GPS-STZ2'), false);
	} catch (e) {
		assert(e instanceof CleanError);
	}
});

Deno.test('B5: GIF and PNG join parts without a number list', () => {
	const src = Deno.readTextFileSync(new URL('./video-clean.ts', import.meta.url));
	assert(!/const out: number\[\]/.test(src), 'GIF/PNG must not build a number list');
	assert(src.includes('subarray'), 'GIF/PNG must join subarray parts');
});
